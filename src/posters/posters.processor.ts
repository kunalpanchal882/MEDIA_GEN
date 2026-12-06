import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { HttpException, Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { PosterPipelineService } from './pipeline/poster-pipeline.service.js';
import { POSTERS_QUEUE, type GeneratePosterJob } from './posters.constants.js';
import { PosterRepository } from './repository/poster.repository.js';
import { workerOptions } from '../common/queue/worker-options.js';

@Processor(POSTERS_QUEUE, workerOptions({ concurrency: 4 }))
export class PostersProcessor extends WorkerHost {
  private readonly logger = new Logger(PostersProcessor.name);

  constructor(
    private readonly pipeline: PosterPipelineService,
    private readonly posters: PosterRepository,
  ) {
    super();
  }

  async process(job: Job<GeneratePosterJob>): Promise<void> {
    try {
      await this.pipeline.run(job.data.requestId);
    } catch (error) {
      // A bad request (e.g. copy not in the prompt) fails the same way on every retry.
      if (error instanceof HttpException && error.getStatus() < 500)
        throw new UnrecoverableError(error.message);
      throw error;
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<GeneratePosterJob>, error: Error): Promise<void> {
    const final =
      error instanceof UnrecoverableError ||
      job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!final) return;
    this.logger.error('Poster generation failed', {
      requestId: job.data.requestId,
      error: error.message,
    });
    await this.posters.finish(job.data.requestId, 'failed', error.message);
  }
}
