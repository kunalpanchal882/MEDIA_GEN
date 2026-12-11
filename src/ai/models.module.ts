import { createGoogle } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { AiModule } from '@nestjs/ai';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { EmbeddingsService } from './embeddings.service.js';
import { ImageModelsService } from './image-models.service.js';

/**
 * Language, vision and embedding models through `@nestjs/ai` (the AI SDK with timeouts, retries and fallback),
 * and image models through `ImageModelsService`.
 */
@Module({
  imports: [
    AiModule.forRootAsync({
      isGlobal: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const google = createGoogle({
          apiKey: config.get('GOOGLE_GENERATIVE_AI_API_KEY', { infer: true }),
        });
        const openai = createOpenAI({
          apiKey: config.get('OPENAI_API_KEY', { infer: true }),
        });
        // A model id names its provider: OpenAI's (gpt-…, o…) or Gemini's.
        const prices = config.get('LLM_PRICES_USD', { infer: true });
        const chat = (modelId: string) => ({
          model: isOpenAIModel(modelId) ? openai(modelId) : google(modelId),
          pricing: prices[modelId],
        });
        return {
          models: {
            default: chat(config.get('LLM_MODEL', { infer: true })),
            extraction: chat(config.get('EXTRACTION_MODEL', { infer: true })),
            director: {
              ...chat(config.get('ART_DIRECTOR_MODEL', { infer: true })),
              fallback: 'default',
            },
            // Short text calls of the creation API: does the found template fit, and the fallback prompt's values.
            alignment: {
              ...chat(
                config.get('ALIGNMENT_MODEL', { infer: true }) ??
                  config.get('LLM_MODEL', { infer: true }),
              ),
              timeout: '60s',
            },
            // Reads whole posters and writes long prompts: slower than the other calls.
            reference: {
              ...chat(config.get('REFERENCE_MODEL', { infer: true })),
              timeout: '240s',
            },
          },
          embeddingModels: {
            default: google.embedding(
              config.get('EMBEDDING_MODEL', { infer: true }),
            ),
          },
          defaults: {
            timeout: '90s',
            retry: { attempts: 3 },
            temperature: 0.2,
          },
        };
      },
    }),
  ],
  providers: [ImageModelsService, EmbeddingsService],
  exports: [ImageModelsService, EmbeddingsService],
})
export class ModelsModule {}

export const isOpenAIModel = (modelId: string) => /^(gpt-|o\d)/.test(modelId);
