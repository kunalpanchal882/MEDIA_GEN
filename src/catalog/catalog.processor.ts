import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import { CATALOG_QUEUE, type ExtractPosterJob } from './catalog.constants.js';
import { PosterCatalogService } from './poster-catalog.service.js';
import { workerOptions } from '../common/queue/worker-options.js';
import type { Env } from '../config/env.schema.js';

/**
 * Extracts queued posters CATALOG_CONCURRENCY at a time (10 by default): a 50-poster upload takes minutes, not most of
 * an hour, while the paid vision calls stay few enough for the provider's rate limit and the database pool.
 */
@Processor(CATALOG_QUEUE, workerOptions({ concurrency: 1 }))
export class CatalogProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(CatalogProcessor.name);

  constructor(
    private readonly posters: PosterCatalogService,
    private readonly config: ConfigService<Env, true>,
  ) {
    super();
  }

  /** The decorator's options are fixed when the class loads: the configured concurrency is set once workers exist. */
  onApplicationBootstrap(): void {
    const concurrency = this.config.get('CATALOG_CONCURRENCY', { infer: true });
    this.worker.concurrency = concurrency;
    this.logger.log(`Catalog extraction runs ${concurrency} at a time`);
  }

  async process(job: Job<ExtractPosterJob>): Promise<void> {
    await this.posters.extract(job.data.posterId);
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<ExtractPosterJob>, error: Error): Promise<void> {
    if (job.attemptsMade < (job.opts.attempts ?? 1)) return;
    this.logger.error('Poster extraction failed', {
      posterId: job.data.posterId,
      error: error.message,
    });
    await this.posters.markFailed(job.data.posterId, error.message);
  }
}
