import { selectDiverse } from './mmr.js';

describe('selectDiverse', () => {
  const a = { id: 'a', embedding: [1, 0], relevance: 0.95 };
  const aCopy = { id: 'a-copy', embedding: [0.99, 0.01], relevance: 0.94 };
  const b = { id: 'b', embedding: [0, 1], relevance: 0.7 };

  it('prefers a different layout over a near-duplicate of one already picked', () => {
    expect(selectDiverse([a, aCopy, b], 2, 0.7).map((c) => c.id)).toEqual([
      'a',
      'b',
    ]);
  });

  it('ranks by relevance alone when lambda is 1', () => {
    expect(selectDiverse([b, aCopy, a], 2, 1).map((c) => c.id)).toEqual([
      'a',
      'a-copy',
    ]);
  });

  it('returns what there is when there are fewer candidates than k', () => {
    expect(selectDiverse([b], 3, 0.7)).toEqual([b]);
  });
});
