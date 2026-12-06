import { sql } from 'drizzle-orm';
import {
  jsonb,
  pgEnum,
  snakeCase,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type { EvaluationResult } from '../../evaluations/evaluation-metrics.js';
import type { CreateEvaluation } from '../../evaluations/evaluations.schemas.js';

export const evaluationStatus = pgEnum('evaluation_status', [
  'queued',
  'running',
  'completed',
  'failed',
]);

export const evaluations = snakeCase.table('evaluations', {
  id: uuid().primaryKey().defaultRandom(),
  input: jsonb().$type<CreateEvaluation>().notNull(),
  status: evaluationStatus().notNull().default('queued'),
  result: jsonb().$type<EvaluationResult>(),
  error: text(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => sql`now()`),
});

export type Evaluation = typeof evaluations.$inferSelect;
