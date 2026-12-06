import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { CATALOG_QUEUE, type ExtractPosterJob } from './catalog.constants.js';
import { PosterCatalogService } from './poster-catalog.service.js';
import { workerOptions } from '../common/queue/worker-options.js';

/** Extracts queued posters one at a time (concurrency 1), so a big batch never runs many paid calls at once. */
@Processor(CATALOG_QUEUE, workerOptions({ concurrency: 1 }))
export class CatalogProcessor extends WorkerHost {
  private readonly logger = new Logger(CatalogProcessor.name);

  constructor(private readonly posters: PosterCatalogService) {
    super();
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
