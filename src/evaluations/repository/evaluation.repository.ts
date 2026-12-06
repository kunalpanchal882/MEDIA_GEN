import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { asc, eq, inArray } from 'drizzle-orm';
import type { Database } from '../../database/database.js';
import {
  evaluations,
  type Evaluation,
} from '../../database/schema/evaluations.js';
import {
  posterRequests,
  posterVariants,
  type PosterRequest,
  type PosterVariant,
} from '../../database/schema/posters.js';
import type { EvaluationResult } from '../evaluation-metrics.js';
import type { CreateEvaluation } from '../evaluations.schemas.js';

@Injectable()
export class EvaluationRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async create(input: CreateEvaluation): Promise<Evaluation> {
    const [row] = await this.db
      .insert(evaluations)
      .values({ input })
      .returning();
    return row;
  }

  async findById(id: string): Promise<Evaluation | undefined> {
    const [row] = await this.db
      .select()
      .from(evaluations)
      .where(eq(evaluations.id, id));
    return row;
  }

  async update(
    id: string,
    changes: {
      status: Evaluation['status'];
      result?: EvaluationResult;
      error?: string;
    },
  ): Promise<void> {
    await this.db
      .update(evaluations)
      .set(changes)
      .where(eq(evaluations.id, id));
  }

  /** The evaluation's poster requests, each with its variants in index order. */
  async findRuns(
    evaluationId: string,
  ): Promise<
    Map<string, { request: PosterRequest; variants: PosterVariant[] }>
  > {
    const requests = await this.db
      .select()
      .from(posterRequests)
      .where(eq(posterRequests.evaluationId, evaluationId));
    const runs = new Map(
      requests.map((request) => [
        request.id,
        { request, variants: [] as PosterVariant[] },
      ]),
    );
    if (!runs.size) return runs;
    const variants = await this.db
      .select()
      .from(posterVariants)
      .where(inArray(posterVariants.requestId, [...runs.keys()]))
      .orderBy(asc(posterVariants.index));
    for (const variant of variants)
      runs.get(variant.requestId)?.variants.push(variant);
    return runs;
  }
}
