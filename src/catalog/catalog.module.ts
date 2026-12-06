import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ModelsModule } from '../ai/models.module.js';
import { FaceVerifierService } from '../posters/pipeline/face-verifier.service.js';
import { BrandAssetsService } from './brand-assets.service.js';
import { CATALOG_QUEUE } from './catalog.constants.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogProcessor } from './catalog.processor.js';
import { PosterCatalogService } from './poster-catalog.service.js';
import { TemplateEmbeddingService } from './template-embedding.service.js';
import { UploadBatchesService } from './upload-batches.service.js';

/** The catalog in Supabase: batch poster extraction, party leaders and party logos, and their page at GET /catalog. */
@Module({
  imports: [
    ModelsModule,
    BullModule.registerQueue({
      name: CATALOG_QUEUE,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 20_000 },
        removeOnComplete: 200,
        removeOnFail: 500,
      },
    }),
  ],
  controllers: [CatalogController],
  exports: [TemplateEmbeddingService],
  providers: [
    PosterCatalogService,
    UploadBatchesService,
    TemplateEmbeddingService,
    BrandAssetsService,
    CatalogProcessor,
    FaceVerifierService,
  ],
})
export class CatalogModule {}
