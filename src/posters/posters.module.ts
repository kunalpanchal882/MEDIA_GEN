import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ModelsModule } from '../ai/models.module.js';
import { AssetsModule } from '../assets/assets.module.js';
import { LibraryModule } from '../library/library.module.js';
import { LayoutRefinerService } from './layered/layout-refiner.service.js';
import { LayeredPosterService } from './layered/layered-poster.service.js';
import { CompositorService } from './pipeline/compositor.service.js';
import { FaceVerifierService } from './pipeline/face-verifier.service.js';
import { PosterPipelineService } from './pipeline/poster-pipeline.service.js';
import { QaService } from './pipeline/qa.service.js';
import { POSTERS_QUEUE } from './posters.constants.js';
import { PostersController } from './posters.controller.js';
import { PostersProcessor } from './posters.processor.js';
import { PostersService } from './posters.service.js';
import { PosterRepository } from './repository/poster.repository.js';

@Module({
  imports: [
    ModelsModule,
    AssetsModule,
    LibraryModule,
    BullModule.registerQueue({
      name: POSTERS_QUEUE,
      // Model calls retry on their own; a job retry reruns the request once after a crash or outage.
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    }),
  ],
  controllers: [PostersController],
  providers: [
    PosterRepository,
    PostersService,
    PostersProcessor,
    PosterPipelineService,
    QaService,
    FaceVerifierService,
    CompositorService,
    LayeredPosterService,
    LayoutRefinerService,
  ],
  exports: [PostersService],
})
export class PostersModule {}
