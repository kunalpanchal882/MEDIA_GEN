import { cosineSimilarity } from 'ai';

export interface RankedCandidate {
  embedding: number[];
  relevance: number;
}

/**
 * Maximal marginal relevance: picks `k` items, each time the one that best balances relevance against
 * similarity to what is already picked, so one request does not get near-identical layouts.
 */
export function selectDiverse<T extends RankedCandidate>(
  candidates: T[],
  k: number,
  lambda: number,
): T[] {
  const remaining = [...candidates];
  const picked: T[] = [];
  while (picked.length < k && remaining.length) {
    let bestIndex = 0;
    let bestScore = -Infinity;
    remaining.forEach((candidate, index) => {
      const redundancy = Math.max(
        0,
        ...picked.map((p) =>
          cosineSimilarity(candidate.embedding, p.embedding),
        ),
      );
      const score = lambda * candidate.relevance - (1 - lambda) * redundancy;
      if (score > bestScore) [bestIndex, bestScore] = [index, score];
    });
    picked.push(...remaining.splice(bestIndex, 1));
  }
  return picked;
}
