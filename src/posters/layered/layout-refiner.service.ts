import { AiService } from '@nestjs/ai';
import { Injectable, Logger } from '@nestjs/common';
import { StorageDisk } from '@nestjs/storage';
import sharp from 'sharp';
import { z } from 'zod';
import type { ImageInput } from '../../ai/image-models.service.js';
import { toFilePart } from '../../common/utils/image.util.js';
import type { Frac, LayeredTemplate, TemplateElement } from './templates.js';

/** A layout that matched a reference well, kept so the next poster from it starts there. */
export interface LayoutPattern {
  referenceDesignId: string;
  /** Which elements, in order: a pattern applies only to a template with the same ones. */
  signature: string;
  boxes: Frac[];
  score: number;
  savedAt: string;
}

export interface RefineRound {
  score: number;
  adjusted: string[];
}

export interface Refined {
  template: LayeredTemplate;
  image: Buffer;
  score: number;
  rounds: RefineRound[];
  /** Whether the layout started from a pattern saved by an earlier poster. */
  fromPattern: boolean;
  /** The critic found the reference's main subject missing or misplaced (the plate left out or misplaced its hero). */
  mainSubjectMissing: boolean;
}

const adjustmentSchema = z.object({
  main_subject_missing: z
    .boolean()
    .describe(
      "true when the reference's main subject (a painted deity or hero, or the main person) has no counterpart at all in our poster",
    ),
  main_subject_misplaced: z
    .boolean()
    .describe(
      'true when a painted hero is in our poster but sits under our text or far from where the reference places its main subject',
    ),
  score: z
    .number()
    .min(0)
    .max(10)
    .describe(
      "How closely the second poster's composition matches the first's: sizes of figures and text, their positions, proportions and hierarchy (10 = same layout)",
    ),
  adjustments: z
    .array(
      z.object({
        id: z.string().describe('the element id from the list, e.g. e3'),
        scale: z
          .number()
          .min(0.5)
          .max(1.8)
          .describe(
            'size change: 1.3 = 30% bigger, 0.8 = 20% smaller, 1 = keep',
          ),
        dx: z
          .number()
          .min(-0.2)
          .max(0.2)
          .describe('move right (+) or left (-), as a fraction of the width'),
        dy: z
          .number()
          .min(-0.2)
          .max(0.2)
          .describe('move down (+) or up (-), as a fraction of the height'),
        reason: z.string(),
      }),
    )
    .max(8)
    .describe(
      'Only for elements whose size or place clearly differs from the matching part of the first poster',
    ),
});
type Adjustments = z.infer<typeof adjustmentSchema>;

const INSTRUCTIONS = `You are a senior poster designer checking a layout against its reference.
The first image is the reference poster. The second is our poster, rebuilt in the same style with different people,
photos and words; the background is newly painted and will differ, and that is fine.
Judge only the composition: how big each figure is (head size, how much of the canvas it fills), how big each text
block is and how it is set (hierarchy between name, greeting, sender), where everything sits, and the balance of
the whole. Compare each of our elements with the part of the reference that plays the same role.
If the reference's main subject (for example a painted deity) is missing from our poster, say so and score it 4 or
lower, whatever else matches. If a painted hero is there but our text covers its body or face, or it sits far from
where the reference has its main subject, say it is misplaced and score it 5 or lower. Then list the size and position changes, by element id, that would bring our poster closest to the reference.
Change nothing that already matches. Text that is too small or too big against the reference's matching text should
be scaled. Keep text and faces inside the canvas and do not move text over faces.`;

/** How many critiques at most: each is one call to the vision model, and every round recomposes for free. */
const MAX_ROUNDS = 3;
/** A layout scored this well is kept as it is. */
const GOOD_ENOUGH = 8.5;

/**
 * Brings a composed poster's layout closer to its reference: a vision model compares the two side by side and names
 * size and position changes, which are applied and the poster recomposed from the same plate, photos and poses (no
 * new image generation). The best round wins and becomes the reference's saved layout pattern.
 */
@Injectable()
export class LayoutRefinerService {
  private readonly logger = new Logger(LayoutRefinerService.name);

  constructor(
    private readonly ai: AiService,
    private readonly disk: StorageDisk,
  ) {}

  async refine(
    referenceDesignId: string,
    reference: ImageInput,
    start: LayeredTemplate,
    compose: (template: LayeredTemplate) => Promise<Buffer>,
  ): Promise<Refined> {
    const pattern = await this.pattern(referenceDesignId);
    const fromPattern =
      pattern !== null && pattern.signature === signatureOf(start);
    let template = fromPattern ? withBoxes(start, pattern.boxes) : start;
    let image = await compose(template);
    let best: Refined | null = null;
    const rounds: RefineRound[] = [];
    let mainSubjectMissing = false;

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const critique = await this.critique(reference, image, template).catch(
        (error: unknown) => {
          // Refinement is an improvement, never a reason to lose the poster.
          this.logger.warn('Layout critique failed', {
            error: error instanceof Error ? error.message : String(error),
          });
          return null;
        },
      );
      if (!critique) break;
      rounds.push({
        score: critique.score,
        adjusted: critique.adjustments.map(
          (adjustment) => `${adjustment.id}: ${adjustment.reason}`,
        ),
      });
      mainSubjectMissing =
        critique.main_subject_missing || critique.main_subject_misplaced;
      if (!best || critique.score > best.score)
        best = {
          template,
          image,
          score: critique.score,
          rounds,
          fromPattern,
          mainSubjectMissing,
        };
      if (critique.score >= GOOD_ENOUGH || !critique.adjustments.length) break;
      if (round === MAX_ROUNDS - 1) break;
      template = adjust(template, critique.adjustments);
      image = await compose(template);
    }

    const result = best ?? {
      template,
      image,
      score: 0,
      rounds,
      fromPattern,
      mainSubjectMissing,
    };
    result.rounds = rounds;
    result.mainSubjectMissing = mainSubjectMissing;
    // A layout around a missing hero is no pattern to keep.
    if (mainSubjectMissing) return result;
    if (best && (!pattern || !fromPattern || best.score > pattern.score))
      await this.save({
        referenceDesignId,
        signature: signatureOf(best.template),
        boxes: best.template.elements.map((element) => element.box),
        score: best.score,
        savedAt: new Date().toISOString(),
      });
    return result;
  }

  private async critique(
    reference: ImageInput,
    poster: Buffer,
    template: LayeredTemplate,
  ): Promise<Adjustments> {
    // Both at a modest size: the composition is what is judged, not detail.
    const small = async (data: Buffer) => ({
      data: await sharp(data)
        .resize({ width: 768, height: 960, fit: 'inside' })
        .jpeg({ quality: 85 })
        .toBuffer(),
      mediaType: 'image/jpeg',
    });
    const { object } = await this.ai.generateObject({
      model: 'director',
      label: 'layout-refine',
      schema: adjustmentSchema,
      instructions: INSTRUCTIONS,
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Reference poster:' },
            toFilePart(await small(reference.data)),
            { type: 'text', text: 'Our poster:' },
            toFilePart(await small(poster)),
            {
              type: 'text',
              text: `Our elements (box = left-right across, top-bottom down, in % of the canvas):\n${describe(template)}`,
            },
          ],
        },
      ],
    });
    return object;
  }

  private async pattern(
    referenceDesignId: string,
  ): Promise<LayoutPattern | null> {
    const key = patternKey(referenceDesignId);
    if (!(await this.disk.exists(key))) return null;
    return JSON.parse(
      (await this.disk.getBuffer(key)).toString('utf8'),
    ) as LayoutPattern;
  }

  private async save(pattern: LayoutPattern) {
    await this.disk.put(
      patternKey(pattern.referenceDesignId),
      Buffer.from(JSON.stringify(pattern, null, 2)),
      { contentType: 'application/json' },
    );
  }
}

const patternKey = (referenceDesignId: string) =>
  `layouts/${referenceDesignId}.json`;

/** The elements a pattern was made for, in order. */
export const signatureOf = (template: LayeredTemplate) =>
  template.elements
    .map((element) =>
      element.kind === 'text' ? `text:${element.slot}` : element.kind,
    )
    .join('|');

const withBoxes = (template: LayeredTemplate, boxes: Frac[]) => ({
  ...template,
  elements: template.elements.map((element, index) => ({
    ...element,
    box: boxes[index] ?? element.box,
  })) as TemplateElement[],
});

const label = (element: TemplateElement) => {
  switch (element.kind) {
    case 'text':
      return `text "${element.slot}"`;
    case 'pose':
      return `figure (generated pose: ${element.pose})`;
    case 'person':
      return 'figure (the person)';
    case 'closeup':
      return 'figure (large close-up of the person)';
    case 'portrait':
      return "figure (senior leader's photo)";
    case 'leaders':
      return 'row of round leader photos';
    case 'logo':
      return 'party logo';
    case 'band':
      return 'colour strip';
    case 'clear':
      return 'soft patch';
  }
};

/** The element list the critic adjusts by id. */
export const describe = (template: LayeredTemplate) =>
  template.elements
    .map((element, index) => {
      const [x1, y1, x2, y2] = element.box.map((value) =>
        Math.round(value * 100),
      );
      return `e${index}: ${label(element)}, box ${x1}-${x2}% across, ${y1}-${y2}% down`;
    })
    .join('\n');

/**
 * The template with each named element scaled about its centre and moved, kept on the canvas. Strips and patches
 * are not resized by the critic: they follow the layout.
 */
export function adjust(
  template: LayeredTemplate,
  adjustments: Adjustments['adjustments'],
): LayeredTemplate {
  const byIndex = new Map(
    adjustments.map((adjustment) => [
      Number(adjustment.id.replace(/^e/, '')),
      adjustment,
    ]),
  );
  return {
    ...template,
    elements: template.elements.map((element, index) => {
      const change = byIndex.get(index);
      if (!change || element.kind === 'band' || element.kind === 'clear')
        return element;
      const [x1, y1, x2, y2] = element.box;
      const [cx, cy] = [(x1 + x2) / 2 + change.dx, (y1 + y2) / 2 + change.dy];
      const [w, h] = [
        Math.min(1, (x2 - x1) * change.scale),
        Math.min(1, (y2 - y1) * change.scale),
      ];
      // Kept on the canvas by sliding, not squeezing, so proportions hold.
      const left = Math.min(1 - w, Math.max(0, cx - w / 2));
      const top = Math.min(1 - h, Math.max(0, cy - h / 2));
      const round = (value: number) => Math.round(value * 1000) / 1000;
      return {
        ...element,
        box: [round(left), round(top), round(left + w), round(top + h)],
      } as TemplateElement;
    }),
  };
}
