import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { HttpException, Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { DriveImportService } from './drive-import.service.js';
import { DRIVE_QUEUE, type RunImportJob } from './drive.constants.js';
import { workerOptions } from '../common/queue/worker-options.js';

@Processor(DRIVE_QUEUE, workerOptions())
export class DriveProcessor extends WorkerHost {
  private readonly logger = new Logger(DriveProcessor.name);

  constructor(private readonly imports: DriveImportService) {
    super();
  }

  async process(job: Job<RunImportJob>): Promise<void> {
    try {
      await this.imports.run(job.data.importId);
    } catch (error) {
      // Revoked access or a deleted folder fails the same way on every retry.
      if (error instanceof HttpException && error.getStatus() < 500)
        throw new UnrecoverableError(error.message);
      throw error;
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<RunImportJob>, error: Error): Promise<void> {
    const final =
      error instanceof UnrecoverableError ||
      job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!final) return;
    this.logger.error('Drive import failed', {
      importId: job.data.importId,
      error: error.message,
    });
    await this.imports.markFailed(job.data.importId, error.message);
  }
}
