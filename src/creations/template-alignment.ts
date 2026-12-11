import { AiService } from '@nestjs/ai';
import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import type { RankedTemplate } from '../templates/template-ranking.js';
import type { ResolvedPurpose } from './purposes.js';

/** How many of the top search results the check looks at. */
export const ALIGNMENT_CANDIDATES = 3;

export const alignmentSchema = z.strictObject({
  verdicts: z
    .array(
      z.strictObject({
        index: z.number().int().describe('the template number as listed'),
        fits: z.boolean(),
        reason: z.string().describe('one short sentence'),
      }),
    )
    .describe('one verdict per template listed, in order'),
  best: z
    .number()
    .int()
    .nullable()
    .describe(
      'the number of the template that fits best, or null when none fits',
    ),
});
export type AlignmentAnswer = z.infer<typeof alignmentSchema>;

export const ALIGNMENT_INSTRUCTIONS = `You check whether poster templates found by a search fit a poster request.

The chosen template is rebuilt for the request: its texts, names, photo and logo are replaced, but its theme, motifs,
mood and layout carry over. So a template FITS only when what it is about matches what the request is about:
- the same festival for a festival greeting (Diwali for Diwali, not Holi or Ganesh Chaturthi);
- a birthday wish for a birthday (a Jayanti, a birth anniversary of a historic figure, a tribute or a festival does not fit);
- a tribute or death anniversary for a death anniversary (nothing celebratory);
- a news or update graphic whose kind of topic matches the news (a sports victory needs a sports or celebration design,
  not a rally, a festival or a tribute; an announcement needs an announcement or news design).
A template of category "Generic" is a neutral design: it fits any request whose mood it does not contradict.
It does NOT fit when its subject is a different specific event, festival, person's occasion or mood, or when keeping
its imagery would put off-topic elements on the poster. When unsure, it does not fit.`;

export interface AlignmentResult {
  /** The search result to use, or null when none fits. */
  template: RankedTemplate | null;
  answer: AlignmentAnswer | null;
  /** The check could not be made (model error): the top result is kept unchecked. */
  unchecked: boolean;
  cost: number | null;
}

/** Describes a template for the check from what its extraction stored (no image: the call stays cheap). */
export function describeTemplate(template: RankedTemplate, index: number) {
  return [
    `TEMPLATE ${index}: category ${template.category ?? 'unknown'}; type ${template.posterType ?? 'unknown'}; occasion ${template.occasion ?? 'unknown'}`,
    template.summary ? `  summary: ${template.summary}` : null,
    template.keywords.length
      ? `  keywords: ${template.keywords.slice(0, 25).join(', ')}`
      : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * A language-model check after the embedding search: does the request really match what the found templates are
 * about? The closest embedding is not always close enough ("team India won the world cup" with no cricket poster in
 * the catalog still returns something); when none fits, the creation uses a fallback prompt instead.
 */
@Injectable()
export class TemplateAlignmentService {
  private readonly logger = new Logger(TemplateAlignmentService.name);

  constructor(private readonly ai: AiService) {}

  async check(
    prompt: string,
    type: ResolvedPurpose,
    results: RankedTemplate[],
  ): Promise<AlignmentResult> {
    const candidates = results.slice(0, ALIGNMENT_CANDIDATES);
    if (!candidates.length)
      return { template: null, answer: null, unchecked: false, cost: null };
    try {
      const { object, cost } = await this.ai.generateObject({
        model: 'alignment',
        label: 'creation-alignment',
        schema: alignmentSchema,
        schemaName: 'TemplateAlignment',
        instructions: ALIGNMENT_INSTRUCTIONS,
        temperature: 0,
        prompt: [
          `Request: ${prompt}`,
          `Poster type wanted: ${type.replace('_', ' ')}`,
          '',
          ...candidates.map((t, i) => describeTemplate(t, i + 1)),
        ].join('\n'),
      });
      return {
        template: pickAligned(object, candidates),
        answer: object,
        unchecked: false,
        cost: cost ?? null,
      };
    } catch (error) {
      this.logger.warn('Alignment check failed: the top result is kept', {
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        template: candidates[0],
        answer: null,
        unchecked: true,
        cost: null,
      };
    }
  }
}

/** The template the answer names as best, if its own verdict agrees; otherwise the first that fits; else none. */
export function pickAligned(
  answer: AlignmentAnswer,
  candidates: RankedTemplate[],
): RankedTemplate | null {
  const fits = (n: number) =>
    answer.verdicts.some((v) => v.index === n && v.fits) &&
    n >= 1 &&
    n <= candidates.length;
  if (answer.best !== null && fits(answer.best))
    return candidates[answer.best - 1];
  const first = answer.verdicts.find((v) => fits(v.index));
  return first ? candidates[first.index - 1] : null;
}
