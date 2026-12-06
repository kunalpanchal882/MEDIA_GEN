import { z } from 'zod';
import { IMAGE_ROUTES } from '../ai/image-models.service.js';
import { createPosterSchema } from '../posters/posters.schemas.js';

export const createEvaluationSchema = z.object({
  name: z.string().trim().min(1).max(120),
  /** Candidate generators; the first is the baseline for the blind pairwise comparison. */
  models: z.array(z.enum(IMAGE_ROUTES)).min(1).max(IMAGE_ROUTES.length),
  /** A fixed request set (about 50: mixed Hindi/English, 1-3 leaders, different event types). */
  requests: z
    .array(createPosterSchema.omit({ model: true, variants: true }))
    .min(1)
    .max(100),
  variantsPerRequest: z.number().int().min(1).max(4).default(3),
});
export type CreateEvaluation = z.infer<typeof createEvaluationSchema>;

export const evaluationIdSchema = z.uuid();
