import { z } from 'zod';

export const createAssetSchema = z.object({
  kind: z.enum(['leader', 'party_logo', 'party_symbol']),
  name: z.string().trim().min(1).max(120),
  authorization: z
    .string()
    .trim()
    .min(3)
    .max(500)
    .describe('Consent or licence record that authorises this image'),
});
export type CreateAsset = z.infer<typeof createAssetSchema>;

export const assetIdSchema = z.uuid();
