import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  CREATION_CONCURRENCY,
  CREATIONS_QUEUE,
  type RunCreationJob,
} from './creations.constants.js';
import { CreationsService } from './creations.service.js';
import { workerOptions } from '../common/queue/worker-options.js';

/** Runs queued creations, a few at a time. */
@Processor(
  CREATIONS_QUEUE,
  workerOptions({ concurrency: CREATION_CONCURRENCY }),
)
export class CreationsProcessor extends WorkerHost {
  private readonly logger = new Logger(CreationsProcessor.name);

  constructor(private readonly creations: CreationsService) {
    super();
  }

  async process(job: Job<RunCreationJob>): Promise<void> {
    await this.creations.run(job.data.creationId);
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<RunCreationJob>, error: Error): Promise<void> {
    if (job.attemptsMade < (job.opts.attempts ?? 1)) return;
    this.logger.error('Creation failed', {
      creationId: job.data.creationId,
      error: error.message,
    });
    await this.creations.markFailed(job.data.creationId, error.message);
  }
}
