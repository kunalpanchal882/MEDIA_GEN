import { cosineSimilarity } from 'ai';
import { sameParty, sameState } from '../playground/affiliation.js';
import type { TemplateQuery } from './template-query.js';

/** How a template's party, state, category or language compares with the one wanted. */
export type Fit = 'any' | 'match' | 'unknown' | 'other';

/** A catalog poster as search sees it. */
export interface TemplateCandidate {
  id: string;
  sourceName: string;
  mediaPath: string | null;
  category: string | null;
  posterType: string | null;
  occasion: string | null;
  languages: string[];
  party: string | null;
  state: string | null;
  keywords: string[];
  summary: string | null;
  aspectRatio: string | null;
  peopleCount: number | null;
  leaderSpotCount: number | null;
  hasPartyLogo: boolean | null;
  timesUsed: number;
  /** Cosine similarity of the query and the template embeddings (0..1); null when either has none. */
  semantic: number | null;
  embedding: number[] | null;
}

export interface RankOptions {
  /** The person wants leaders: templates with leader places fit better. */
  addLeaders?: boolean;
  /**
   * A person photo is given (true) or not (false): templates with a main person, or without one, fit better.
   * Undefined weighs neither.
   */
  person?: boolean;
  /** Drop templates of another category or party instead of ranking them last. */
  strict?: boolean;
  /** Two templates this similar (cosine) count as the same design: only the better one is kept. */
  duplicateAbove?: number;
}

export interface RankedTemplate extends Omit<TemplateCandidate, 'embedding'> {
  score: number;
  fit: { category: Fit; party: Fit; state: Fit; language: Fit };
  breakdown: {
    semantic: number | null;
    keyword: number;
    language: number;
    leaders: number;
    people: number;
    popularity: number;
  };
  /** The prompt's words found in the template, with where. */
  matched: string[];
}

/** Score weights (they add up to 1). Without embeddings, keywords take the semantic share. */
export const WEIGHTS = {
  semantic: 0.55,
  keyword: 0.25,
  language: 0.05,
  leaders: 0.05,
  people: 0.05,
  popularity: 0.05,
};

/**
 * Tiers decide first, in this order, then the score: a template of the wanted category beats any other, then of the
 * wanted party (party is the priority), then of the wanted state (it can be given up). Unknown sits between a match
 * and a mismatch.
 */
const TIER: Record<Fit, number> = { any: 0, match: 0, unknown: 1, other: 2 };

const fitOf = (wanted: string | null, same: boolean | null): Fit =>
  !wanted ? 'any' : same === null ? 'unknown' : same ? 'match' : 'other';

/** A Generic design fits any category as well as one of unknown category: after the wanted category, before others. */
export const GENERIC_CATEGORY = 'Generic';

function categoryFit(wanted: string | null, category: string | null): Fit {
  if (
    wanted &&
    category?.toLowerCase() === GENERIC_CATEGORY.toLowerCase() &&
    wanted.toLowerCase() !== GENERIC_CATEGORY.toLowerCase()
  )
    return 'unknown';
  return fitOf(
    wanted,
    category ? wanted?.toLowerCase() === category.toLowerCase() : null,
  );
}

function languageFit(wanted: string | null, languages: string[]): Fit {
  return fitOf(
    wanted,
    languages.length
      ? languages.map((l) => l.toLowerCase()).includes(wanted ?? '')
      : null,
  );
}

const FIT_SCORE: Record<Fit, number> = {
  any: 0.5,
  match: 1,
  unknown: 0.5,
  other: 0,
};

/**
 * Share of the prompt's words found in the template, each by where it is found: in the occasion or category
 * (1), the keywords (0.75), or the summary (0.4).
 */
export function keywordScore(
  terms: string[],
  t: TemplateCandidate,
): { score: number; matched: string[] } {
  if (!terms.length) return { score: 0, matched: [] };
  const occasion =
    `${t.occasion ?? ''} ${t.category ?? ''} ${t.posterType?.replaceAll('_', ' ') ?? ''}`.toLowerCase();
  const keywords = t.keywords.map((k) => k.toLowerCase());
  const summary = (t.summary ?? '').toLowerCase();
  let total = 0;
  const matched: string[] = [];
  for (const term of terms) {
    const weight = occasion.includes(term)
      ? 1
      : keywords.some(
            (k) =>
              k === term ||
              k.includes(term) ||
              (k.length >= 4 && term.includes(k)),
          )
        ? 0.75
        : summary.includes(term)
          ? 0.4
          : 0;
    if (weight) {
      total += weight;
      matched.push(
        `${term} (${weight === 1 ? 'occasion' : weight === 0.75 ? 'keywords' : 'summary'})`,
      );
    }
  }
  return { score: total / terms.length, matched };
}

/** Leader places against the request: wanted and present fits best; places when none are wanted are emptied. */
function leaderScore(addLeaders: boolean, spots: number | null): number {
  const has = (spots ?? 0) > 0;
  if (addLeaders) return has ? 1 : 0.3;
  return has ? 0.6 : 1;
}

/**
 * A main person in the template against whether a photo is given: with a photo, a template with a person to replace
 * fits; without one, a template with no person fits best (a person's space has to be filled otherwise).
 */
function peopleScore(
  person: boolean | undefined,
  count: number | null,
): number {
  if (person === undefined || count === null) return 0.5;
  if (person) return count > 0 ? 1 : 0.2;
  return count > 0 ? 0.4 : 1;
}

/** Small lift for templates often used (log-scaled, flat after about 50 uses). */
const popularity = (timesUsed: number) =>
  Math.min(1, Math.log1p(timesUsed) / Math.log1p(50));

/** Ranks candidates for a query: tiers (category, party, state), then score; near-identical designs dropped. */
export function rankTemplates(
  query: TemplateQuery,
  candidates: TemplateCandidate[],
  options: RankOptions = {},
): RankedTemplate[] {
  const anySemantic = candidates.some((c) => c.semantic !== null);
  const ranked = candidates.map((t) => {
    const fit = {
      category: categoryFit(query.category, t.category),
      party: fitOf(query.party, sameParty(query.party, t.party)),
      state: fitOf(query.state, sameState(query.state, t.state)),
      language: languageFit(query.language, t.languages),
    };
    const keyword = keywordScore(query.terms, t);
    const breakdown = {
      semantic: t.semantic === null ? null : Math.max(0, t.semantic),
      keyword: keyword.score,
      language: FIT_SCORE[fit.language],
      leaders: leaderScore(Boolean(options.addLeaders), t.leaderSpotCount),
      people: peopleScore(options.person, t.peopleCount),
      popularity: popularity(t.timesUsed),
    };
    const semanticWeight = anySemantic ? WEIGHTS.semantic : 0;
    const keywordWeight = anySemantic
      ? WEIGHTS.keyword
      : WEIGHTS.keyword + WEIGHTS.semantic;
    const score =
      semanticWeight * (breakdown.semantic ?? 0) +
      keywordWeight * breakdown.keyword +
      WEIGHTS.language * breakdown.language +
      WEIGHTS.leaders * breakdown.leaders +
      WEIGHTS.people * breakdown.people +
      WEIGHTS.popularity * breakdown.popularity;
    const { embedding: _embedding, ...rest } = t;
    return {
      ranked: {
        ...rest,
        score: Math.round(score * 1000) / 1000,
        fit,
        breakdown,
        matched: keyword.matched,
      },
      embedding: t.embedding,
    };
  });

  const kept = options.strict
    ? ranked.filter(
        ({ ranked: r }) =>
          r.fit.category !== 'other' && r.fit.party !== 'other',
      )
    : ranked;
  kept.sort(
    (a, b) =>
      TIER[a.ranked.fit.category] - TIER[b.ranked.fit.category] ||
      TIER[a.ranked.fit.party] - TIER[b.ranked.fit.party] ||
      TIER[a.ranked.fit.state] - TIER[b.ranked.fit.state] ||
      b.ranked.score - a.ranked.score,
  );

  // The same design uploaded twice (re-saved, resized) has near-identical embeddings: keep the first only.
  const limit = options.duplicateAbove ?? 0.97;
  const picked: typeof kept = [];
  for (const item of kept) {
    const duplicate =
      item.embedding &&
      picked.some(
        (p) =>
          p.embedding &&
          cosineSimilarity(item.embedding!, p.embedding) >= limit,
      );
    if (!duplicate) picked.push(item);
  }
  return picked.map(({ ranked: r }) => r);
}
