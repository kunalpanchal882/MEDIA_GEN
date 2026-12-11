import { AiService } from '@nestjs/ai';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { FallbackPrompt } from '../generated/prisma/client.js';
import type { PosterType } from './purposes.js';

/** The values a fallback prompt's {placeholders} take. Empty means not given: the line using it is dropped. */
export interface FallbackValues {
  occasion: string;
  headline: string;
  name: string;
  subline: string;
  date: string;
  sender: string;
  language: string;
  /** Filled by the code: the person photo's description when one is given, else empty. */
  person: string;
}

const PLACEHOLDER = /\{(\w+)\}/g;
const NO_PERSON_LINE = /^\s*\[if no person\]\s*/i;

/**
 * Fills a fallback prompt: every {placeholder} gets its value; a line with a placeholder that has no value is dropped
 * (an empty "{subline}" leaves no empty quotes for the image model to draw); a line starting "[if no person]" is kept,
 * without the marker, only when no person photo is given. Unknown placeholders count as empty.
 */
export function fillFallbackPrompt(
  template: string,
  values: FallbackValues,
): string {
  const person = Boolean(values.person.trim());
  const lookup = values as unknown as Record<string, string | undefined>;
  return template
    .split('\n')
    .flatMap((raw) => {
      if (NO_PERSON_LINE.test(raw) && person) return [];
      const line = raw.replace(NO_PERSON_LINE, '');
      const names = [...line.matchAll(PLACEHOLDER)].map((m) => m[1]);
      if (names.some((name) => !lookup[name]?.trim())) return [];
      return [
        line.replace(PLACEHOLDER, (_, name: string) =>
          // A quote inside a value would end the quoted text early.
          (lookup[name] ?? '').trim().replace(/"/g, "'"),
        ),
      ];
    })
    .join('\n');
}

export interface FallbackAssets {
  person: boolean;
  logo: boolean;
  leaders: number;
}

/** The fixed rules after every fallback prompt: the inputs (numbered as the image model gets them) and quality. */
export function fallbackRules(assets: FallbackAssets, language: string) {
  let image = 0;
  const personImage = assets.person ? ++image : 0;
  const logoImage = assets.logo ? ++image : 0;
  const leaderImages = Array.from({ length: assets.leaders }, () => ++image);
  return [
    '',
    'IMAGES GIVEN:',
    assets.person
      ? `- IMAGE ${personImage}: photo of the person. Keep their face, features, skin tone, hair, expression and attire exactly as in the photo: the same real person, not a lookalike. Light them to match the poster.`
      : '- No person photo. Draw no people at all: no faces, no figures, no silhouettes.',
    assets.logo
      ? `- IMAGE ${logoImage}: the party logo. Put it exactly as given (same shape, colours and text, not redrawn), small, in the top-right corner, on a clean area.`
      : '- No logo: draw no logo, emblem, party symbol or flag of a party.',
    ...(leaderImages.length
      ? [
          `- IMAGES ${leaderImages.join(', ')}: supporting leaders. Show each as a small circular portrait in a neat row along the top edge, faces exactly as in their photos, smaller than the main person and the headline.`,
        ]
      : []),
    '',
    'TEXT: write every quoted text exactly as given, letter for letter, correctly spelled in its own script' +
      (language ? ` (${language})` : '') +
      '. Write no other words, letters, numbers, captions or watermarks anywhere.',
    'QUALITY: a clean, professional, print-ready social media poster. Crisp vector-quality shapes and typography, sharp focus, ' +
      'one clear hero text, balanced margins with nothing important near the edges, harmonious colours, even lighting. ' +
      'Not an AI-art look: no warped or melted shapes, no garbled text, no random symbols, no extra fingers or faces.',
  ].join('\n');
}

export const fallbackChoiceSchema = z.strictObject({
  design: z
    .number()
    .int()
    .describe('the number of the design that suits the request best'),
  occasion: z
    .string()
    .describe(
      'what the poster is about in a few English words: the festival ("Diwali"), "birthday", "death anniversary", or the news topic ("India winning the cricket world cup")',
    ),
  language: z
    .string()
    .describe(
      'the poster language: the one the request asks for, else the one the request is written in (e.g. "Marathi", "Hindi", "English")',
    ),
  headline: z
    .string()
    .describe(
      'the main text in the poster language and script: the festival greeting, the birthday greeting ("Happy Birthday" in that language), the tribute line ("भावपूर्ण श्रद्धांजली"), or the news headline (at most 12 words, facts from the request only)',
    ),
  name: z
    .string()
    .describe(
      'the honoured person\'s name exactly as the request writes it (birthday or death anniversary), else ""',
    ),
  subline: z
    .string()
    .describe(
      'one short supporting line from the request (a wish, a detail, the news in one sentence), in the poster language; "" when the request gives nothing for it. Never invent facts.',
    ),
  date: z
    .string()
    .describe(
      'a date or years the request gives (e.g. "1940 – 2015"), else ""',
    ),
  sender: z
    .string()
    .describe(
      'who the poster is from (a name, a party, an organisation) as the request gives it, else ""',
    ),
});
export type FallbackChoice = z.infer<typeof fallbackChoiceSchema>;

const CHOICE_INSTRUCTIONS = `You prepare a poster made from a ready design prompt, because no catalog template fits.
Pick the design that suits the request best, then give the texts that go on the poster.
Use only what the request says: never invent names, numbers, dates, results or quotes. Names stay exactly as written.
Texts are in the poster language and its own script (Marathi and Hindi in Devanagari). Keep them short: a poster, not a
paragraph.`;

export interface PreparedFallback {
  design: FallbackPrompt;
  values: FallbackValues;
  prompt: string;
  cost: number | null;
}

/** Fallback prompts: choose one of the type's designs for the request and fill it. */
@Injectable()
export class FallbackPromptsService {
  constructor(private readonly ai: AiService) {}

  async prepare(input: {
    prompt: string;
    type: PosterType;
    designs: FallbackPrompt[];
    language?: string | null;
    party?: string | null;
    assets: FallbackAssets;
  }): Promise<PreparedFallback> {
    const { designs } = input;
    if (!designs.length)
      throw new Error(`No active fallback prompts for type ${input.type}`);
    const { object, cost } = await this.ai.generateObject({
      model: 'alignment',
      label: 'creation-fallback',
      schema: fallbackChoiceSchema,
      schemaName: 'FallbackPoster',
      instructions: CHOICE_INSTRUCTIONS,
      prompt: [
        `Request: ${input.prompt}`,
        `Poster type: ${input.type.replace('_', ' ')}`,
        input.language ? `Poster language: ${input.language}` : null,
        input.party ? `Party: ${input.party}` : null,
        '',
        'Designs:',
        ...designs.map((d, i) => `${i + 1}. ${d.name}: ${d.description}`),
      ]
        .filter((line) => line !== null)
        .join('\n'),
    });
    const design = designs[object.design - 1] ?? designs[0];
    const language = input.language ?? object.language;
    const values: FallbackValues = {
      occasion: object.occasion,
      headline: object.headline,
      name: object.name,
      subline: object.subline,
      date: object.date,
      sender: object.sender,
      language,
      person: input.assets.person
        ? 'the person from the person photo, exactly as they look in it'
        : '',
    };
    return {
      design,
      values,
      prompt:
        fillFallbackPrompt(design.prompt, values) +
        '\n' +
        fallbackRules(input.assets, language),
      cost: cost ?? null,
    };
  }
}
