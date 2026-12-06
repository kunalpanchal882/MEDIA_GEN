import type { Measurements } from '../measure.js';
import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  avg,
  cosineDistance,
  count,
  desc,
  eq,
  hammingDistance,
  inArray,
  lte,
  sql,
  type SQL,
} from 'drizzle-orm';
import { isUniqueViolation, type Database } from '../../database/database.js';
import {
  designExtractions,
  designs,
  type Design,
  type DesignExtraction,
} from '../../database/schema/designs.js';
import {
  leaderCount,
  primaryLanguage,
  type PosterAnalysis,
} from '../poster-analysis.schema.js';

export type NewDesign = Pick<
  Design,
  | 'id'
  | 'imageKey'
  | 'mediaType'
  | 'width'
  | 'height'
  | 'dhash'
  | 'source'
  | 'license'
  | 'rightsHolder'
> &
  Partial<Pick<Design, 'externalId'>>;

export interface DesignFilters {
  posterType?: string;
  language?: string;
  aspect?: string;
  leaderCount?: number;
}

export type DesignCandidate = Pick<
  Design,
  'id' | 'imageKey' | 'mediaType' | 'selectedCount'
> &
  Pick<DesignExtraction, 'description'> & {
    analysis: NonNullable<DesignExtraction['analysis']>;
    embedding: number[];
    distance: number;
  };

export interface ExtractionResult {
  analysis: PosterAnalysis;
  model: string;
  durationMs: number;
}

export interface VersionSummary {
  version: string;
  total: number;
  pending: number;
  ready: number;
  failed: number;
  needsReview: number;
  averageConfidence: number | null;
}

@Injectable()
export class DesignRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Adds the design and its pending extraction for `version` together. */
  create(design: NewDesign, version: string): Promise<Design> {
    return this.db
      .transaction(async (tx) => {
        const [row] = await tx.insert(designs).values(design).returning();
        await tx
          .insert(designExtractions)
          .values({ designId: row.id, version });
        return row;
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) {
          throw new ConflictException(`Already imported: ${design.externalId}`);
        }
        throw error;
      });
  }

  /** Which of these source ids are already in the library, so an import skips them before downloading. */
  async findExternalIds(externalIds: string[]): Promise<Set<string>> {
    if (!externalIds.length) return new Set();
    const rows = await this.db
      .select({ externalId: designs.externalId })
      .from(designs)
      .where(inArray(designs.externalId, externalIds));
    return new Set(rows.map((row) => row.externalId!));
  }

  async findById(id: string): Promise<Design | undefined> {
    const [row] = await this.db
      .select()
      .from(designs)
      .where(eq(designs.id, id));
    return row;
  }

  /** Every extraction of a design, oldest version first, for side-by-side comparison. */
  findExtractions(designId: string): Promise<DesignExtraction[]> {
    return this.db
      .select()
      .from(designExtractions)
      .where(eq(designExtractions.designId, designId))
      .orderBy(asc(designExtractions.createdAt));
  }

  /** The closest existing poster within `maxBits` of `dhash`, through the Hamming-distance index. */
  async findNearDuplicate(
    dhash: string,
    maxBits: number,
  ): Promise<Pick<Design, 'id'> | undefined> {
    const distance = hammingDistance(designs.dhash, dhash);
    const [row] = await this.db
      .select({ id: designs.id })
      .from(designs)
      .where(lte(distance, maxBits))
      .orderBy(asc(distance))
      .limit(1);
    return row;
  }

  /**
   * Adds a pending extraction for `version` to the given designs (all of them when `designIds` is omitted),
   * and puts failed ones back to pending. Returns the design ids to extract; finished rows are left alone.
   */
  async queueVersion(version: string, designIds?: string[]): Promise<string[]> {
    const source = this.db
      .select({
        designId: designs.id,
        version: sql<string>`${version}`.as('version'),
      })
      .from(designs)
      .where(designIds ? inArray(designs.id, designIds) : undefined);
    const rows = await this.db
      .insert(designExtractions)
      .select(source)
      .onConflictDoUpdate({
        target: [designExtractions.designId, designExtractions.version],
        set: { status: 'pending', statusReason: null },
        setWhere: eq(designExtractions.status, 'failed'),
      })
      .returning({ designId: designExtractions.designId });
    return rows.map((row) => row.designId);
  }

  async findExtraction(
    designId: string,
    version: string,
  ): Promise<DesignExtraction | undefined> {
    const [row] = await this.db
      .select()
      .from(designExtractions)
      .where(byKey(designId, version));
    return row;
  }

  /** Stores a finished analysis with the fields retrieval filters on, and its embedding. */
  async markReady(
    designId: string,
    version: string,
    { analysis, model, durationMs }: ExtractionResult,
    embedding: number[],
  ): Promise<void> {
    await this.db
      .update(designExtractions)
      .set({
        status: 'ready',
        statusReason: null,
        model,
        durationMs,
        analysis,
        description: analysis.tags.overall_style,
        confidence: analysis.quality.overall_confidence,
        needsReview: analysis.quality.needs_human_review,
        posterType: analysis.tags.poster_type,
        language: primaryLanguage(analysis),
        aspect: analysis.canvas.aspect_ratio,
        leaderCount: leaderCount(analysis),
        embedding,
      })
      .where(byKey(designId, version));
  }

  async saveMeasurements(
    designId: string,
    measurements: Measurements,
  ): Promise<void> {
    await this.db
      .update(designs)
      .set({ measurements })
      .where(eq(designs.id, designId));
  }

  async markFailed(
    designId: string,
    version: string,
    reason: string,
  ): Promise<void> {
    await this.db
      .update(designExtractions)
      .set({ status: 'failed', statusReason: reason })
      .where(byKey(designId, version));
  }

  /** Newest designs first, each with its `version` extraction (null fields while none exists). */
  list(version: string, limit: number) {
    const e = designExtractions;
    return this.db
      .select({
        id: designs.id,
        source: designs.source,
        createdAt: designs.createdAt,
        status: e.status,
        posterType: e.posterType,
        confidence: e.confidence,
        needsReview: e.needsReview,
      })
      .from(designs)
      .leftJoin(e, and(eq(e.designId, designs.id), eq(e.version, version)))
      .orderBy(desc(designs.createdAt))
      .limit(limit);
  }

  /** Designs retrieval can use for `version`: analysed, and not flagged for review. */
  async countRetrievable(version: string): Promise<number> {
    const e = designExtractions;
    return this.db.$count(
      e,
      and(
        eq(e.version, version),
        eq(e.status, 'ready'),
        eq(e.needsReview, false),
      ),
    );
  }

  /** Per version: how many designs it covers, how they came out, and the model's mean confidence. */
  async summarizeVersions(): Promise<VersionSummary[]> {
    const counted = (status: DesignExtraction['status']) =>
      count(sql`case when ${designExtractions.status} = ${status} then 1 end`);
    return this.db
      .select({
        version: designExtractions.version,
        total: count(),
        pending: counted('pending'),
        ready: counted('ready'),
        failed: counted('failed'),
        needsReview: count(
          sql`case when ${designExtractions.needsReview} then 1 end`,
        ),
        averageConfidence: avg(designExtractions.confidence).mapWith(
          (value: string | null) => (value === null ? null : Number(value)),
        ),
      })
      .from(designExtractions)
      .groupBy(designExtractions.version)
      .orderBy(asc(designExtractions.version));
  }

  /** Hybrid retrieval, step one: metadata filters on `version`'s reviewed-clean extractions, then nearest neighbours by cosine distance. */
  async findCandidates(
    version: string,
    filters: DesignFilters,
    embedding: number[],
    limit: number,
  ): Promise<DesignCandidate[]> {
    const e = designExtractions;
    const distance = cosineDistance(e.embedding, embedding);
    const conditions: (SQL | undefined)[] = [
      eq(e.version, version),
      eq(e.status, 'ready'),
      eq(e.needsReview, false),
      filters.posterType ? eq(e.posterType, filters.posterType) : undefined,
      filters.language ? eq(e.language, filters.language) : undefined,
      filters.aspect ? eq(e.aspect, filters.aspect) : undefined,
      filters.leaderCount !== undefined
        ? eq(e.leaderCount, filters.leaderCount)
        : undefined,
    ];
    const rows = await this.db
      .select({
        id: designs.id,
        imageKey: designs.imageKey,
        mediaType: designs.mediaType,
        selectedCount: designs.selectedCount,
        description: e.description,
        analysis: e.analysis,
        embedding: e.embedding,
        distance: distance.mapWith(Number),
      })
      .from(e)
      .innerJoin(designs, eq(designs.id, e.designId))
      .where(and(...conditions))
      .orderBy(asc(distance))
      .limit(limit);
    return rows.filter(
      (row): row is DesignCandidate =>
        row.analysis !== null && row.embedding !== null,
    );
  }
}

const byKey = (designId: string, version: string) =>
  and(
    eq(designExtractions.designId, designId),
    eq(designExtractions.version, version),
  );
