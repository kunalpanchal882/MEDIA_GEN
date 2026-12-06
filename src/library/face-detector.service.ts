import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { ImageInput } from '../ai/image-models.service.js';
import type { Env } from '../config/env.schema.js';
import type { Measurements } from './measure.js';

const facesResponse = z.object({
  faces: z.array(
    z.object({
      bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
      score: z.number(),
    }),
  ),
});

/** Face boxes from the face-service sidecar (InsightFace detector): exact where a vision model's boxes are rough. */
@Injectable()
export class FaceDetectorService {
  private readonly url: string;

  constructor(config: ConfigService<Env, true>) {
    this.url = new URL(
      '/faces',
      config.get('FACE_SERVICE_URL', { infer: true }),
    ).toString();
  }

  async detect(image: ImageInput): Promise<Measurements['faces']> {
    const response = await fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image: image.data.toString('base64') }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok)
      throw new ServiceUnavailableException(
        `Face service answered ${response.status}`,
      );
    return facesResponse.parse(await response.json()).faces;
  }
}
