import { Injectable, Logger } from '@nestjs/common';
import { StorageDisk } from '@nestjs/storage';
import type { PosterRequest } from '../../database/schema/posters.js';
import {
  LayeredPosterService,
  type RenderedPoster,
} from '../layered/layered-poster.service.js';
import type { CreatePoster } from '../posters.schemas.js';
import { PosterRepository } from '../repository/poster.repository.js';
import { QaService, type QaReport } from './qa.service.js';

/**
 * The online pipeline: each variant is a layered render (the reference's recipe → template → painted background,
 * real photos, face-checked poses and typeset text), then the QA gate (printed text and a critic), the compliance
 * label and the stored generation record.
 */
@Injectable()
export class PosterPipelineService {
  private readonly logger = new Logger(PosterPipelineService.name);

  constructor(
    private readonly posters: PosterRepository,
    private readonly layered: LayeredPosterService,
    private readonly qa: QaService,
    private readonly disk: StorageDisk,
  ) {}

  async run(requestId: string): Promise<void> {
    const request = await this.posters.claim(requestId);
    if (!request) return;
    const input = request.input;

    // Variants render one after another: each already runs its model calls in parallel.
    let firstError: unknown;
    let stored = 0;
    for (let index = 0; index < input.variants; index++) {
      try {
        await this.variant(request, index);
        stored++;
      } catch (error) {
        firstError ??= error;
        this.logger.warn('Variant failed', {
          requestId,
          index,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (!stored) throw firstError;
    await this.posters.finish(requestId, 'completed');
  }

  private async variant(request: PosterRequest, index: number): Promise<void> {
    const input = request.input;
    const rendered = await this.layered.render(input);
    const qa = await this.check(rendered, input);
    const imageKey = `posters/${request.id}/${index}.png`;
    await this.disk.put(imageKey, rendered.image, {
      contentType: 'image/png',
    });
    await this.posters.insertVariant({
      requestId: request.id,
      index,
      // A variant that fails QA keeps its image for review, but is not offered as a result.
      status: qa.passed ? 'accepted' : 'rejected',
      model: rendered.plateModel,
      prompt: rendered.platePrompt,
      artDirection: rendered.record,
      referenceDesignIds: [input.referenceDesignId],
      assetIds: assetIds(input),
      imageKey,
      attempts: 1,
      fixes: [],
      qa,
      costUsd: rendered.costUsd,
    });
  }

  /**
   * The QA gate on the finished poster: every requested line printed, and the critic's score. Faces were checked
   * while rendering (cutout and every generated pose against the person's photo); leaders' photos are untouched.
   */
  private async check(
    rendered: RenderedPoster,
    input: CreatePoster,
  ): Promise<QaReport> {
    const report = await this.qa.check(
      { data: rendered.image, mediaType: 'image/png' },
      {
        brief: `A ${rendered.record.archetype.replace(/_/g, ' ')} political greeting poster: ${input.texts.title}, ${input.texts.greeting}`,
        zones: [],
        texts: Object.values(input.texts).flatMap((text) =>
          text ? text.split('\n') : [],
        ),
        leaders: [],
        checkText: true,
        checkFaces: false,
      },
    );
    const { cutout, poses } = rendered.record;
    const scores = [
      ...(cutout?.faceSimilarity != null
        ? [{ assetId: input.personAssetId, similarity: cutout.faceSimilarity }]
        : []),
      ...poses.map((pose) => ({
        assetId: input.personAssetId,
        similarity: pose.faceSimilarity,
      })),
    ];
    // Renders whose faces failed were refused already, so whatever reaches here passed.
    const faces = { checked: scores.length > 0, passed: true, scores };
    return {
      ...report,
      faces,
      passed: report.text.passed && report.critic.passed,
    };
  }
}

const assetIds = (input: CreatePoster) => [
  input.personAssetId,
  input.logoAssetId,
  ...input.leaderRowAssetIds,
  ...(input.heroPhotoAssetId ? [input.heroPhotoAssetId] : []),
];
