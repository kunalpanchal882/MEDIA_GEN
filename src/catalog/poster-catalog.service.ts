import { createHash } from 'node:crypto';
import { AiService } from '@nestjs/ai';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import { mapLimit } from '../common/utils/map-limit.js';
import {
  EXTENSIONS,
  inspectImage,
  toFilePart,
} from '../common/utils/image.util.js';
import type { Prisma } from '../generated/prisma/client.js';
import { canonicalParty, canonicalState } from '../playground/affiliation.js';
import {
  REFERENCE_INSTRUCTIONS,
  referenceSchema,
} from '../playground/reference.schema.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MediaBucketService } from '../supabase/media-bucket.service.js';
import {
  CATALOG_QUEUE,
  MAX_POSTERS_PER_BATCH,
  POSTER_EXTRACTION_VERSION,
  UPLOAD_CONCURRENCY,
  type ExtractPosterJob,
} from './catalog.constants.js';
import { CATEGORIES, canonicalCategory } from './category.js';
import { keepHandEdits, posterColumns } from './poster-fields.js';
import { TemplateEmbeddingService } from './template-embedding.service.js';
import { UploadBatchesService } from './upload-batches.service.js';

export interface IncomingFile {
  buffer: Buffer;
  originalname?: string;
}

export type BatchItem =
  | { file: string; result: 'queued' | 'requeued'; id: string }
  | { file: string; result: 'duplicate'; id: string; status: string }
  | { file: string; result: 'rejected'; error: string };

export interface PosterQuery {
  status?: 'pending' | 'processing' | 'done' | 'failed';
  party?: string;
  state?: string;
  category?: string;
  q?: string;
  take: number;
  skip: number;
}

/** The list view leaves out the big extraction JSON. */
const LIST_FIELDS = {
  id: true,
  sourceName: true,
  mediaId: true,
  mediaPath: true,
  width: true,
  height: true,
  sizeBytes: true,
  status: true,
  error: true,
  category: true,
  categoryEdited: true,
  posterType: true,
  occasion: true,
  languages: true,
  aspectRatio: true,
  party: true,
  state: true,
  partyEdited: true,
  stateEdited: true,
  summary: true,
  peopleCount: true,
  textBlockCount: true,
  leaderSpotCount: true,
  hasPartyLogo: true,
  costUsd: true,
  durationMs: true,
  createdAt: true,
  extractedAt: true,
  embeddedAt: true,
} satisfies Prisma.PosterExtractionSelect;

/**
 * The batch poster flow: each image is stored once (by content hash) in the media bucket with a pending row, then a
 * queue worker takes the rows CATALOG_CONCURRENCY at a time (10 by default) through the reference extraction (the
 * same schema and instructions as the playground) and fills in the row. Party and state set by hand survive a rerun.
 */
@Injectable()
export class PosterCatalogService {
  private readonly logger = new Logger(PosterCatalogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaBucketService,
    private readonly ai: AiService,
    private readonly batches: UploadBatchesService,
    private readonly embeddings: TemplateEmbeddingService,
    @InjectQueue(CATALOG_QUEUE) private readonly queue: Queue<ExtractPosterJob>,
  ) {}

  /**
   * Stores each image and queues it; a file seen before is not stored or extracted again (a failed one is retried).
   * The images belong to the upload batch given (the page opens one and sends its images in several requests), or to
   * a new batch when none is given.
   */
  async addBatch(
    files: IncomingFile[],
    batchId?: string,
  ): Promise<{ batchId: string; results: BatchItem[] }> {
    this.ready();
    if (!files.length) throw new BadRequestException('Add at least one image');
    if (files.length > MAX_POSTERS_PER_BATCH)
      throw new BadRequestException(
        `At most ${MAX_POSTERS_PER_BATCH} images per request`,
      );
    const batch = await this.batches.resolve('posters', batchId, {
      label: `${files.length} image${files.length === 1 ? '' : 's'}`,
      imageCount: files.length,
    });
    // The same file twice in one upload: the earlier one is stored, the later one shares its result.
    const firstOf = new Map<string, number>();
    const copyOf = files.map((file, index) => {
      const hash = createHash('sha256').update(file.buffer).digest('hex');
      const first = firstOf.get(hash);
      if (first === undefined) firstOf.set(hash, index);
      return first ?? null;
    });
    // A few files at a time. Files that differ only before re-encoding meet in `seen` instead of racing on the
    // unique content hash.
    const seen = new Map<string, Promise<BatchItem>>();
    const stored = await mapLimit(files, UPLOAD_CONCURRENCY, (file, index) =>
      copyOf[index] === null
        ? this.addOne(file, batch.id, seen)
        : Promise.resolve(null),
    );
    const results = stored.map(
      (item, index) =>
        item ??
        sameUpload(
          files[index].originalname || 'poster',
          stored[copyOf[index]!]!,
        ),
    );
    await this.batches.tally(batch.id, {
      accepted: results.filter(
        (r) => r.result === 'queued' || r.result === 'requeued',
      ).length,
      duplicate: results.filter((r) => r.result === 'duplicate').length,
      rejected: results.filter((r) => r.result === 'rejected').length,
    });
    return { batchId: batch.id, results };
  }

  private async addOne(
    file: IncomingFile,
    batchId: string,
    seen: Map<string, Promise<BatchItem>>,
  ): Promise<BatchItem> {
    const name = file.originalname || 'poster';
    let image: Awaited<ReturnType<typeof inspectImage>>;
    try {
      image = await inspectImage(file.buffer);
    } catch (error) {
      return {
        file: name,
        result: 'rejected',
        error: error instanceof Error ? error.message : String(error),
      };
    }
    const contentHash = createHash('sha256').update(image.data).digest('hex');
    // Checked and set with no await in between, so two copies running at once cannot both pass.
    const first = seen.get(contentHash);
    if (first) return sameUpload(name, await first);
    const stored = this.store(name, image, contentHash, batchId);
    seen.set(contentHash, stored);
    return stored;
  }

  private async store(
    name: string,
    image: Awaited<ReturnType<typeof inspectImage>>,
    contentHash: string,
    batchId: string,
  ): Promise<BatchItem> {
    const existing = await this.prisma.posterExtraction.findUnique({
      where: { contentHash },
    });
    if (existing && existing.status !== 'failed')
      return {
        file: name,
        result: 'duplicate',
        id: existing.id,
        status: existing.status,
      };

    const row =
      existing ??
      (await this.prisma.posterExtraction.create({
        data: {
          batchId,
          sourceName: name,
          contentHash,
          mimeType: image.mediaType,
          width: image.width,
          height: image.height,
          sizeBytes: image.data.length,
        },
      }));
    try {
      if (!row.mediaPath) {
        const stored = await this.media.upload(
          `posters/${row.id}.${EXTENSIONS[image.mediaType]}`,
          image.data,
          image.mediaType,
        );
        await this.prisma.posterExtraction.update({
          where: { id: row.id },
          data: { mediaId: stored.id, mediaPath: stored.path },
        });
      }
      await this.prisma.posterExtraction.update({
        where: { id: row.id },
        // A poster that failed before moves to this batch: its cost from now on is this upload's.
        data: { status: 'pending', error: null, batchId },
      });
      await this.enqueue(row.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.prisma.posterExtraction.update({
        where: { id: row.id },
        data: { status: 'failed', error: message },
      });
      return { file: name, result: 'rejected', error: message };
    }
    return { file: name, result: existing ? 'requeued' : 'queued', id: row.id };
  }

  /** Runs the extraction for one row (called by the queue worker, CATALOG_CONCURRENCY at a time). */
  async extract(posterId: string): Promise<void> {
    this.ready();
    const row = await this.prisma.posterExtraction.findUnique({
      where: { id: posterId },
    });
    if (!row) return; // Deleted while waiting.
    if (!row.mediaPath) throw new Error('Poster has no stored image');
    await this.prisma.posterExtraction.update({
      where: { id: row.id },
      data: { status: 'processing', error: null },
    });

    const data = await this.media.download(row.mediaPath);
    const started = Date.now();
    const { object, model, cost } = await this.ai.generateObject({
      model: 'reference',
      label: 'catalog-extract',
      schema: referenceSchema,
      schemaName: 'ReferencePoster',
      instructions: REFERENCE_INSTRUCTIONS,
      messages: [
        {
          role: 'user',
          content: [toFilePart({ data, mediaType: row.mimeType })],
        },
      ],
    });
    const columns = keepHandEdits(posterColumns(object), row);
    const save = this.prisma.posterExtraction.update({
      where: { id: row.id },
      data: {
        ...columns,
        analysis: {
          ...object,
          party: columns.party,
          state: columns.state,
          category: columns.category,
        },
        model: model.modelId,
        extractionVersion: POSTER_EXTRACTION_VERSION,
        costUsd: cost ?? null,
        durationMs: Date.now() - started,
        extractedAt: new Date(),
        status: 'done',
        error: null,
      },
    });
    // The poster and its batch's running total change together.
    const steps: Prisma.PrismaPromise<unknown>[] = [save];
    if (row.batchId && cost)
      steps.push(this.batches.addCost(row.batchId, cost));
    await this.prisma.$transaction(steps);
    this.logger.log(`Extracted ${row.sourceName}`, { id: row.id, cost });
    // For template search; a failure only leaves it unembedded until the backfill runs.
    await this.embeddings.embedQuietly(row.id);
  }

  async markFailed(posterId: string, message: string): Promise<void> {
    await this.prisma.posterExtraction
      .update({
        where: { id: posterId },
        data: { status: 'failed', error: message },
      })
      .catch(() => undefined);
  }

  async list(query: PosterQuery) {
    this.ready();
    const where: Prisma.PosterExtractionWhereInput = {
      status: query.status,
      party: query.party
        ? {
            equals: canonicalParty(query.party) ?? query.party,
            mode: 'insensitive',
          }
        : undefined,
      state: query.state
        ? {
            equals: canonicalState(query.state) ?? query.state,
            mode: 'insensitive',
          }
        : undefined,
      category: query.category
        ? {
            equals: canonicalCategory(query.category) ?? query.category,
            mode: 'insensitive',
          }
        : undefined,
      OR: query.q
        ? [
            { sourceName: { contains: query.q, mode: 'insensitive' } },
            { occasion: { contains: query.q, mode: 'insensitive' } },
            { summary: { contains: query.q, mode: 'insensitive' } },
            { keywords: { has: query.q.toLowerCase() } },
          ]
        : undefined,
    };
    const [rows, total] = await Promise.all([
      this.prisma.posterExtraction.findMany({
        where,
        select: LIST_FIELDS,
        orderBy: { createdAt: 'desc' },
        take: query.take,
        skip: query.skip,
      }),
      this.prisma.posterExtraction.count({ where }),
    ]);
    const links = await this.links(rows.map((row) => row.mediaPath));
    return {
      total,
      items: rows.map((row) => ({
        ...row,
        costUsd: toNumber(row.costUsd),
        imageUrl: links.get(row.mediaPath ?? '') ?? null,
      })),
    };
  }

  async summary() {
    this.ready();
    const [byStatus, cost] = await Promise.all([
      this.prisma.posterExtraction.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
      this.prisma.posterExtraction.aggregate({ _sum: { costUsd: true } }),
    ]);
    const counts = { pending: 0, processing: 0, done: 0, failed: 0 };
    for (const group of byStatus) counts[group.status] = group._count._all;
    return {
      ...counts,
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      costUsd: toNumber(cost._sum.costUsd) ?? 0,
    };
  }

  async get(id: string) {
    this.ready();
    const row = await this.prisma.posterExtraction.findUnique({
      where: { id },
    });
    if (!row) throw new NotFoundException('Poster not found');
    const links = await this.links([row.mediaPath]);
    return {
      ...row,
      costUsd: toNumber(row.costUsd),
      imageUrl: links.get(row.mediaPath ?? '') ?? null,
    };
  }

  /**
   * Party, state or category set by hand. A value that differs from the stored one is marked as edited, so a rerun of
   * the extraction keeps it; saving an unchanged value leaves it as extracted. Empty clears it (and counts as edited).
   */
  async updateAffiliation(
    id: string,
    patch: {
      party?: string | null;
      state?: string | null;
      category?: string | null;
    },
  ) {
    this.ready();
    const row = await this.prisma.posterExtraction.findUnique({
      where: { id },
      select: { party: true, state: true, category: true },
    });
    if (!row) throw new NotFoundException('Poster not found');
    const data: Prisma.PosterExtractionUpdateInput = {};
    if (patch.party !== undefined) {
      const party = canonicalParty(patch.party);
      if (party !== row.party)
        Object.assign(data, { party, partyEdited: true });
    }
    if (patch.state !== undefined) {
      const state = canonicalState(patch.state);
      if (state !== row.state)
        Object.assign(data, { state, stateEdited: true });
    }
    if (patch.category !== undefined) {
      const category = canonicalCategory(patch.category);
      if (category !== row.category)
        Object.assign(data, { category, categoryEdited: true });
    }
    if (Object.keys(data).length)
      await this.prisma.posterExtraction.update({ where: { id }, data });
    return this.get(id);
  }

  /** The categories to offer: the usual three, then any others already in use. */
  async categories(): Promise<string[]> {
    this.ready();
    const used = await this.prisma.posterExtraction.findMany({
      where: { category: { not: null } },
      distinct: ['category'],
      select: { category: true },
    });
    const names = CATEGORIES.map(([name]) => name);
    for (const { category } of used)
      if (category && !names.includes(category)) names.push(category);
    return names;
  }

  /** Queues a poster again: a failed one, or a done one to redo with the current extraction. */
  async retry(id: string) {
    this.ready();
    const row = await this.prisma.posterExtraction.findUnique({
      where: { id },
    });
    if (!row) throw new NotFoundException('Poster not found');
    if (row.status === 'processing')
      throw new BadRequestException('Poster is being extracted now');
    if (!row.mediaPath)
      throw new BadRequestException(
        'Poster has no stored image: add the file again',
      );
    await this.prisma.posterExtraction.update({
      where: { id },
      data: { status: 'pending', error: null },
    });
    await this.enqueue(id);
    return { id, status: 'pending' };
  }

  /** Queues every failed poster again. */
  async retryFailed() {
    this.ready();
    const failed = await this.prisma.posterExtraction.findMany({
      where: { status: 'failed', mediaPath: { not: null } },
      select: { id: true },
    });
    for (const { id } of failed) {
      await this.prisma.posterExtraction.update({
        where: { id },
        data: { status: 'pending', error: null },
      });
      await this.enqueue(id);
    }
    return { requeued: failed.length };
  }

  async remove(id: string) {
    this.ready();
    const row = await this.prisma.posterExtraction.findUnique({
      where: { id },
    });
    if (!row) throw new NotFoundException('Poster not found');
    if (row.mediaPath) await this.media.remove(row.mediaPath);
    await this.prisma.posterExtraction.delete({ where: { id } });
    return { id, deleted: true };
  }

  private async enqueue(posterId: string) {
    // The job id is per attempt so a retry is not dropped as a duplicate of a finished job.
    await this.queue.add(
      'extract-poster',
      { posterId },
      { jobId: `poster-${posterId}-${Date.now()}` },
    );
  }

  private async links(paths: (string | null)[]) {
    return this.media
      .signedUrls(paths.filter((path): path is string => Boolean(path)))
      .catch((error) => {
        this.logger.warn('Could not sign poster links', {
          error: error instanceof Error ? error.message : error,
        });
        return new Map<string, string | null>();
      });
  }

  private ready() {
    this.prisma.assertConfigured();
    if (!this.media.configured)
      throw new ServiceUnavailableException(
        'Media bucket is not configured: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY',
      );
  }
}

function toNumber(
  value: { toNumber(): number } | null | undefined,
): number | null {
  return value == null ? null : value.toNumber();
}

/** A second copy of an image in the same upload: a duplicate of the first copy (or rejected with it). */
export function sameUpload(name: string, first: BatchItem): BatchItem {
  if (first.result === 'rejected')
    return { file: name, result: 'rejected', error: first.error };
  return {
    file: name,
    result: 'duplicate',
    id: first.id,
    status: first.result === 'duplicate' ? first.status : 'pending',
  };
}
