import { describe, expect, it } from 'vitest';
import type { ReferenceAnalysis } from './reference.schema.js';
import { searchReferences, wordsOf } from './reference-search.js';

const analysis = (over: Partial<ReferenceAnalysis>): ReferenceAnalysis => ({
  poster_type: 'other',
  occasion: '',
  languages: [],
  mood: '',
  style: '',
  aspect_ratio: '4:5',
  keywords: [],
  summary: '',
  colours: [],
  background: '',
  layout: '',
  people: [],
  text_blocks: [],
  leader_spots: [],
  logos: [],
  remove: [],
  ...over,
});

const birthday = {
  id: 'birthday',
  analysis: analysis({
    poster_type: 'birthday',
    occasion: 'birthday',
    languages: ['english'],
    keywords: ['red fort', 'tricolour', 'walking'],
  }),
};
const hanuman = {
  id: 'hanuman',
  analysis: analysis({
    poster_type: 'festival_greeting',
    occasion: 'Hanuman Jayanti',
    languages: ['marathi'],
    keywords: ['deity', 'saffron'],
    text_blocks: [
      {
        role: 'title',
        content: 'हनुमान जन्मोत्सव',
        position: '',
        style: '',
        specific_to_original: false,
        box: [0, 0, 1, 1],
      },
    ],
  }),
};

describe('searchReferences', () => {
  it('ranks the reference whose occasion the prompt names first', () => {
    const hits = searchReferences('Hanuman Jayanti poster in Marathi', [
      birthday,
      hanuman,
    ]);
    expect(hits[0].id).toBe('hanuman');
    expect(hits[0].matched).toContain('hanuman (type)');
    expect(hits[1].score).toBe(0);
  });

  it('matches word stems and Devanagari text', () => {
    expect(searchReferences('birthdays', [hanuman, birthday])[0].id).toBe(
      'birthday',
    );
    expect(searchReferences('जन्मोत्सव शुभेच्छा', [birthday, hanuman])[0].id).toBe(
      'hanuman',
    );
  });

  it('keeps the given order on a tie', () => {
    expect(
      searchReferences('nothing matches', [birthday, hanuman]).map((h) => h.id),
    ).toEqual(['birthday', 'hanuman']);
  });

  it('drops filler words', () => {
    expect(wordsOf('Make a poster for my birthday')).toEqual(['birthday']);
  });
});

describe('searchReferences by party and state', () => {
  const poster = (id: string, party: string | null, state: string | null) => ({
    id,
    analysis: analysis({
      poster_type: 'birthday',
      occasion: 'birthday',
      // The other party's poster matches the words best: party must still win.
      keywords: id === 'inc-mh' ? ['birthday', 'wishes', 'pune'] : [],
      party,
      state,
    }),
  });
  const refs = [
    poster('inc-mh', 'INC', 'Maharashtra'),
    poster('unknown', null, null),
    poster('bjp-up', 'BJP', 'Uttar Pradesh'),
    poster('bjp-mh', 'भाजप', 'महाराष्ट्र'),
  ];

  it('puts the party first, then the state, then words', () => {
    const hits = searchReferences('birthday wishes pune', refs, {
      party: 'BJP',
      state: 'Maharashtra',
    });
    expect(hits.map((h) => h.id)).toEqual([
      'bjp-mh',
      'bjp-up',
      'unknown',
      'inc-mh',
    ]);
    expect(hits[0]).toMatchObject({ party: 'match', state: 'match' });
    expect(hits[1]).toMatchObject({ party: 'match', state: 'other' });
    expect(hits[2]).toMatchObject({ party: 'unknown', state: 'unknown' });
    expect(hits[3]).toMatchObject({ party: 'other' });
  });

  it('lets party win over state', () => {
    const hits = searchReferences('birthday', refs, {
      party: 'BJP',
      state: 'Maharashtra',
    });
    const order = hits.map((h) => h.id);
    expect(order.indexOf('bjp-up')).toBeLessThan(order.indexOf('inc-mh'));
  });

  it('ranks by words alone when no party or state is wanted', () => {
    const hits = searchReferences('birthday wishes pune', refs);
    expect(hits[0].id).toBe('inc-mh');
    expect(hits[0]).toMatchObject({ party: 'any', state: 'any' });
  });
});
