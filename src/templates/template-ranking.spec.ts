import { describe, expect, it } from 'vitest';
import { interpretQuery } from './template-query.js';
import {
  keywordScore,
  rankTemplates,
  type TemplateCandidate,
} from './template-ranking.js';

const template = (
  id: string,
  over: Partial<TemplateCandidate> = {},
): TemplateCandidate => ({
  id,
  sourceName: `${id}.png`,
  mediaPath: null,
  category: null,
  posterType: null,
  occasion: null,
  languages: [],
  party: null,
  state: null,
  keywords: [],
  summary: null,
  aspectRatio: null,
  peopleCount: null,
  leaderSpotCount: null,
  hasPartyLogo: null,
  timesUsed: 0,
  semantic: null,
  embedding: null,
  ...over,
});
const ids = (list: { id: string }[]) => list.map((t) => t.id);

describe('keywordScore', () => {
  it('weighs occasion over keywords over summary', () => {
    const t = template('a', {
      occasion: 'Diwali',
      keywords: ['lamps'],
      summary: 'a rally stage',
    });
    const { score, matched } = keywordScore(
      ['diwali', 'lamps', 'rally', 'cricket'],
      t,
    );
    expect(score).toBeCloseTo((1 + 0.75 + 0.4) / 4);
    expect(matched).toEqual([
      'diwali (occasion)',
      'lamps (keywords)',
      'rally (summary)',
    ]);
  });
});

describe('rankTemplates', () => {
  it('puts category first, then party, then state, before score', () => {
    const query = interpretQuery('Diwali wishes', {
      party: 'BJP',
      state: 'Maharashtra',
      category: 'Festive',
    });
    const ranked = rankTemplates(query, [
      template('other-category', {
        category: 'Birthday',
        party: 'BJP',
        state: 'Maharashtra',
        semantic: 0.99,
      }),
      template('other-party', {
        category: 'Festive',
        party: 'INC',
        state: 'Maharashtra',
        semantic: 0.9,
      }),
      template('other-state', {
        category: 'Festive',
        party: 'BJP',
        state: 'Goa',
        semantic: 0.5,
      }),
      template('unknown-party', {
        category: 'Festive',
        party: null,
        state: 'Maharashtra',
        semantic: 0.95,
      }),
      template('best', {
        category: 'Festive',
        party: 'BJP',
        state: 'Maharashtra',
        semantic: 0.4,
      }),
    ]);
    expect(ids(ranked)).toEqual([
      'best',
      'other-state',
      'unknown-party',
      'other-party',
      'other-category',
    ]);
    expect(ranked[0].fit).toEqual({
      category: 'match',
      party: 'match',
      state: 'match',
      language: 'any',
    });
  });
  it('orders by score within a tier, semantic weighing most', () => {
    const query = interpretQuery('Diwali wishes');
    const ranked = rankTemplates(query, [
      template('low', { semantic: 0.2, occasion: 'Diwali' }),
      template('high', { semantic: 0.9 }),
    ]);
    expect(ids(ranked)).toEqual(['high', 'low']);
  });
  it('falls back to keywords when nothing has an embedding', () => {
    const ranked = rankTemplates(interpretQuery('Diwali rally'), [
      template('none'),
      template('match', { occasion: 'Diwali' }),
    ]);
    expect(ids(ranked)).toEqual(['match', 'none']);
    expect(ranked[0].breakdown.semantic).toBeNull();
  });
  it('strict drops other categories and parties', () => {
    const query = interpretQuery('poster', {
      party: 'BJP',
      category: 'Birthday',
    });
    const ranked = rankTemplates(
      query,
      [
        template('ok', { category: 'Birthday', party: 'BJP' }),
        template('unknown', { category: null, party: null }),
        template('wrong-party', { category: 'Birthday', party: 'INC' }),
        template('wrong-category', { category: 'Festive', party: 'BJP' }),
      ],
      { strict: true },
    );
    expect(ids(ranked)).toEqual(['ok', 'unknown']);
  });
  it('prefers templates with leader places when leaders are wanted', () => {
    const query = interpretQuery('poster');
    const candidates = [
      template('no-spots', { leaderSpotCount: 0 }),
      template('spots', { leaderSpotCount: 2 }),
    ];
    expect(ids(rankTemplates(query, candidates, { addLeaders: true }))[0]).toBe(
      'spots',
    );
    expect(
      ids(rankTemplates(query, candidates, { addLeaders: false }))[0],
    ).toBe('no-spots');
  });
  it('falls back to Generic designs after the wanted category, before other occasions', () => {
    const query = interpretQuery('poster', { category: 'News' });
    const ranked = rankTemplates(query, [
      template('festive', { category: 'Festive', semantic: 0.9 }),
      template('generic', { category: 'Generic', semantic: 0.3 }),
      template('news', { category: 'News', semantic: 0.1 }),
    ]);
    expect(ids(ranked)).toEqual(['news', 'generic', 'festive']);
    expect(ranked[1].fit.category).toBe('unknown');
  });
  it('strict keeps Generic designs as a fallback', () => {
    const query = interpretQuery('poster', { category: 'Birthday' });
    const ranked = rankTemplates(
      query,
      [
        template('generic', { category: 'Generic' }),
        template('festive', { category: 'Festive' }),
      ],
      { strict: true },
    );
    expect(ids(ranked)).toEqual(['generic']);
  });
  it('prefers templates with a main person when a photo is given, and without one otherwise', () => {
    const query = interpretQuery('poster');
    const candidates = [
      template('person', { peopleCount: 1 }),
      template('empty', { peopleCount: 0 }),
    ];
    expect(ids(rankTemplates(query, candidates, { person: true }))[0]).toBe(
      'person',
    );
    expect(ids(rankTemplates(query, candidates, { person: false }))[0]).toBe(
      'empty',
    );
  });
  it('keeps only the better of two near-identical designs', () => {
    const ranked = rankTemplates(interpretQuery('poster'), [
      template('a', { semantic: 0.9, embedding: [1, 0, 0] }),
      template('a-copy', { semantic: 0.8, embedding: [0.999, 0.01, 0] }),
      template('b', { semantic: 0.7, embedding: [0, 1, 0] }),
    ]);
    expect(ids(ranked)).toEqual(['a', 'b']);
  });
});
