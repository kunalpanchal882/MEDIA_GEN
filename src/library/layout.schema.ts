/** Layout primitives of the generation side: the zones an art direction plans and QA checks. */
import { z } from 'zod';

export const ASPECT_RATIOS = ['1:1', '4:5', '3:4', '9:16', '16:9'] as const;
export const LANGUAGES = ['hi', 'en', 'mixed'] as const;

export const ZONE_ROLES = [
  'headline',
  'subheadline',
  'leader_primary',
  'leader_secondary',
  'event_details',
  'slogan',
  'party_logo',
  'party_symbol',
  'call_to_action',
] as const;
export type ZoneRole = (typeof ZONE_ROLES)[number];

export const TEXT_ROLES = [
  'headline',
  'subheadline',
  'event_details',
  'slogan',
  'call_to_action',
] as const;
export type TextRole = (typeof TEXT_ROLES)[number];

/** Normalised [x0, y0, x1, y1], origin top-left, each in 0..1. */
export const bboxSchema = z
  .array(z.number().min(0).max(1))
  .length(4)
  .refine(
    ([x0, y0, x1, y1]) => x1 > x0 && y1 > y0,
    'bbox must be [x0, y0, x1, y1] with x1 > x0 and y1 > y0',
  );
export type BBox = [number, number, number, number];

export const zoneSchema = z.object({
  role: z.enum(ZONE_ROLES),
  bbox: bboxSchema,
  fontStyle: z.string().max(80).optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  crop: z.enum(['headshot', 'bust', 'waist-up', 'full-body']).optional(),
  gaze: z.string().max(40).optional(),
});
export type Zone = z.infer<typeof zoneSchema>;
