import { AiService } from '@nestjs/ai';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { ImageInput } from '../ai/image-models.service.js';
import { toFilePart } from '../common/utils/image.util.js';
import {
  EXTRACTION_VERSIONS,
  type ExtractionVersion,
} from './extraction-versions.js';
import type { PosterAnalysis } from './poster-analysis.schema.js';

/** The vision step of the offline pipeline: one poster image in, one validated poster analysis out. */
@Injectable()
export class LayoutExtractorService {
  constructor(private readonly ai: AiService) {}

  /** Analyses the poster with the prompt of `version` on the extraction model, and says which model answered. */
  async extract(
    image: ImageInput,
    version: ExtractionVersion,
  ): Promise<{ analysis: PosterAnalysis; model: string }> {
    const { schema, instructions } = EXTRACTION_VERSIONS[version];
    const { object, model } = await this.ai.generateObject({
      model: 'extraction',
      label: `poster-analysis-${version}`,
      schema: schema as z.ZodType<PosterAnalysis>,
      schemaName: 'PosterAnalysis',
      instructions,
      messages: [{ role: 'user', content: [toFilePart(image)] }],
    });
    return { analysis: object, model: model.modelId };
  }
}
