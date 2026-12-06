import { createGoogle } from '@ai-sdk/google';
import { createOpenAI, type OpenAIImageModelEditOptions } from '@ai-sdk/openai';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { generateImage, type ImageModel } from 'ai';
import sharp from 'sharp';
import type { Env } from '../config/env.schema.js';
import type { AspectRatio } from '../posters/posters.schemas.js';

/** The generators the model router chooses between (see the model research in the design doc). */
export const IMAGE_ROUTES = [
  'nano-banana-pro',
  'nano-banana-2',
  'gpt-image',
] as const;
export type ImageRoute = (typeof IMAGE_ROUTES)[number];

export interface ImageInput {
  data: Buffer;
  mediaType: string;
}

export interface GeneratedImage {
  data: Buffer;
  mediaType: string;
  modelId: string;
  costUsd: number | null;
}

interface RouteDefinition {
  model: Exclude<ImageModel, string>;
  options: (
    aspect: AspectRatio,
  ) => Pick<
    Parameters<typeof generateImage>[0],
    'aspectRatio' | 'size' | 'providerOptions'
  >;
}

const GENERATION_TIMEOUT_MS = 180_000;
const GPT_IMAGE_SIZES: Record<AspectRatio, `${number}x${number}`> = {
  '1:1': '1024x1024',
  '4:5': '1024x1280',
  '3:4': '1024x1536',
  '9:16': '1024x1536',
  '16:9': '1536x1024',
};

/** Image models behind one call, built with the AI SDK; each route keeps its provider-specific options. */
@Injectable()
export class ImageModelsService {
  private readonly routes: Record<ImageRoute, RouteDefinition>;
  private readonly prices: Record<string, number>;
  private readonly tokenPrices: Env['IMAGE_TOKEN_PRICES_USD'];

  constructor(config: ConfigService<Env, true>) {
    const google = createGoogle({
      apiKey: config.get('GOOGLE_GENERATIVE_AI_API_KEY', { infer: true }),
    });
    const openai = createOpenAI({
      apiKey: config.get('OPENAI_API_KEY', { infer: true }),
    });
    const gemini = (modelId: string): RouteDefinition => ({
      model: google.image(modelId),
      options: (aspect) => ({
        aspectRatio: aspect,
        providerOptions: { google: { imageConfig: { imageSize: '2K' } } },
      }),
    });

    this.prices = config.get('IMAGE_PRICES_USD', { infer: true });
    this.tokenPrices = config.get('IMAGE_TOKEN_PRICES_USD', { infer: true });
    this.routes = {
      'nano-banana-pro': gemini(
        config.get('NANO_BANANA_PRO_MODEL', { infer: true }),
      ),
      'nano-banana-2': gemini(
        config.get('NANO_BANANA_2_MODEL', { infer: true }),
      ),
      'gpt-image': {
        model: openai.image(config.get('GPT_IMAGE_MODEL', { infer: true })),
        options: (aspect) => ({
          size: GPT_IMAGE_SIZES[aspect],
          providerOptions: {
            // gpt-image-2.5 and later keep reference detail on their own and reject `inputFidelity`.
            openai: { quality: 'high' } satisfies OpenAIImageModelEditOptions,
          },
        }),
      },
    };
  }

  /**
   * Cuts the person out of a photo onto a transparent background with GPT Image. The model redraws the person,
   * so callers must verify the face against the original before using the result.
   */
  async cutout(photo: ImageInput): Promise<GeneratedImage> {
    const { model } = this.routes['gpt-image'];
    const { width = 1, height = 1 } = await sharp(photo.data).metadata();
    const { image, usage } = await generateImage({
      model,
      prompt: {
        text: `Remove the background from this photo. Keep the person exactly as they are: same face, expression, hair, skin tone, clothes, pose, lighting and proportions. Do not retouch, restyle or move anything. Output only the person, head to the bottom of the frame, on a fully transparent background with clean hair edges.`,
        images: [photo.data],
      },
      size: width > height ? '1536x1024' : '1024x1536',
      providerOptions: {
        openai: {
          quality: 'high',
          background: 'transparent',
          outputFormat: 'png',
        } satisfies OpenAIImageModelEditOptions,
      },
      abortSignal: AbortSignal.timeout(GENERATION_TIMEOUT_MS),
    });
    return {
      data: Buffer.from(image.uint8Array),
      mediaType: image.mediaType,
      modelId: model.modelId,
      costUsd: this.costOf(model.modelId, usage),
    };
  }

  /** Generates one image; `images` are visual references (layouts, authorised photos, logos) or an image to edit. */
  async generate(
    route: ImageRoute,
    prompt: string,
    images: ImageInput[],
    aspect: AspectRatio,
  ): Promise<GeneratedImage> {
    const { model, options } = this.routes[route];
    const { image, usage } = await generateImage({
      model,
      prompt: images.length
        ? { text: prompt, images: images.map((input) => input.data) }
        : prompt,
      ...options(aspect),
      abortSignal: AbortSignal.timeout(GENERATION_TIMEOUT_MS),
    });
    return {
      data: Buffer.from(image.uint8Array),
      mediaType: image.mediaType,
      modelId: model.modelId,
      costUsd: this.costOf(model.modelId, usage),
    };
  }

  /** From the tokens the call used when the model is billed by tokens, else the flat per-image price. */
  private costOf(
    modelId: string,
    usage: { inputTokens: number | undefined; outputTokens: number | undefined },
  ): number | null {
    const rate = this.tokenPrices[modelId];
    if (rate && usage.outputTokens !== undefined)
      return (
        ((usage.inputTokens ?? 0) * rate.input +
          usage.outputTokens * rate.output) /
        1_000_000
      );
    return this.prices[modelId] ?? null;
  }
}
