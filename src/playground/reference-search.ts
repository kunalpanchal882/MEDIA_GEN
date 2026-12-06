import { sameParty, sameState } from './affiliation.js';
import type { ReferenceAnalysis } from './reference.schema.js';

/** How a reference's party or state compares with the one wanted: none wanted, the same, unknown, or another. */
export type Fit = 'any' | 'match' | 'unknown' | 'other';

export interface SearchHit {
  id: string;
  score: number;
  /** The prompt's words that matched, with where they matched. */
  matched: string[];
  party: Fit;
  state: Fit;
}

/** The party and state the poster is for: from the user's settings, or found in the prompt. */
export interface Wanted {
  party?: string | null;
  state?: string | null;
}

const fitOf = (wanted: string | null | undefined, same: boolean | null): Fit =>
  !wanted ? 'any' : same === null ? 'unknown' : same ? 'match' : 'other';
/** Party matters most: its own party first, unknown next, another party last. State is a softer preference. */
const PARTY_RANK: Record<Fit, number> = {
  any: 0,
  match: 0,
  unknown: 1,
  other: 2,
};
const STATE_RANK: Record<Fit, number> = {
  any: 0,
  match: 0,
  unknown: 1,
  other: 1,
};

/** Words that say nothing about which poster fits. */
const STOP_WORDS = new Set(
  'a an and the for of to in on with by from my our his her their this that make create design poster posters banner please want need image photo pic using use is are be as at it me i we you'.split(
    ' ',
  ),
);

/** Lowercase words in any script (Latin, Devanagari…), with their combining marks kept. */
export const wordsOf = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter(
    (word) => word.length > 1 && !STOP_WORDS.has(word),
  );

/** Each field the search reads, and how much a match there counts. */
const FIELDS: [
  weight: number,
  label: string,
  read: (a: ReferenceAnalysis) => string,
][] = [
  [3, 'type', (a) => `${a.poster_type.replace(/_/g, ' ')} ${a.occasion}`],
  [2, 'keyword', (a) => a.keywords.join(' ')],
  [1, 'language', (a) => a.languages.join(' ')],
  [
    1,
    'description',
    (a) => `${a.summary} ${a.style} ${a.mood} ${a.background}`,
  ],
  [1, 'text', (a) => a.text_blocks.map((block) => block.content).join(' ')],
];

/**
 * Ranked first by party (the wanted party's posters, then ones with no party known, then other parties' posters),
 * then by state (a match before the rest; state gives way to party), then by the keyword score.
 *
 * Plain keyword search: every word of the prompt scores in each field it appears in, weighted by the field (the
 * occasion counts most), plus half for a word that only starts or is started by a field word ("birth" ~ "birthday").
 * Best first; ties keep the given order. A placeholder for an embedding search.
 */
export function searchReferences(
  prompt: string,
  references: { id: string; analysis: ReferenceAnalysis }[],
  wanted: Wanted = {},
): SearchHit[] {
  const query = [...new Set(wordsOf(prompt))];
  return references
    .map(({ id, analysis }) => {
      let score = 0;
      const matched: string[] = [];
      for (const [weight, label, read] of FIELDS) {
        const fieldWords = new Set(wordsOf(read(analysis)));
        for (const word of query) {
          if (fieldWords.has(word)) {
            score += weight;
            matched.push(`${word} (${label})`);
          } else if (
            word.length > 3 &&
            [...fieldWords].some(
              (other) =>
                other.length > 3 &&
                (other.startsWith(word) || word.startsWith(other)),
            )
          ) {
            score += weight / 2;
            matched.push(`${word}~ (${label})`);
          }
        }
      }
      return {
        id,
        score,
        matched,
        party: fitOf(wanted.party, sameParty(wanted.party, analysis.party)),
        state: fitOf(wanted.state, sameState(wanted.state, analysis.state)),
      };
    })
    .sort(
      (a, b) =>
        PARTY_RANK[a.party] - PARTY_RANK[b.party] ||
        STATE_RANK[a.state] - STATE_RANK[b.state] ||
        b.score - a.score,
    );
}
