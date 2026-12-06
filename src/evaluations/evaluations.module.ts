import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ModelsModule } from '../ai/models.module.js';
import { PostersModule } from '../posters/posters.module.js';
import { EVALUATIONS_QUEUE } from './evaluations.constants.js';
import { EvaluationsController } from './evaluations.controller.js';
import { EvaluationsProcessor } from './evaluations.processor.js';
import { EvaluationsService } from './evaluations.service.js';
import { EvaluationRepository } from './repository/evaluation.repository.js';

@Module({
  imports: [
    ModelsModule,
    PostersModule,
    // No job retry: a rerun would pay for every generation again.
    BullModule.registerQueue({
      name: EVALUATIONS_QUEUE,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    }),
  ],
  controllers: [EvaluationsController],
  providers: [EvaluationRepository, EvaluationsService, EvaluationsProcessor],
})
export class EvaluationsModule {}
