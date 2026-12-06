import { z } from 'zod';
import { IMAGE_ROUTES } from '../ai/image-models.service.js';
import { ASPECT_RATIOS } from '../library/layout.schema.js';

export type AspectRatio = (typeof ASPECT_RATIOS)[number];

const line = (max: number) => z.string().trim().min(1).max(max);

/**
 * A layered poster: the reference design's recipe picks the layout and the background's look, the image model
 * paints only the background (and new poses of the person, face-checked), and real photos, the logo and every
 * letter are composited on top.
 */
export const createPosterSchema = z.object({
  /** A library design with a ready v3 (or v2) analysis; its recipe picks the template and the background's look. */
  referenceDesignId: z.uuid(),
  /** The main person or sender: a leader asset with their authorised photo. */
  personAssetId: z.uuid(),
  logoAssetId: z.uuid(),
  /** Senior leaders for the top row: leader assets whose own photos are placed untouched, never generated. */
  leaderRowAssetIds: z.array(z.uuid()).max(6).default([]),
  /**
   * A senior leader's own photo (on a plain light backdrop) placed large and untouched as the poster's hero; picks
   * the leader_tribute layout.
   */
  heroPhotoAssetId: z.uuid().optional(),
  /**
   * What the background's painted hero is, e.g. "Lord Hanuman seated in blessing pose". Never a real person; leave
   * it out where a person is the hero.
   */
  hero: line(300).optional(),
  /** Party colours for the background, replacing the reference's accents (e.g. BJP saffron and green). */
  colours: z
    .array(z.string().regex(/^#[0-9A-Fa-f]{6}$/))
    .max(6)
    .optional(),
  /** Printed exactly as written. */
  texts: z.object({
    title: line(60),
    designation: line(80).optional(),
    greeting: line(120),
    quote: line(200).optional(),
    senderName: line(60),
    senderRole: line(80).optional(),
  }),
  variants: z.number().int().min(1).max(4).default(1),
  /** The image model that paints backgrounds and poses; the evaluation harness compares them. */
  model: z.enum(IMAGE_ROUTES).default('gpt-image'),
});
export type CreatePoster = z.infer<typeof createPosterSchema>;

export const posterIdSchema = z.uuid();
export const variantIndexSchema = z.coerce.number().int().min(0).max(3);

export const feedbackSchema = z.object({
  variantIndex: z.number().int().min(0).max(3),
  edited: z.boolean(),
  comment: z.string().trim().max(2000).optional(),
});
export type Feedback = z.infer<typeof feedbackSchema>;

export const takedownSchema = z.object({
  reason: z.string().trim().min(3).max(2000),
});
export type Takedown = z.infer<typeof takedownSchema>;
