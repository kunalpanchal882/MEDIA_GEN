import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { StorageDisk } from '@nestjs/storage';
import { Queue } from 'bullmq';
import { AssetsService } from '../assets/assets.service.js';
import { LibraryService } from '../library/library.service.js';
import type { PosterRequest } from '../database/schema/posters.js';
import { PosterPipelineService } from './pipeline/poster-pipeline.service.js';
import { toPosterResponse, type PosterResponse } from './poster.response.js';
import {
  GENERATE_POSTER_JOB,
  POSTERS_QUEUE,
  type GeneratePosterJob,
} from './posters.constants.js';
import type { CreatePoster, Feedback } from './posters.schemas.js';
import { PosterRepository } from './repository/poster.repository.js';

@Injectable()
export class PostersService {
  constructor(
    private readonly posters: PosterRepository,
    private readonly assets: AssetsService,
    private readonly library: LibraryService,
    private readonly disk: StorageDisk,
    private readonly pipeline: PosterPipelineService,
    @InjectQueue(POSTERS_QUEUE)
    private readonly queue: Queue<GeneratePosterJob>,
  ) {}

  /** Checks the reference has a recipe and the assets are the right kinds, stores the request and queues generation; the caller polls `findOne`. */
  async create(
    input: CreatePoster,
  ): Promise<Pick<PosterRequest, 'id' | 'status'>> {
    const request = await this.store(input);
    await this.queue.add(
      GENERATE_POSTER_JOB,
      { requestId: request.id },
      { jobId: request.id },
    );
    return { id: request.id, status: request.status };
  }

  /** Stores a request without queueing it, for the evaluation harness, which runs it with `runNow`. */
  async store(
    input: CreatePoster,
    evaluationId?: string,
  ): Promise<PosterRequest> {
    await Promise.all([
      // The reference must have a design recipe; this fails fast instead of in the worker.
      this.library.findLatestAnalysis(input.referenceDesignId, ['v3', 'v2']),
      this.assets.assertKinds(
        [
          input.personAssetId,
          ...input.leaderRowAssetIds,
          ...(input.heroPhotoAssetId ? [input.heroPhotoAssetId] : []),
        ],
        ['leader'],
        'personAssetId, leaderRowAssetIds and heroPhotoAssetId',
      ),
      this.assets.assertKinds(
        [input.logoAssetId],
        ['party_logo', 'party_symbol'],
        'logoAssetId',
      ),
    ]);
    return this.posters.createRequest(input, evaluationId);
  }

  /** Runs the pipeline in this process (no queue); a failure is recorded on the request, not thrown. */
  async runNow(requestId: string): Promise<void> {
    await this.pipeline
      .run(requestId)
      .catch((error: unknown) =>
        this.posters.finish(
          requestId,
          'failed',
          error instanceof Error ? error.message : String(error),
        ),
      );
  }

  async findOne(id: string): Promise<PosterResponse> {
    const request = await this.getRequest(id);
    return toPosterResponse(request, await this.posters.findVariants(id));
  }

  /** The stored key of an accepted variant's image; 410 once the poster is withdrawn. */
  async imageKey(id: string, index: number): Promise<string> {
    const request = await this.getRequest(id);
    if (request.withdrawnAt) throw new GoneException('Poster was withdrawn');
    const variant = await this.posters.findVariant(id, index);
    if (!variant?.imageKey)
      throw new NotFoundException('Variant image not found');
    return variant.imageKey;
  }

  async recordFeedback(id: string, feedback: Feedback): Promise<void> {
    await this.getRequest(id);
    const variant = await this.posters.findVariant(id, feedback.variantIndex);
    if (!variant) throw new NotFoundException('Variant not found');
    if (variant.status !== 'accepted')
      throw new ConflictException('Only accepted variants can be chosen');
    await this.posters.recordFeedback(id, variant, feedback);
  }

  /** Takedown on notice: images are deleted at once, the generation records are kept. Repeating it is a no-op. */
  async withdraw(id: string, reason: string): Promise<PosterResponse> {
    const keys = await this.posters.withdraw(id, reason);
    if (keys?.length) await this.disk.delete(keys);
    return this.findOne(id);
  }

  private async getRequest(id: string): Promise<PosterRequest> {
    const request = await this.posters.findRequest(id);
    if (!request) throw new NotFoundException('Poster request not found');
    return request;
  }
}
