import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmbeddingsService } from '../ai/embeddings.service.js';
import type { Env } from '../config/env.schema.js';
import { EMBEDDING_DIMENSIONS } from '../database/schema/designs.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MediaBucketService } from '../supabase/media-bucket.service.js';

/** A pgvector literal: "[0.1,0.2,…]". */
export const toVector = (values: number[]) => `[${values.join(',')}]`;

/** The text embedded with a poster's image: what it is for, in the words a request would use. */
export function templateDescription(row: {
  category: string | null;
  posterType: string | null;
  occasion: string | null;
  party: string | null;
  state: string | null;
  languages: string[];
  mood: string | null;
  style: string | null;
  summary: string | null;
  keywords: string[];
}): string {
  return [
    row.category && `category: ${row.category}`,
    row.posterType && `type: ${row.posterType.replaceAll('_', ' ')}`,
    row.occasion && `occasion: ${row.occasion}`,
    row.party && `party: ${row.party}`,
    row.state && `state: ${row.state}`,
    row.languages.length && `language: ${row.languages.join(', ')}`,
    row.mood && `mood: ${row.mood}`,
    row.style && `style: ${row.style}`,
    row.summary,
    row.keywords.length && `keywords: ${row.keywords.join(', ')}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Embeds catalog posters for template search: one multimodal embedding of the image with its description, in the
 * same space as text, so a request's words rank poster images directly. Stored in the pgvector column.
 */
@Injectable()
export class TemplateEmbeddingService {
  private readonly logger = new Logger(TemplateEmbeddingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaBucketService,
    private readonly embeddings: EmbeddingsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async embed(posterId: string): Promise<void> {
    const row = await this.prisma.posterExtraction.findUnique({
      where: { id: posterId },
    });
    if (!row) throw new NotFoundException('Poster not found');
    if (row.status !== 'done' || !row.mediaPath)
      throw new Error('Only extracted posters with an image are embedded');
    const image = {
      data: await this.media.download(row.mediaPath),
      mediaType: row.mimeType,
    };
    const vector = await this.embeddings.embedImage(
      image,
      'template-embed',
      templateDescription(row),
    );
    if (vector.length !== EMBEDDING_DIMENSIONS)
      throw new Error(
        `Embedding has ${vector.length} dimensions, expected ${EMBEDDING_DIMENSIONS}`,
      );
    const model = this.config.get('EMBEDDING_MODEL', { infer: true });
    await this.prisma.$executeRaw`
      UPDATE catalog.poster_extractions
      SET embedding = ${toVector(vector)}::extensions.vector,
          embedding_model = ${model},
          embedded_at = now()
      WHERE id = ${row.id}::uuid`;
  }

  /** Embeds a poster and logs instead of failing: a missing embedding only lowers it in search until backfilled. */
  async embedQuietly(posterId: string): Promise<boolean> {
    try {
      await this.embed(posterId);
      return true;
    } catch (error) {
      this.logger.warn('Template embedding failed', {
        posterId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  /** Embeds every extracted poster that has no embedding yet, several at once, in the background. */
  startMissing(): EmbeddingRunView {
    this.prisma.assertConfigured();
    if (!this.current?.running) {
      const run: EmbeddingRun = {
        running: true,
        total: 0,
        embedded: 0,
        failed: 0,
        errors: [],
        startedAt: new Date(),
        finishedAt: null,
      };
      this.current = run;
      void this.runMissing(run);
    }
    return this.view(this.current);
  }

  /** The latest backfill run (null before the first), with how many posters are embedded and still missing. */
  async status() {
    this.prisma.assertConfigured();
    const [embedded, missing] = await Promise.all([
      this.prisma.posterExtraction.count({
        where: { embeddedAt: { not: null } },
      }),
      this.prisma.posterExtraction.count({
        where: { status: 'done', mediaPath: { not: null }, embeddedAt: null },
      }),
    ]);
    return {
      model: this.config.get('EMBEDDING_MODEL', { infer: true }),
      concurrency: EMBEDDING_CONCURRENCY,
      embedded,
      missing,
      run: this.current ? this.view(this.current) : null,
    };
  }

  private current: EmbeddingRun | null = null;

  private async runMissing(run: EmbeddingRun): Promise<void> {
    try {
      const missing = await this.prisma.posterExtraction.findMany({
        where: { status: 'done', mediaPath: { not: null }, embeddedAt: null },
        select: { id: true, sourceName: true },
        orderBy: { createdAt: 'asc' },
      });
      run.total = missing.length;
      this.logger.log('Embedding missing posters', {
        count: missing.length,
        concurrency: EMBEDDING_CONCURRENCY,
      });
      let next = 0;
      // A small pool of workers over one list: each takes the next poster until none are left.
      const worker = async () => {
        while (next < missing.length) {
          const poster = missing[next++];
          try {
            await this.embed(poster.id);
            run.embedded++;
          } catch (error) {
            run.failed++;
            const message =
              error instanceof Error ? error.message : String(error);
            if (run.errors.length < 20)
              run.errors.push(`${poster.sourceName}: ${message}`);
            this.logger.warn('Template embedding failed', {
              posterId: poster.id,
              error: message,
            });
          }
        }
      };
      await Promise.all(
        Array.from(
          { length: Math.min(EMBEDDING_CONCURRENCY, missing.length) },
          worker,
        ),
      );
    } catch (error) {
      run.errors.push(error instanceof Error ? error.message : String(error));
    } finally {
      run.running = false;
      run.finishedAt = new Date();
      this.logger.log('Embedding run finished', {
        embedded: run.embedded,
        failed: run.failed,
      });
    }
  }

  private view(run: EmbeddingRun): EmbeddingRunView {
    return { ...run, errors: [...run.errors] };
  }
}

/** Posters embedded at the same time in a backfill run. */
export const EMBEDDING_CONCURRENCY = 8;

export interface EmbeddingRun {
  running: boolean;
  /** Posters the run found missing an embedding. */
  total: number;
  embedded: number;
  failed: number;
  /** The first errors, with the poster's file name. */
  errors: string[];
  startedAt: Date;
  finishedAt: Date | null;
}
export type EmbeddingRunView = EmbeddingRun;
