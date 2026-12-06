import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  EVALUATIONS_QUEUE,
  type RunEvaluationJob,
} from './evaluations.constants.js';
import { EvaluationsService } from './evaluations.service.js';
import { workerOptions } from '../common/queue/worker-options.js';

@Processor(EVALUATIONS_QUEUE, workerOptions())
export class EvaluationsProcessor extends WorkerHost {
  private readonly logger = new Logger(EvaluationsProcessor.name);

  constructor(private readonly evaluations: EvaluationsService) {
    super();
  }

  process(job: Job<RunEvaluationJob>): Promise<void> {
    return this.evaluations.run(job.data.evaluationId);
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<RunEvaluationJob>, error: Error): Promise<void> {
    this.logger.error('Evaluation failed', {
      evaluationId: job.data.evaluationId,
      error: error.message,
    });
    await this.evaluations.markFailed(job.data.evaluationId, error.message);
  }
}
