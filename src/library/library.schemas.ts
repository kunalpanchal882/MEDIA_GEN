import { z } from 'zod';
import { EXTRACTION_VERSION_NAMES } from './extraction-versions.js';

/** Multipart fields sent with a reference poster: who owns it and on what terms it may be used. */
export const ingestDesignSchema = z.object({
  source: z.string().trim().min(1).max(500),
  license: z.string().trim().min(1).max(200),
  rightsHolder: z.string().trim().min(1).max(200),
});
export type IngestDesign = z.infer<typeof ingestDesignSchema>;

export const designIdSchema = z.uuid();

export const listDesignsSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListDesigns = z.infer<typeof listDesignsSchema>;

/** Runs one prompt version over the library, or over the listed designs only. */
export const runExtractionSchema = z.object({
  version: z.enum(EXTRACTION_VERSION_NAMES),
  designIds: z.array(z.uuid()).min(1).max(1000).optional(),
});
export type RunExtraction = z.infer<typeof runExtractionSchema>;
