import { Module } from '@nestjs/common';
import { ModelsModule } from '../ai/models.module.js';
import { FaceVerifierService } from '../posters/pipeline/face-verifier.service.js';
import { PlaygroundController } from './playground.controller.js';
import { PlaygroundService } from './playground.service.js';

/** The reference-first test flow (extraction and creation tabs at GET /playground). */
@Module({
  imports: [ModelsModule],
  controllers: [PlaygroundController],
  providers: [PlaygroundService, FaceVerifierService],
  // The creations API runs the same engine (PlaygroundService.generate).
  exports: [PlaygroundService],
})
export class PlaygroundModule {}
