import { sql } from 'drizzle-orm';
import {
  bit,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  real,
  snakeCase,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import type { Measurements } from '../../library/measure.js';
import type { PosterAnalysis } from '../../library/poster-analysis.schema.js';

export const EMBEDDING_DIMENSIONS = 1536;

/** The design library: one row per licensed reference poster image. What a model reads from it lives in `design_extractions`. */
export const designs = snakeCase.table(
  'designs',
  {
    id: uuid().primaryKey().defaultRandom(),
    imageKey: text().notNull(),
    mediaType: text().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    dhash: bit({ dimensions: 64 }).notNull(),
    source: text().notNull(),
    license: text().notNull(),
    rightsHolder: text().notNull(),
    /** Where the file came from, e.g. `gdrive:<fileId>`; unique, so re-imports skip it. */
    externalId: text().unique(),
    selectedCount: integer().notNull().default(0),
    /** Measured from the pixels (faces, tone grid, palette), once per image; null until the first extraction. */
    measurements: jsonb().$type<Measurements>(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('designs_dhash_idx').using('hnsw', t.dhash.op('bit_hamming_ops')),
  ],
);

export const extractionStatus = pgEnum('extraction_status', [
  'pending',
  'ready',
  'failed',
]);

/**
 * One extraction of one design by one prompt version. Rows of every version are kept, so a new prompt can be
 * compared with the old one on the same images; retrieval reads only the active version.
 */
export const designExtractions = snakeCase.table(
  'design_extractions',
  {
    id: uuid().primaryKey().defaultRandom(),
    designId: uuid()
      .notNull()
      .references(() => designs.id, { onDelete: 'cascade' }),
    version: text().notNull(),
    status: extractionStatus().notNull().default('pending'),
    statusReason: text(),
    /** The model that produced this row. */
    model: text(),
    /** The full poster analysis, in the schema of `library/poster-analysis.schema.ts`. */
    analysis: jsonb().$type<PosterAnalysis>(),
    /** `tags.overall_style`, embedded with the image. */
    description: text(),
    confidence: real(),
    /** The model asked for review; such rows stay out of retrieval. */
    needsReview: boolean(),
    posterType: text(),
    language: text(),
    aspect: text(),
    leaderCount: integer(),
    embedding: vector({ dimensions: EMBEDDING_DIMENSIONS }),
    durationMs: integer(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (t) => [
    unique('design_extractions_design_version_uq').on(t.designId, t.version),
    index('design_extractions_embedding_idx').using(
      'hnsw',
      t.embedding.op('vector_cosine_ops'),
    ),
    index('design_extractions_filter_idx').on(
      t.version,
      t.status,
      t.posterType,
      t.language,
      t.aspect,
    ),
  ],
);

export type Design = typeof designs.$inferSelect;
export type DesignExtraction = typeof designExtractions.$inferSelect;
