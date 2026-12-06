import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { LIBRARY_QUEUE, type ExtractDesignJob } from './library.constants.js';
import { LibraryService } from './library.service.js';
import { workerOptions } from '../common/queue/worker-options.js';

@Processor(LIBRARY_QUEUE, workerOptions())
export class LibraryProcessor extends WorkerHost {
  private readonly logger = new Logger(LibraryProcessor.name);

  constructor(private readonly library: LibraryService) {
    super();
  }

  process(job: Job<ExtractDesignJob>): Promise<void> {
    return this.library.extract(job.data.designId, job.data.version);
  }

  /** After the last retry, the extraction is marked failed so it never stays pending. */
  @OnWorkerEvent('failed')
  async onFailed(job: Job<ExtractDesignJob>, error: Error): Promise<void> {
    if (job.attemptsMade < (job.opts.attempts ?? 1)) return;
    this.logger.error('Design extraction failed', {
      ...job.data,
      error: error.message,
    });
    await this.library.markFailed(
      job.data.designId,
      job.data.version,
      error.message,
    );
  }
}
