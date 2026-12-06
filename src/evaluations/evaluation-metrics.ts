import { cosineSimilarity } from 'ai';
import type { PosterVariant } from '../database/schema/posters.js';

export interface ModelSummary {
  model: string;
  requests: number;
  failedRequests: number;
  variants: number;
  accepted: number;
  passRate: number;
  firstAttemptPassRate: number;
  meanAttempts: number;
  /** Final-QA pass rate per check, over the variants where the check ran. */
  checkPassRates: Record<'text' | 'faces' | 'layout' | 'critic', number | null>;
  totalCostUsd: number | null;
  costPerAcceptedUsd: number | null;
  /** Mean pairwise embedding distance between accepted variants of the same request (0 = identical). */
  diversity: number | null;
  /** Blind pairwise wins against the baseline model (ties count half); null for the baseline. */
  winRateVsBaseline: number | null;
}

export interface EvaluationResult {
  baseline: string;
  models: ModelSummary[];
}

const rate = (hits: number, total: number): number | null =>
  total ? hits / total : null;
const mean = (values: number[]): number | null =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

export function meanPairwiseDistance(embeddings: number[][]): number | null {
  const distances: number[] = [];
  embeddings.forEach((a, i) =>
    embeddings
      .slice(i + 1)
      .forEach((b) => distances.push(1 - cosineSimilarity(a, b))),
  );
  return mean(distances);
}

export function summarizeModel(input: {
  model: string;
  requests: number;
  failedRequests: number;
  variants: PosterVariant[];
  diversity: number | null;
  winRateVsBaseline: number | null;
}): ModelSummary {
  const { variants } = input;
  const accepted = variants.filter((variant) => variant.status === 'accepted');
  const checkRate = (check: 'text' | 'faces') => {
    const ran = variants.filter((variant) => variant.qa[check].checked);
    return rate(
      ran.filter((variant) => variant.qa[check].passed).length,
      ran.length,
    );
  };
  const costs = variants.map((variant) => variant.costUsd);
  const totalCostUsd = costs.some((cost) => cost === null)
    ? null
    : costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0);

  return {
    model: input.model,
    requests: input.requests,
    failedRequests: input.failedRequests,
    variants: variants.length,
    accepted: accepted.length,
    passRate: rate(accepted.length, variants.length) ?? 0,
    firstAttemptPassRate:
      rate(
        accepted.filter((variant) => variant.attempts === 1).length,
        variants.length,
      ) ?? 0,
    meanAttempts: mean(variants.map((variant) => variant.attempts)) ?? 0,
    checkPassRates: {
      text: checkRate('text'),
      faces: checkRate('faces'),
      layout: rate(
        variants.filter((variant) => variant.qa.layout.passed).length,
        variants.length,
      ),
      critic: rate(
        variants.filter((variant) => variant.qa.critic.passed).length,
        variants.length,
      ),
    },
    totalCostUsd,
    costPerAcceptedUsd:
      totalCostUsd !== null && accepted.length
        ? totalCostUsd / accepted.length
        : null,
    diversity: input.diversity,
    winRateVsBaseline: input.winRateVsBaseline,
  };
}
