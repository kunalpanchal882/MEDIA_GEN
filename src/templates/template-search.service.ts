import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EmbeddingsService } from '../ai/embeddings.service.js';
import { toVector } from '../catalog/template-embedding.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MediaBucketService } from '../supabase/media-bucket.service.js';
import {
  rankTemplates,
  type RankedTemplate,
  type TemplateCandidate,
} from './template-ranking.js';
import {
  interpretQuery,
  queryText,
  type GivenQuery,
  type TemplateQuery,
} from './template-query.js';

export interface TemplateSearchInput extends GivenQuery {
  prompt: string;
  /** Only templates of this shape (1:1, 4:5, 3:4, 9:16, 16:9). */
  aspectRatio?: string;
  addLeaders?: boolean;
  /** A person photo will be given (true) or not (false): templates with, or without, a main person rank higher. */
  person?: boolean;
  strict?: boolean;
  limit?: number;
  excludeIds?: string[];
}

export interface TemplateSearchResult {
  query: Omit<TemplateQuery, 'terms'> & { terms: string[]; semantic: boolean };
  total: number;
  results: (RankedTemplate & { imageUrl: string | null })[];
}

/** Closest templates by embedding that are looked at; more are added when they match the wanted party or category. */
const VECTOR_CANDIDATES = 400;
const AFFINITY_CANDIDATES = 400;

interface CandidateRow {
  id: string;
  source_name: string;
  media_path: string | null;
  category: string | null;
  poster_type: string | null;
  occasion: string | null;
  languages: string[];
  party: string | null;
  state: string | null;
  keywords: string[];
  summary: string | null;
  aspect_ratio: string | null;
  people_count: number | null;
  main_people: number | null;
  leader_spot_count: number | null;
  has_party_logo: boolean | null;
  times_used: number;
  semantic: number | null;
  embedding: string | null;
}

const COLUMNS = Prisma.sql`id::text, source_name, media_path, category, poster_type, occasion, languages, party,
  state, keywords, summary, aspect_ratio, people_count, leader_spot_count, has_party_logo, times_used,
  jsonb_array_length(jsonb_path_query_array(analysis, '$.people[*] ? (@.role == "main_subject")'))::int AS main_people,
  embedding::text AS embedding`;

/**
 * Advanced template search over the catalog: the request is read into party, state, category and language (given
 * or from the prompt), embedded in the same multimodal space as the posters, and candidates (nearest by embedding,
 * plus every poster of the wanted party or category) are ranked by tiers then a weighted score (see
 * template-ranking.ts). Each result says why it ranked where it did.
 */
@Injectable()
export class TemplateSearchService {
  private readonly logger = new Logger(TemplateSearchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaBucketService,
    private readonly embeddings: EmbeddingsService,
  ) {}

  /** The request read into party, state, category and language (given ones first, else named in the prompt). */
  async interpret(
    prompt: string,
    given: GivenQuery = {},
  ): Promise<TemplateQuery> {
    this.prisma.assertConfigured();
    const known = await this.prisma.posterExtraction.findMany({
      where: { category: { not: null } },
      distinct: ['category'],
      select: { category: true },
    });
    return interpretQuery(
      prompt,
      given,
      known.flatMap((k) => (k.category ? [k.category] : [])),
    );
  }

  async search(input: TemplateSearchInput): Promise<TemplateSearchResult> {
    const query = await this.interpret(input.prompt, input);

    // Without an embedding (service down, or none stored yet) the search still runs on keywords and tiers.
    const vector = await this.embeddings
      .embedText(queryText(query), 'template-search')
      .catch((error: unknown) => {
        this.logger.warn('Query embedding failed: keyword search only', {
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      });

    const candidates = await this.candidates(query, vector, input);
    const ranked = rankTemplates(query, candidates, {
      addLeaders: input.addLeaders,
      person: input.person,
      strict: input.strict,
    });
    const limit = Math.min(Math.max(input.limit ?? 10, 1), 50);
    const top = ranked.slice(0, limit);
    const links = await this.media
      .signedUrls(top.flatMap((t) => (t.mediaPath ? [t.mediaPath] : [])))
      .catch(() => new Map<string, string | null>());
    return {
      query: {
        ...query,
        semantic:
          Boolean(vector) && candidates.some((c) => c.semantic !== null),
      },
      total: ranked.length,
      results: top.map((t) => ({
        ...t,
        imageUrl: links.get(t.mediaPath ?? '') ?? null,
      })),
    };
  }

  /** One template with its image link and full extraction. */
  async get(id: string) {
    this.prisma.assertConfigured();
    const row = await this.prisma.posterExtraction.findUnique({
      where: { id },
      omit: { contentHash: true },
    });
    if (!row || row.status !== 'done')
      throw new NotFoundException('Template not found');
    const links = await this.media
      .signedUrls(row.mediaPath ? [row.mediaPath] : [])
      .catch(() => new Map());
    return {
      ...row,
      costUsd: row.costUsd?.toNumber() ?? null,
      imageUrl: links.get(row.mediaPath ?? '') ?? null,
    };
  }

  private async candidates(
    query: TemplateQuery,
    vector: number[] | null,
    input: TemplateSearchInput,
  ): Promise<TemplateCandidate[]> {
    const filters = [
      Prisma.sql`status = 'done'`,
      Prisma.sql`media_path IS NOT NULL`,
      input.aspectRatio
        ? Prisma.sql`aspect_ratio = ${input.aspectRatio}`
        : null,
      input.excludeIds?.length
        ? Prisma.sql`id::text NOT IN (${Prisma.join(input.excludeIds)})`
        : null,
    ].filter((f): f is Prisma.Sql => f !== null);
    const where = Prisma.join(filters, ' AND ');
    const semantic = vector
      ? Prisma.sql`CASE WHEN embedding IS NULL THEN NULL
          ELSE 1 - (embedding <=> ${toVector(vector)}::extensions.vector) END`
      : Prisma.sql`NULL::float8`;

    const rows: CandidateRow[] = [];
    if (vector)
      rows.push(
        ...(await this.prisma.$queryRaw<CandidateRow[]>`
          SELECT ${COLUMNS}, ${semantic} AS semantic
          FROM catalog.poster_extractions
          WHERE ${where} AND embedding IS NOT NULL
          ORDER BY embedding <=> ${toVector(vector)}::extensions.vector
          LIMIT ${VECTOR_CANDIDATES}`),
      );
    // Posters of the wanted party or category are always considered, embedded or not; with no query vector, all
    // posters are (up to the cap).
    const affinity = [
      query.party ? Prisma.sql`lower(party) = lower(${query.party})` : null,
      query.category
        ? Prisma.sql`lower(category) = lower(${query.category})`
        : null,
    ].filter((f): f is Prisma.Sql => f !== null);
    if (affinity.length || !vector)
      rows.push(
        ...(await this.prisma.$queryRaw<CandidateRow[]>`
          SELECT ${COLUMNS}, ${semantic} AS semantic
          FROM catalog.poster_extractions
          WHERE ${where} ${affinity.length ? Prisma.sql`AND (${Prisma.join(affinity, ' OR ')})` : Prisma.empty}
          ORDER BY created_at DESC
          LIMIT ${AFFINITY_CANDIDATES}`),
      );

    const byId = new Map<string, TemplateCandidate>();
    for (const row of rows)
      if (!byId.has(row.id))
        byId.set(row.id, {
          id: row.id,
          sourceName: row.source_name,
          mediaPath: row.media_path,
          category: row.category,
          posterType: row.poster_type,
          occasion: row.occasion,
          languages: row.languages ?? [],
          party: row.party,
          state: row.state,
          keywords: row.keywords ?? [],
          summary: row.summary,
          aspectRatio: row.aspect_ratio,
          // The people to replace are the main subject's appearances (not deities or leaders); older rows count all.
          peopleCount: row.main_people ?? row.people_count,
          leaderSpotCount: row.leader_spot_count,
          hasPartyLogo: row.has_party_logo,
          timesUsed: row.times_used,
          semantic: row.semantic === null ? null : Number(row.semantic),
          embedding: row.embedding
            ? (JSON.parse(row.embedding) as number[])
            : null,
        });
    return [...byId.values()];
  }
}
