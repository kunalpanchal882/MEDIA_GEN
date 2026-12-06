import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageDisk } from '@nestjs/storage';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { EmbeddingsService } from '../ai/embeddings.service.js';
import {
  differenceHash,
  EXTENSIONS,
  inspectImage,
} from '../common/utils/image.util.js';
import type { Env } from '../config/env.schema.js';
import { toDesignResponse, type DesignResponse } from './design.response.js';
import type { ExtractionVersion } from './extraction-versions.js';
import { FaceDetectorService } from './face-detector.service.js';
import { LayoutExtractorService } from './layout-extractor.service.js';
import { measurePixels, type Measurements } from './measure.js';
import type { ImageInput } from '../ai/image-models.service.js';
import {
  EXTRACT_DESIGN_JOB,
  LIBRARY_QUEUE,
  type ExtractDesignJob,
} from './library.constants.js';
import type {
  IngestDesign,
  ListDesigns,
  RunExtraction,
} from './library.schemas.js';
import {
  DesignRepository,
  type VersionSummary,
} from './repository/design.repository.js';

/**
 * Offline pipeline: licence and size gates, dedupe, storage, then poster analysis and embedding in a worker.
 * Each extraction is stored under its prompt version, so versions can be compared on the same images.
 */
@Injectable()
export class LibraryService {
  private readonly logger = new Logger(LibraryService.name);

  constructor(
    private readonly designs: DesignRepository,
    private readonly disk: StorageDisk,
    private readonly extractor: LayoutExtractorService,
    private readonly embeddings: EmbeddingsService,
    private readonly faces: FaceDetectorService,
    private readonly config: ConfigService<Env, true>,
    @InjectQueue(LIBRARY_QUEUE) private readonly queue: Queue<ExtractDesignJob>,
  ) {}

  /**
   * Checks, stores and queues one reference poster for extraction with the active version. `externalId`
   * (e.g. `gdrive:<fileId>`) makes imports idempotent: the same source file is never added twice.
   */
  async ingest(
    data: Buffer,
    meta: IngestDesign & { externalId?: string },
  ): Promise<DesignResponse> {
    const image = await inspectImage(data);
    const minSide = this.config.get('LIBRARY_MIN_SIDE_PX', { infer: true });
    if (Math.min(image.width, image.height) < minSide) {
      throw new UnprocessableEntityException(
        `Image must be at least ${minSide}px on its shorter side`,
      );
    }

    const dhash = await differenceHash(image.data);
    const duplicate = await this.designs.findNearDuplicate(
      dhash,
      this.config.get('LIBRARY_DUPLICATE_MAX_BITS', { infer: true }),
    );
    if (duplicate)
      throw new ConflictException(`Near-duplicate of design ${duplicate.id}`);

    const id = randomUUID();
    const version = this.config.get('EXTRACTION_VERSION', { infer: true });
    const imageKey = `library/${id}.${EXTENSIONS[image.mediaType]}`;
    await this.disk.put(imageKey, image.data, { contentType: image.mediaType });
    const design = await this.designs
      .create(
        {
          id,
          imageKey,
          mediaType: image.mediaType,
          width: image.width,
          height: image.height,
          dhash,
          ...meta,
        },
        version,
      )
      .catch(async (error: unknown) => {
        await this.disk.delete(imageKey);
        throw error;
      });

    await this.queue.add(EXTRACT_DESIGN_JOB, { designId: id, version });
    return toDesignResponse(design, await this.designs.findExtractions(id));
  }

  /** The `externalId`s already in the library. */
  findImported(externalIds: string[]): Promise<Set<string>> {
    return this.designs.findExternalIds(externalIds);
  }

  async findOne(id: string): Promise<DesignResponse> {
    const design = await this.designs.findById(id);
    if (!design) throw new NotFoundException('Design not found');
    return toDesignResponse(design, await this.designs.findExtractions(id));
  }

  /** Faces from the face service, tones and palette from the pixels. */
  async measure(image: ImageInput): Promise<Measurements> {
    const [faces, pixels] = await Promise.all([
      this.faces.detect(image),
      measurePixels(image.data),
    ]);
    return { faces, ...pixels };
  }

  /** A design's own image, as stored. */
  async findImage(designId: string): Promise<ImageInput> {
    const design = await this.designs.findById(designId);
    if (!design) throw new NotFoundException('Design not found');
    return {
      data: await this.disk.getBuffer(design.imageKey),
      mediaType: design.mediaType,
    };
  }

  /** A design's measurements, measuring and storing them first if the design has none yet. */
  async findMeasurements(designId: string): Promise<Measurements> {
    const design = await this.designs.findById(designId);
    if (!design) throw new NotFoundException('Design not found');
    if (design.measurements) return design.measurements;
    const measurements = await this.measure({
      data: await this.disk.getBuffer(design.imageKey),
      mediaType: design.mediaType,
    });
    await this.designs.saveMeasurements(designId, measurements);
    return measurements;
  }

  /** The first of `versions` (newest first) with a finished analysis of the design. */
  async findLatestAnalysis(designId: string, versions: ExtractionVersion[]) {
    for (const version of versions) {
      const extraction = await this.designs.findExtraction(designId, version);
      if (extraction?.status === 'ready' && extraction.analysis)
        return { version, analysis: extraction.analysis };
    }
    throw new ConflictException(
      `Design ${designId} has no finished ${versions.join(' or ')} analysis`,
    );
  }

  /** A design's finished analysis under `version`; 404 for an unknown design, 409 while it isn't ready. */
  async findAnalysis(designId: string, version: ExtractionVersion) {
    const extraction = await this.designs.findExtraction(designId, version);
    if (!extraction)
      throw new NotFoundException(
        `No ${version} analysis for design ${designId}`,
      );
    if (extraction.status !== 'ready' || !extraction.analysis)
      throw new ConflictException(
        `The ${version} analysis of design ${designId} is ${extraction.status}`,
      );
    return extraction.analysis;
  }

  /** Newest designs with their active-version analysis status. */
  list({ limit }: ListDesigns) {
    return this.designs.list(
      this.config.get('EXTRACTION_VERSION', { infer: true }),
      limit,
    );
  }

  /** How many designs poster generation can retrieve from, under the active extraction version. */
  async readiness(): Promise<{ activeVersion: string; retrievable: number }> {
    const activeVersion = this.config.get('EXTRACTION_VERSION', {
      infer: true,
    });
    return {
      activeVersion,
      retrievable: await this.designs.countRetrievable(activeVersion),
    };
  }

  /** Generation needs analysed references: refuses until the library has at least one. */
  async assertReady(): Promise<void> {
    const { activeVersion, retrievable } = await this.readiness();
    if (!retrievable) {
      throw new ConflictException(
        `No analysed designs for extraction version ${activeVersion} yet: upload posters and wait for their analysis first`,
      );
    }
  }

  /** Queues `version` for the designs that have no finished extraction of it yet; failed ones are retried. */
  async runVersion({
    version,
    designIds,
  }: RunExtraction): Promise<{ version: string; queued: number }> {
    const ids = await this.designs.queueVersion(version, designIds);
    await this.queue.addBulk(
      ids.map((designId) => ({
        name: EXTRACT_DESIGN_JOB,
        data: { designId, version },
      })),
    );
    return { version, queued: ids.length };
  }

  summarizeVersions(): Promise<VersionSummary[]> {
    return this.designs.summarizeVersions();
  }

  /** Worker step: analyse with `version`'s prompt, embed the image with its style sentence, and store both. */
  async extract(designId: string, version: ExtractionVersion): Promise<void> {
    const [design, current] = await Promise.all([
      this.designs.findById(designId),
      this.designs.findExtraction(designId, version),
    ]);
    if (!design || current?.status !== 'pending') return;

    const image = {
      data: await this.disk.getBuffer(design.imageKey),
      mediaType: design.mediaType,
    };
    // Pixel facts are measured once per image; every prompt version reads the same ones.
    if (!design.measurements)
      await this.designs.saveMeasurements(designId, await this.measure(image));
    const started = performance.now();
    const { analysis, model } = await this.extractor.extract(image, version);
    const durationMs = Math.round(performance.now() - started);
    const embedding = await this.embeddings.embedImage(
      image,
      'design-embedding',
      analysis.tags.overall_style,
    );
    await this.designs.markReady(
      designId,
      version,
      { analysis, model, durationMs },
      embedding,
    );
    this.logger.log('Design analysed', {
      designId,
      version,
      model,
      confidence: analysis.quality.overall_confidence,
      needsReview: analysis.quality.needs_human_review,
    });
  }

  markFailed(
    designId: string,
    version: ExtractionVersion,
    reason: string,
  ): Promise<void> {
    return this.designs.markFailed(designId, version, reason);
  }
}
