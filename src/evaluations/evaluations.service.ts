import { AiService } from '@nestjs/ai';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, NotFoundException } from '@nestjs/common';
import { StorageDisk } from '@nestjs/storage';
import { Queue } from 'bullmq';
import { z } from 'zod';
import { EmbeddingsService } from '../ai/embeddings.service.js';
import type { ImageInput } from '../ai/image-models.service.js';
import { toFilePart } from '../common/utils/image.util.js';
import type { Evaluation } from '../database/schema/evaluations.js';
import type { PosterVariant } from '../database/schema/posters.js';
import { PostersService } from '../posters/posters.service.js';
import { meanPairwiseDistance, summarizeModel } from './evaluation-metrics.js';
import {
  EVALUATIONS_QUEUE,
  RUN_EVALUATION_JOB,
  type RunEvaluationJob,
} from './evaluations.constants.js';
import type { CreateEvaluation } from './evaluations.schemas.js';
import { EvaluationRepository } from './repository/evaluation.repository.js';

/** Requests run at once per model: generation is rate-limited by the providers, not by this process. */
const CONCURRENCY = 4;

const judgeSchema = z.object({
  winner: z.enum(['first', 'second', 'tie']),
  reason: z.string().max(300),
});
const JUDGE_INSTRUCTIONS = `You are a blind judge of political event posters made for the same request.
Prefer the poster that is more professional, less generic, more legible and better suited to the request.`;

const toEvaluationResponse = ({
  id,
  status,
  input,
  result,
  error,
  createdAt,
  updatedAt,
}: Evaluation) => ({
  id,
  status,
  name: input.name,
  models: input.models,
  requests: input.requests.length,
  variantsPerRequest: input.variantsPerRequest,
  result,
  error,
  createdAt,
  updatedAt,
});

/**
 * The evaluation harness: the same fixed request set through the same pipeline for each candidate model,
 * compared on pass rate, per-check QA, cost per accepted poster, diversity and blind pairwise preference.
 */
@Injectable()
export class EvaluationsService {
  constructor(
    private readonly evaluations: EvaluationRepository,
    private readonly posters: PostersService,
    private readonly embeddings: EmbeddingsService,
    private readonly ai: AiService,
    private readonly disk: StorageDisk,
    @InjectQueue(EVALUATIONS_QUEUE)
    private readonly queue: Queue<RunEvaluationJob>,
  ) {}

  async create(input: CreateEvaluation) {
    const evaluation = await this.evaluations.create(input);
    await this.queue.add(
      RUN_EVALUATION_JOB,
      { evaluationId: evaluation.id },
      { jobId: evaluation.id },
    );
    return toEvaluationResponse(evaluation);
  }

  async findOne(id: string) {
    const evaluation = await this.evaluations.findById(id);
    if (!evaluation) throw new NotFoundException('Evaluation not found');
    return toEvaluationResponse(evaluation);
  }

  async run(evaluationId: string): Promise<void> {
    const evaluation = await this.evaluations.findById(evaluationId);
    if (evaluation?.status !== 'queued') return;
    await this.evaluations.update(evaluationId, { status: 'running' });
    const { models, requests, variantsPerRequest } = evaluation.input;

    /** requestIds[model][position]: the same position is the same request under each model. */
    const requestIds: Record<string, string[]> = {};
    for (const model of models) {
      requestIds[model] = [];
      for (let start = 0; start < requests.length; start += CONCURRENCY) {
        const ids = await Promise.all(
          requests.slice(start, start + CONCURRENCY).map(async (request) => {
            const stored = await this.posters.store(
              { ...request, model, variants: variantsPerRequest },
              evaluationId,
            );
            await this.posters.runNow(stored.id);
            return stored.id;
          }),
        );
        requestIds[model].push(...ids);
      }
    }

    const runs = await this.evaluations.findRuns(evaluationId);
    const [baseline] = models;
    const summaries = await Promise.all(
      models.map(async (model) => {
        const modelRuns = requestIds[model].map((id) => runs.get(id)!);
        const diversities = await Promise.all(
          modelRuns.map((run) => this.diversity(run.variants)),
        );
        const known = diversities.filter(
          (value): value is number => value !== null,
        );
        return summarizeModel({
          model,
          requests: modelRuns.length,
          failedRequests: modelRuns.filter(
            (run) => run.request.status === 'failed',
          ).length,
          variants: modelRuns.flatMap((run) => run.variants),
          diversity: known.length
            ? known.reduce((a, b) => a + b, 0) / known.length
            : null,
          winRateVsBaseline:
            model === baseline
              ? null
              : await this.winRate(
                  modelRuns.map((run) => run.variants),
                  requestIds[baseline].map((id) => runs.get(id)!.variants),
                ),
        });
      }),
    );
    await this.evaluations.update(evaluationId, {
      status: 'completed',
      result: { baseline, models: summaries },
    });
  }

  markFailed(evaluationId: string, error: string): Promise<void> {
    return this.evaluations.update(evaluationId, { status: 'failed', error });
  }

  private async diversity(variants: PosterVariant[]): Promise<number | null> {
    const images = await this.acceptedImages(variants);
    if (images.length < 2) return null;
    return meanPairwiseDistance(
      await Promise.all(
        images.map((image) =>
          this.embeddings.embedImage(image, 'eval-diversity'),
        ),
      ),
    );
  }

  /** Blind pairwise comparison of each request's first accepted variant; order is shuffled per pair. */
  private async winRate(
    candidate: PosterVariant[][],
    baseline: PosterVariant[][],
  ): Promise<number | null> {
    const scores = await Promise.all(
      candidate.map(async (variants, position): Promise<number | null> => {
        const [mine] = await this.acceptedImages(variants, 1);
        const [theirs] = await this.acceptedImages(baseline[position], 1);
        if (!mine || !theirs) return mine ? 1 : theirs ? 0 : null;
        const swap = Math.random() < 0.5;
        const { object } = await this.ai.generateObject({
          label: 'eval-pairwise-judge',
          schema: judgeSchema,
          instructions: JUDGE_INSTRUCTIONS,
          temperature: 0,
          messages: [
            {
              role: 'user',
              content: (swap ? [theirs, mine] : [mine, theirs]).map(toFilePart),
            },
          ],
        });
        if (object.winner === 'tie') return 0.5;
        return (object.winner === 'first') !== swap ? 1 : 0;
      }),
    );
    const decided = scores.filter((score): score is number => score !== null);
    return decided.length
      ? decided.reduce((a, b) => a + b, 0) / decided.length
      : null;
  }

  private acceptedImages(
    variants: PosterVariant[],
    limit = Infinity,
  ): Promise<ImageInput[]> {
    const keys = variants
      .flatMap((variant) =>
        variant.status === 'accepted' && variant.imageKey
          ? [variant.imageKey]
          : [],
      )
      .slice(0, limit);
    return Promise.all(
      keys.map(async (key) => ({
        data: await this.disk.getBuffer(key),
        mediaType: 'image/png',
      })),
    );
  }
}
