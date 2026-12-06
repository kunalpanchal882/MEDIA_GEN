import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  snakeCase,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import type { LayeredRecord } from '../../posters/layered/layered-poster.service.js';
import type { QaReport } from '../../posters/pipeline/qa.service.js';
import type { CreatePoster } from '../../posters/posters.schemas.js';
import { evaluations } from './evaluations.js';

export const requestStatus = pgEnum('poster_request_status', [
  'queued',
  'processing',
  'completed',
  'failed',
]);
export const variantStatus = pgEnum('poster_variant_status', [
  'accepted',
  'rejected',
]);

export const posterRequests = snakeCase.table(
  'poster_requests',
  {
    id: uuid().primaryKey().defaultRandom(),
    input: jsonb().$type<CreatePoster>().notNull(),
    /** Parsed intent, kept on requests from the retired one-shot generator; new requests leave it empty. */
    intent: jsonb().$type<Record<string, unknown>>(),
    status: requestStatus().notNull().default('queued'),
    error: text(),
    evaluationId: uuid().references(() => evaluations.id, {
      onDelete: 'cascade',
    }),
    withdrawnAt: timestamp({ withTimezone: true }),
    withdrawReason: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (t) => [index('poster_requests_evaluation_idx').on(t.evaluationId)],
);

/** One generated variant, and the generation record compliance requires: prompt, references, model, time. */
export const posterVariants = snakeCase.table(
  'poster_variants',
  {
    id: uuid().primaryKey().defaultRandom(),
    requestId: uuid()
      .notNull()
      .references(() => posterRequests.id, { onDelete: 'cascade' }),
    index: integer().notNull(),
    status: variantStatus().notNull(),
    model: text().notNull(),
    prompt: text().notNull(),
    /** What the layered render was built from (template, reference, face checks). */
    artDirection: jsonb().$type<LayeredRecord>().notNull(),
    referenceDesignIds: uuid().array().notNull(),
    assetIds: uuid().array().notNull(),
    imageKey: text(),
    attempts: integer().notNull(),
    fixes: text().array().notNull(),
    qa: jsonb().$type<QaReport>().notNull(),
    costUsd: numeric({ precision: 10, scale: 4, mode: 'number' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('poster_variants_request_index_uq').on(t.requestId, t.index)],
);

export const posterFeedback = snakeCase.table('poster_feedback', {
  id: uuid().primaryKey().defaultRandom(),
  requestId: uuid()
    .notNull()
    .references(() => posterRequests.id, { onDelete: 'cascade' }),
  variantId: uuid()
    .notNull()
    .references(() => posterVariants.id, { onDelete: 'cascade' }),
  edited: boolean().notNull(),
  comment: text(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export type PosterRequest = typeof posterRequests.$inferSelect;
export type PosterVariant = typeof posterVariants.$inferSelect;
export type NewPosterVariant = typeof posterVariants.$inferInsert;
