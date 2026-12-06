import type { PosterAnalysis } from '../../library/poster-analysis.schema.js';
import { shareOf } from './layered-composer.js';
import {
  capHeight,
  linesOf,
  sideOf,
  templateFromReference,
} from './reference-template.js';
import {
  CLEAN_SIDE_PORTRAIT,
  type LayeredTemplate,
  type TemplateElement,
} from './templates.js';
import { fontFor } from './typesetter.js';

type Box = [number, number, number, number];
const zone = (
  id: string,
  role: string,
  bbox: Box,
  text?: {
    content: string;
    lines?: number;
    font?: string;
    color?: string;
    effects?: string[];
  },
) => ({
  id,
  role,
  bbox,
  z_order: 1,
  text: text
    ? {
        content: text.content,
        language: 'mr',
        lines: text.lines ?? 1,
        low_confidence: false,
      }
    : null,
  typography: text
    ? {
        font_style: text.font ?? 'clean sans-serif devanagari',
        size_class: 'm',
        alignment: 'center',
        text_color: text.color ?? '#FFFFFF',
        effects: text.effects ?? [],
      }
    : null,
  notes: null,
});
const type = (
  zone_id: string,
  meaning: string,
  block: string,
  line_height_share: number,
  extra = {},
) => ({
  zone_id,
  meaning,
  block,
  line_height_share,
  fill: 'solid',
  outline: null,
  shadow: 'none',
  depth_3d: false,
  ...extra,
});

/** Like the library's Hanuman Jayanti reference: deity left, verse and title right, sender strip at the bottom. */
const analysis = {
  zones: [
    zone('z2', 'supporting_leaders', [0.01, 0.02, 0.34, 0.25]),
    zone('z3', 'supporting_leaders', [0.57, 0.02, 0.99, 0.24]),
    zone('z5', 'quote', [0.6, 0.27, 0.87, 0.36], { content: 'श्लोक', lines: 4 }),
    zone('z6', 'headline', [0.51, 0.36, 0.98, 0.56], {
      content: 'हनुमान\nजन्मोत्सव',
      lines: 2,
      font: 'bold brush calligraphy devanagari',
      color: '#FFE600',
      effects: ['gradient_fill', 'shadow'],
    }),
    zone('z7', 'subheadline', [0.67, 0.56, 0.94, 0.63], {
      content: 'शुभेच्छा',
      lines: 2,
    }),
    zone('z9', 'sender', [0.58, 0.68, 0.96, 1]),
    zone('z10', 'party_logo', [0.04, 0.885, 0.17, 0.99]),
    zone('z11', 'sender', [0.18, 0.85, 0.59, 0.95], {
      content: 'श्रीकांत गायकवाड',
      font: 'stylized calligraphic devanagari',
    }),
    zone('z12', 'sender', [0.24, 0.953, 0.53, 0.98], {
      content: 'युवासेना',
      color: '#FFE600',
    }),
  ],
  design: {
    archetype: 'clean_side_portrait',
    requirements: {},
    type_system: [
      type('z5', 'shloka_or_quote', 'quote', 0.01),
      type('z6', 'occasion', 'title', 0.092, {
        fill: 'gradient',
        shadow: 'hard',
        outline: '#7A1500',
        depth_3d: true,
      }),
      type('z7', 'greeting', 'title', 0.03),
      type('z11', 'sender_name', 'sender', 0.065),
      type('z12', 'designation', 'sender', 0.02),
    ],
    colour_roles: {
      background: '#1A0A05',
      title_fill: '#FFE600',
      title_outline: null,
      strip: null,
      accents: ['#FF9933'],
    },
  },
} as unknown as PosterAnalysis;

const texts = {
  title: 'हनुमान\nजन्मोत्सव',
  greeting: 'मंगलमय शुभेच्छा!',
  quote: 'मनोजवं मारुततुल्यवेगं',
  senderName: 'कुणाल पांचाळ',
  senderRole: 'भाजपा युवा मोर्चा कार्यकर्ता',
};

const textOf = (template: LayeredTemplate, slot: string) =>
  template.elements.find(
    (element): element is Extract<TemplateElement, { kind: 'text' }> =>
      element.kind === 'text' && element.slot === slot,
  );

describe('templateFromReference', () => {
  const template = templateFromReference(analysis, CLEAN_SIDE_PORTRAIT, texts);

  it("sets each text where the reference has the text that means the same, in the reference's lettering", () => {
    expect(textOf(template, 'title')).toMatchObject({
      box: [0.51, 0.36, 0.98, 0.56],
      style: {
        font: 'brush',
        fill: { from: '#FFE600' },
        stroke: { color: '#7A1500' },
        extrude: {},
        shadow: { color: '#000000' },
      },
    });
    // The greeting shares the title's block but keeps its own slot.
    expect(textOf(template, 'greeting')?.box).toEqual([0.67, 0.56, 0.94, 0.63]);
    expect(textOf(template, 'senderName')).toMatchObject({
      style: { font: 'calligraphy', fill: '#FFFFFF' },
    });
    // The designation just under the sender's name is the sender's role.
    expect(textOf(template, 'senderRole')).toMatchObject({
      box: [0.24, 0.953, 0.53, 0.98],
      style: { fill: '#FFE600' },
    });
    // A quote taller than its four lines need is set no bigger than the reference's.
    const quote = textOf(template, 'quote')!.box;
    expect(quote[3] - quote[1]).toBeCloseTo(0.01 * 4 * 1.5, 5);
  });

  it('moves the logo, the sender photo and the leader groups to where the reference has them', () => {
    const of = (kind: string) =>
      template.elements.filter((element) => element.kind === kind);
    expect(of('logo')[0].box).toEqual([0.04, 0.885, 0.17, 0.99]);
    // The sender photo is the sender zone without text.
    expect(of('person')[0].box).toEqual([0.58, 0.68, 0.96, 1]);
    expect(of('leaders')).toMatchObject([
      { box: [0.01, 0.02, 0.34, 0.25], align: 'left', share: [0, 2] },
      { box: [0.57, 0.02, 0.99, 0.24], align: 'right', share: [1, 2] },
    ]);
    // The strip runs from just above the sender's pieces to the bottom edge: no label bar below it.
    const strip = of('band')[0].box;
    expect(strip[1]).toBeCloseTo(0.82, 2);
    expect(strip[3]).toBe(1);
  });

  it('sets a text the reference has no zone for in a free zone, and leaves a reference without v3 alone', () => {
    const withDesignation = templateFromReference(
      analysis,
      CLEAN_SIDE_PORTRAIT,
      {
        ...texts,
        quote: undefined,
        designation: 'युवा नेते',
      },
    );
    // The verse zone is free (no quote asked for), and the designation goes there rather than nowhere.
    const designation = textOf(withDesignation, 'designation')!.box;
    expect(designation[1]).toBeGreaterThanOrEqual(0.27);
    expect(designation[3]).toBeLessThanOrEqual(0.36);
    expect(
      templateFromReference(
        { zones: [] } as unknown as PosterAnalysis,
        CLEAN_SIDE_PORTRAIT,
        texts,
      ),
    ).toBe(CLEAN_SIDE_PORTRAIT);
  });
});

describe('helpers', () => {
  it('counts stacked zones as more lines and side-by-side zones as one row', () => {
    const entry = (bbox: Box, lines: number) =>
      ({ zone: { bbox, text: { lines } }, meaning: 'other' }) as never;
    expect(
      linesOf([entry([0, 0.5, 1, 0.6], 1), entry([0, 0.6, 1, 0.8], 1)]),
    ).toBe(2);
    expect(
      linesOf([
        entry([0, 0.86, 0.2, 0.92], 2),
        entry([0.5, 0.86, 0.7, 0.92], 2),
      ]),
    ).toBe(2);
    expect(capHeight([0, 0, 1, 1], [])).toEqual([0, 0, 1, 1]);
  });

  it('shares leaders out over groups in order', () => {
    expect(shareOf([1, 2, 3], [0, 2])).toEqual([1, 2]);
    expect(shareOf([1, 2, 3], [1, 2])).toEqual([3]);
    expect(shareOf([1, 2], undefined)).toEqual([1, 2]);
  });

  it('matches described lettering to the bundled fonts', () => {
    expect(fontFor('bold brush calligraphy devanagari')).toBe('brush');
    expect(fontFor('stylized calligraphic devanagari')).toBe('calligraphy');
    expect(fontFor('heavy rounded display')).toBe('heavy');
    expect(fontFor('traditional serif')).toBe('traditional');
    expect(fontFor('clean sans-serif devanagari')).toBe('sans');
  });
});

/** Like the library's Pawar birthday reference: a giant B&W close-up, a walking figure, a name over three zones. */
const tribute = {
  zones: [
    zone('z4', 'leader_primary', [0.3, 0.13, 0.65, 0.66]),
    zone('z5', 'leader_secondary', [0.54, 0.27, 0.7, 0.6]),
    zone('z14', 'sender', [0.16, 0.76, 0.38, 1]),
    zone('z8', 'subheadline', [0.52, 0.585, 0.76, 0.642], {
      content: 'शरदचंद्रजी',
      color: '#0B5563',
    }),
    zone('z9', 'subheadline', [0.52, 0.648, 0.64, 0.688], {
      content: 'पवार',
      color: '#0B5563',
    }),
    zone('z10', 'headline', [0.5, 0.642, 0.8, 0.822], {
      content: 'साहेब',
      font: 'heavy display',
      color: '#0B5563',
    }),
    zone('z12', 'subheadline', [0.5, 0.827, 0.78, 0.862], { content: 'शुभेच्छा' }),
  ],
  design: {
    archetype: 'duotone_closeup_with_cutout',
    requirements: {},
    hero: {
      subject: 'politician',
      appearances: 2,
      instances: [
        {
          zone_id: 'z4',
          treatment: 'duotone',
          pose: 'portrait',
          scale: 'giant_background',
          edge: 'soft_fade',
          shot: 'distinct_photo',
          expression: 'serious',
          gaze: 'left',
          attire: 'turban',
          integration: { glow: null, cast_shadow: false, color_grade: null },
        },
        {
          zone_id: 'z5',
          treatment: 'full_color',
          pose: 'walking',
          scale: 'medium',
          edge: 'soft_fade',
          shot: 'distinct_photo',
          expression: 'serious',
          gaze: 'down',
          attire: 'white shirt, rimless eyeglasses, holding a file',
          integration: { glow: null, cast_shadow: false, color_grade: null },
        },
      ],
    },
    background: {
      layout: [
        {
          element: 'map_silhouette',
          bbox: [0.2, 0.2, 0.8, 0.7],
          tone: 'light',
          relation: 'behind_figure',
          crosses_face: true,
        },
      ],
    },
    type_system: [
      type('z8', 'first_name', 'name', 0.055),
      type('z9', 'surname', 'name', 0.04),
      type('z10', 'honorific', 'name', 0.16),
      type('z12', 'occasion', 'greeting', 0.032),
    ],
    colour_roles: {
      background: '#F4F5F5',
      title_fill: '#0B5563',
      title_outline: null,
      strip: '#0B5563',
      accents: [],
    },
  },
} as unknown as PosterAnalysis;

describe('figures and type hierarchy from the reference', () => {
  const template = templateFromReference(tribute, CLEAN_SIDE_PORTRAIT, {
    title: 'कुणाल\nपांचाळ',
    greeting: 'वाढदिवसाच्या हार्दिक शुभेच्छा!',
    senderName: 'भाजपा',
  });

  it("fills each of the reference's appearances with the person, at its size and treatment", () => {
    const figures = template.elements.filter((element) =>
      ['person', 'closeup', 'pose'].includes(element.kind),
    );
    expect(figures).toMatchObject([
      // The biggest appearance is the person's own photo, black and white like the reference.
      {
        kind: 'closeup',
        box: [0.3, 0.13, 0.65, 0.66],
        treatment: 'black_and_white',
        fit: 'fill',
      },
      // The other is a new pose, briefed from the reference's, without its glasses.
      {
        kind: 'pose',
        box: [0.54, 0.27, 0.7, 0.6],
        treatment: 'colour',
        fit: 'fill',
        attire: 'white shirt, holding a file',
      },
    ]);
    expect((figures[1] as { pose: string }).pose).toContain('walking');
    // The celebrated person is ours, so the reference's sender photo is not repeated.
    expect(template.elements.some((element) => element.kind === 'person')).toBe(
      false,
    );
    expect(template.plateLayout).toContain(
      'map silhouette, light in tone, at 20-80% across',
    );
  });

  it('sets the name over the reference zones: the first word small, the last in the biggest', () => {
    const parts = template.elements.filter(
      (element) => element.kind === 'text' && element.slot === 'title',
    );
    expect(parts).toMatchObject([
      {
        text: 'कुणाल',
        box: [0.52, expect.any(Number), 0.76, expect.any(Number)],
      },
      {
        text: 'पांचाळ',
        box: [0.5, 0.642, 0.8, 0.822],
        style: { font: 'heavy' },
      },
    ]);
  });

  it('puts a painted hero in the plate brief and the person where the sender stands', () => {
    // The Hanuman-like reference above has a deity: no figure of the person but the sender cutout.
    const deity = {
      ...analysis,
      zones: [
        ...(analysis as unknown as { zones: object[] }).zones,
        zone('z4', 'leader_primary', [0, 0.25, 0.62, 0.84]),
      ],
      design: {
        ...(analysis as unknown as { design: object }).design,
        hero: {
          subject: 'deity',
          appearances: 1,
          instances: [
            {
              zone_id: 'z4',
              treatment: 'illustrated',
              pose: 'other',
              scale: 'large',
              edge: 'hard_cutout',
              shot: 'distinct_photo',
              expression: 'devotional',
              gaze: 'at_viewer',
              attire: 'crown',
              integration: {
                glow: '#FF9922',
                cast_shadow: true,
                color_grade: null,
              },
            },
          ],
        },
        background: { layout: [] },
      },
    } as unknown as PosterAnalysis;
    const built = templateFromReference(deity, CLEAN_SIDE_PORTRAIT, texts);
    expect(built.plateLayout).toContain(
      'The hero, large and richly detailed, filling 0-62% across, 25-84% down, with a #FF9922 glow',
    );
    expect(
      built.elements.filter((element) => element.kind === 'person'),
    ).toMatchObject([{ box: [0.58, 0.68, 0.96, 1], fit: 'fill' }]);
  });
});

describe('sideOf', () => {
  it('names the side of a painted hero and the part of the width that stays free', () => {
    expect(sideOf([0, 0.25, 0.62, 0.84])).toBe(
      'The hero is on the LEFT side of the image. The right 38% of the width stays empty atmosphere for text: no part of the hero there.',
    );
    expect(sideOf([0.45, 0.1, 1, 0.9])).toContain('RIGHT side');
    expect(sideOf([0.2, 0.1, 0.8, 0.9])).toBe(
      'The hero is in the centre of the image.',
    );
  });
});
