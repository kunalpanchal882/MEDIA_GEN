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
  private readonly url: string | undefined;

  constructor(config: ConfigService<Env, true>) {
    const base = config.get('FACE_SERVICE_URL', { infer: true });
    this.url = base ? new URL('/faces', base).toString() : undefined;
  }

  async detect(image: ImageInput): Promise<Measurements['faces']> {
    if (!this.url)
      throw new ServiceUnavailableException(
        'Face service is not configured (FACE_SERVICE_URL)',
      );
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
