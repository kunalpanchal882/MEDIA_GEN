import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../database/database.js';
import { designs } from '../../database/schema/designs.js';
import {
  posterFeedback,
  posterRequests,
  posterVariants,
  type NewPosterVariant,
  type PosterRequest,
  type PosterVariant,
} from '../../database/schema/posters.js';
import type { CreatePoster, Feedback } from '../posters.schemas.js';

@Injectable()
export class PosterRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async createRequest(
    input: CreatePoster,
    evaluationId?: string,
  ): Promise<PosterRequest> {
    const [row] = await this.db
      .insert(posterRequests)
      .values({ input, evaluationId })
      .returning();
    return row;
  }

  async findRequest(id: string): Promise<PosterRequest | undefined> {
    const [row] = await this.db
      .select()
      .from(posterRequests)
      .where(eq(posterRequests.id, id));
    return row;
  }

  findVariants(requestId: string): Promise<PosterVariant[]> {
    return this.db
      .select()
      .from(posterVariants)
      .where(eq(posterVariants.requestId, requestId))
      .orderBy(asc(posterVariants.index));
  }

  async findVariant(
    requestId: string,
    index: number,
  ): Promise<PosterVariant | undefined> {
    const [row] = await this.db
      .select()
      .from(posterVariants)
      .where(
        and(
          eq(posterVariants.requestId, requestId),
          eq(posterVariants.index, index),
        ),
      );
    return row;
  }

  /**
   * Takes a request for processing, once: a queued one, or one a crashed worker left processing (its partial
   * variants are dropped so the run starts clean). Withdrawn and finished requests are not taken.
   */
  claim(id: string): Promise<PosterRequest | undefined> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(posterRequests)
        .set({ status: 'processing', error: null })
        .where(
          and(
            eq(posterRequests.id, id),
            inArray(posterRequests.status, ['queued', 'processing']),
            isNull(posterRequests.withdrawnAt),
          ),
        )
        .returning();
      if (row)
        await tx.delete(posterVariants).where(eq(posterVariants.requestId, id));
      return row;
    });
  }

  async insertVariant(variant: NewPosterVariant): Promise<PosterVariant> {
    const [row] = await this.db
      .insert(posterVariants)
      .values(variant)
      .returning();
    return row;
  }

  async finish(
    id: string,
    status: 'completed' | 'failed',
    error?: string,
  ): Promise<void> {
    await this.db
      .update(posterRequests)
      .set({ status, error: error ?? null })
      .where(eq(posterRequests.id, id));
  }

  /** Logs the pick and credits the reference layouts behind it, which retrieval uses to rerank. */
  recordFeedback(
    requestId: string,
    variant: PosterVariant,
    feedback: Feedback,
  ): Promise<void> {
    return this.db.transaction(async (tx) => {
      await tx.insert(posterFeedback).values({
        requestId,
        variantId: variant.id,
        edited: feedback.edited,
        comment: feedback.comment,
      });
      if (variant.referenceDesignIds.length) {
        await tx
          .update(designs)
          .set({ selectedCount: sql`${designs.selectedCount} + 1` })
          .where(inArray(designs.id, variant.referenceDesignIds));
      }
    });
  }

  /** Marks a request withdrawn (first notice wins) and returns the image keys to delete; records are kept. */
  withdraw(id: string, reason: string): Promise<string[] | undefined> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(posterRequests)
        .set({ withdrawnAt: new Date(), withdrawReason: reason })
        .where(
          and(eq(posterRequests.id, id), isNull(posterRequests.withdrawnAt)),
        )
        .returning({ id: posterRequests.id });
      if (!row) return undefined;
      const variants = await tx
        .select({ imageKey: posterVariants.imageKey })
        .from(posterVariants)
        .where(eq(posterVariants.requestId, id));
      return variants.flatMap((variant) =>
        variant.imageKey ? [variant.imageKey] : [],
      );
    });
  }
}
