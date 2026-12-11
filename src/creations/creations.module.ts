import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ModelsModule } from '../ai/models.module.js';
import { PlaygroundModule } from '../playground/playground.module.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { CREATIONS_QUEUE } from './creations.constants.js';
import { CreationsController } from './creations.controller.js';
import { CreationsProcessor } from './creations.processor.js';
import { CreationsService } from './creations.service.js';
import { FallbackPromptsService } from './fallback-prompts.js';
import { TemplateAlignmentService } from './template-alignment.js';
import { StudioController } from './studio.controller.js';

/** POST /v1/creations: queued poster creation from a prompt, a character photo, leaders and a logo. */
@Module({
  imports: [
    ModelsModule,
    PlaygroundModule,
    TemplatesModule,
    BullModule.registerQueue({
      name: CREATIONS_QUEUE,
      // A run spends money on models: no automatic retry.
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: 500,
        removeOnFail: 500,
      },
    }),
  ],
  controllers: [CreationsController, StudioController],
  providers: [
    CreationsService,
    CreationsProcessor,
    TemplateAlignmentService,
    FallbackPromptsService,
  ],
})
export class CreationsModule {}
