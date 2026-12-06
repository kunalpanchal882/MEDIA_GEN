import { Module } from '@nestjs/common';
import { ModelsModule } from '../ai/models.module.js';
import { TemplateSearchService } from './template-search.service.js';
import { TemplatesController } from './templates.controller.js';

/** POST /v1/templates/search: ranked catalog posters for a prompt, party, state and category. */
@Module({
  imports: [ModelsModule],
  controllers: [TemplatesController],
  providers: [TemplateSearchService],
  exports: [TemplateSearchService],
})
export class TemplatesModule {}
