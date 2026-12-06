import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { ImageInput } from '../../ai/image-models.service.js';
import type { Env } from '../../config/env.schema.js';

const similarityResponse = z.object({ similarity: z.number().nullable() });
const facesResponse = z.object({
  faces: z.array(
    z.object({
      bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
      score: z.number(),
    }),
  ),
});
export type FaceBox = z.infer<typeof facesResponse>['faces'][number];

/**
 * ArcFace (InsightFace) cosine similarity, served by the face-service sidecar: the best match between the
 * reference photo's face and any face in the poster, or null when either image has no detectable face.
 */
@Injectable()
export class FaceVerifierService {
  private readonly base: string | undefined;

  constructor(config: ConfigService<Env, true>) {
    this.base = config.get('FACE_SERVICE_URL', { infer: true });
  }

  /** Whether a face service is set (FACE_SERVICE_URL). */
  get configured(): boolean {
    return Boolean(this.base);
  }

  private endpoint(path: string): string {
    if (!this.base)
      throw new ServiceUnavailableException(
        'Face service is not configured (FACE_SERVICE_URL)',
      );
    return new URL(path, this.base).toString();
  }

  /** Every face in the image as a box in fractions of the image ([x1, y1, x2, y2]), largest first. */
  async detect(image: ImageInput): Promise<FaceBox[]> {
    const response = await fetch(this.endpoint('/faces'), {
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

  async similarity(
    reference: ImageInput,
    candidate: ImageInput,
  ): Promise<number | null> {
    const response = await fetch(this.endpoint('/similarity'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        reference: reference.data.toString('base64'),
        candidate: candidate.data.toString('base64'),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok)
      throw new ServiceUnavailableException(
        `Face service answered ${response.status}`,
      );
    return similarityResponse.parse(await response.json()).similarity;
  }
}
