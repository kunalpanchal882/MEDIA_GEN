import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ModelsModule } from '../ai/models.module.js';
import { DesignRetrievalService } from './design-retrieval.service.js';
import { FaceDetectorService } from './face-detector.service.js';
import { LayoutExtractorService } from './layout-extractor.service.js';
import { LIBRARY_QUEUE } from './library.constants.js';
import { LibraryController } from './library.controller.js';
import { LibraryProcessor } from './library.processor.js';
import { LibraryService } from './library.service.js';
import { DesignRepository } from './repository/design.repository.js';

@Module({
  imports: [
    ModelsModule,
    BullModule.registerQueue({
      name: LIBRARY_QUEUE,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    }),
  ],
  controllers: [LibraryController],
  providers: [
    DesignRepository,
    LayoutExtractorService,
    LibraryService,
    LibraryProcessor,
    DesignRetrievalService,
    FaceDetectorService,
  ],
  exports: [DesignRetrievalService, LibraryService],
})
export class LibraryModule {}
