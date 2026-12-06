import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageDisk } from '@nestjs/storage';
import { EmbeddingsService } from '../ai/embeddings.service.js';
import type { ImageInput } from '../ai/image-models.service.js';
import type { Env } from '../config/env.schema.js';
import type { PosterAnalysis } from './poster-analysis.schema.js';
import { selectDiverse } from './mmr.js';
import {
  DesignRepository,
  type DesignFilters,
} from './repository/design.repository.js';

export interface RetrievalQuery extends Required<DesignFilters> {
  /** Free-text design intent: mood, event, style. */
  text: string;
}

export interface RetrievedDesign {
  id: string;
  layout: PosterAnalysis;
  description: string | null;
  image: ImageInput;
}

/** How much one past user pick lifts a layout (log-scaled, so popular layouts cannot crowd out relevance). */
const FEEDBACK_WEIGHT = 0.02;

@Injectable()
export class DesignRetrievalService {
  constructor(
    private readonly designs: DesignRepository,
    private readonly embeddings: EmbeddingsService,
    private readonly disk: StorageDisk,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Filters on metadata, ranks by embedding similarity plus user feedback, then keeps a diverse top-k.
   * Reads the active extraction version. Filters are relaxed one at a time when the library has too few matches.
   */
  async retrieve(
    query: RetrievalQuery,
    k = this.config.get('RETRIEVAL_TOP_K', { infer: true }),
  ): Promise<RetrievedDesign[]> {
    const embedding = await this.embeddings.embedText(
      query.text,
      'retrieval-query',
    );
    const limit = this.config.get('RETRIEVAL_CANDIDATES', { infer: true });
    const version = this.config.get('EXTRACTION_VERSION', { infer: true });
    const { posterType, language, aspect, leaderCount } = query;
    const filterSets: DesignFilters[] = [
      { posterType, language, aspect, leaderCount },
      { posterType, language, aspect },
      { language },
      {},
    ];

    let candidates: Awaited<ReturnType<DesignRepository['findCandidates']>> =
      [];
    for (const filters of filterSets) {
      candidates = await this.designs.findCandidates(
        version,
        filters,
        embedding,
        limit,
      );
      if (candidates.length >= k) break;
    }

    const ranked = candidates.map((c) => ({
      ...c,
      relevance: 1 - c.distance + FEEDBACK_WEIGHT * Math.log1p(c.selectedCount),
    }));
    const selected = selectDiverse(
      ranked,
      k,
      this.config.get('RETRIEVAL_MMR_LAMBDA', { infer: true }),
    );
    return Promise.all(
      selected.map(async (design) => ({
        id: design.id,
        layout: design.analysis,
        description: design.description,
        image: {
          data: await this.disk.getBuffer(design.imageKey),
          mediaType: design.mediaType,
        },
      })),
    );
  }
}
