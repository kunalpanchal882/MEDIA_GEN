import { AiService } from '@nestjs/ai';
import { Injectable } from '@nestjs/common';
import { EMBEDDING_DIMENSIONS } from '../database/schema/designs.js';
import type { ImageInput } from './image-models.service.js';

/** Text and image embeddings in one multimodal space, so a text query ranks poster images directly. */
@Injectable()
export class EmbeddingsService {
  constructor(private readonly ai: AiService) {}

  async embedText(text: string, label: string): Promise<number[]> {
    const { embedding } = await this.ai.embed({
      label,
      value: text,
      providerOptions: {
        google: { outputDimensionality: EMBEDDING_DIMENSIONS },
      },
    });
    return embedding;
  }

  /** One joint embedding of an image and, optionally, its description. */
  async embedImage(
    image: ImageInput,
    label: string,
    description = '',
  ): Promise<number[]> {
    const { embedding } = await this.ai.embed({
      label,
      value: description,
      providerOptions: {
        google: {
          outputDimensionality: EMBEDDING_DIMENSIONS,
          content: [
            [
              {
                inlineData: {
                  mimeType: image.mediaType,
                  data: image.data.toString('base64'),
                },
              },
            ],
          ],
        },
      },
    });
    return embedding;
  }
}
