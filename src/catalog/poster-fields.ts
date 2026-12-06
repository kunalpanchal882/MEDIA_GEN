import { canonicalParty, canonicalState } from '../playground/affiliation.js';
import type { referenceSchema } from '../playground/reference.schema.js';
import type { z } from 'zod';
import { canonicalCategory } from './category.js';

type Extraction = z.infer<typeof referenceSchema>;

/** The searchable columns of a poster row, read from its extraction. The whole extraction goes in `analysis`. */
export function posterColumns(extraction: Extraction) {
  return {
    category: canonicalCategory(extraction.category),
    posterType: extraction.poster_type,
    occasion: extraction.occasion,
    languages: extraction.languages.map((language) => language.toLowerCase()),
    aspectRatio: extraction.aspect_ratio,
    party: canonicalParty(extraction.party),
    state: canonicalState(extraction.state),
    keywords: [
      ...new Set(
        extraction.keywords
          .map((word) => word.toLowerCase().trim())
          .filter(Boolean),
      ),
    ],
    summary: extraction.summary,
    mood: extraction.mood,
    style: extraction.style,
    peopleCount: extraction.people.length,
    textBlockCount: extraction.text_blocks.length,
    leaderSpotCount: extraction.leader_spots.reduce(
      (sum, spot) => sum + Math.max(0, Math.round(spot.count)),
      0,
    ),
    hasPartyLogo: extraction.logos.some((logo) => logo.owner === 'party'),
  };
}

/**
 * A rerun keeps party, state and category that were set by hand: extraction fills only what nobody edited.
 */
export function keepHandEdits<
  T extends {
    party: string | null;
    state: string | null;
    category: string | null;
  },
>(
  columns: T,
  current: {
    party: string | null;
    state: string | null;
    category: string | null;
    partyEdited: boolean;
    stateEdited: boolean;
    categoryEdited: boolean;
  },
): T {
  return {
    ...columns,
    party: current.partyEdited ? current.party : columns.party,
    state: current.stateEdited ? current.state : columns.state,
    category: current.categoryEdited ? current.category : columns.category,
  };
}
