import type {
  PosterRequest,
  PosterVariant,
} from '../database/schema/posters.js';

/** The request with its generation records; images are links, served only while not withdrawn. */
export const toPosterResponse = (
  request: PosterRequest,
  variants: PosterVariant[],
) => ({
  id: request.id,
  status: request.status,
  error: request.error,
  input: request.input,
  intent: request.intent,
  withdrawnAt: request.withdrawnAt,
  withdrawReason: request.withdrawReason,
  createdAt: request.createdAt,
  variants: variants.map((variant) => ({
    index: variant.index,
    status: variant.status,
    model: variant.model,
    imageUrl:
      variant.imageKey && !request.withdrawnAt
        ? `/posters/${request.id}/variants/${variant.index}/image`
        : null,
    attempts: variant.attempts,
    fixes: variant.fixes,
    qa: variant.qa,
    referenceDesignIds: variant.referenceDesignIds,
    assetIds: variant.assetIds,
    prompt: variant.prompt,
    artDirection: variant.artDirection,
    costUsd: variant.costUsd,
    createdAt: variant.createdAt,
  })),
});
export type PosterResponse = ReturnType<typeof toPosterResponse>;
