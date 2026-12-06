import { z } from 'zod';

const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/);

/** [x1, y1, x2, y2] as fractions of the canvas width and height, origin top-left. */
const bbox = z
  .array(z.number().min(0).max(1))
  .length(4)
  .refine(
    ([x1, y1, x2, y2]) => x2 > x1 && y2 > y1,
    'bbox needs x2 > x1 and y2 > y1',
  )
  .describe(
    '[x1, y1, x2, y2] as fractions 0..1 of the canvas width and height, origin top-left',
  );

const V1_ZONE_ROLES = [
  'headline',
  'subheadline',
  'leader_primary',
  'leader_secondary',
  'leader_other',
  'crowd',
  'party_logo',
  'party_symbol',
  'event_details',
  'date_time',
  'venue',
  'slogan',
  'contact',
  'qr_code',
  'decor',
  'background',
  'frame_or_border',
  'other',
] as const;

interface Vocabulary {
  zoneRoles: readonly [string, ...string[]];
  textLanguages: readonly [string, ...string[]];
  posterTypes: readonly [string, ...string[]];
}

const zoneSchema = <V extends Vocabulary>(vocabulary: V) =>
  z.object({
    id: z.string().min(1).max(10).describe('z1, z2, ...'),
    role: z.enum(vocabulary.zoneRoles as V['zoneRoles']),
    bbox,
    z_order: z.int().min(0),
    text: z
      .object({
        content: z.string().nullable().describe('Exact printed text, or null'),
        language: z
          .enum(vocabulary.textLanguages as V['textLanguages'])
          .nullable(),
        lines: z.int().min(0),
        low_confidence: z.boolean(),
      })
      .nullable()
      .describe('null for zones without printed text'),
    typography: z
      .object({
        font_style: z.string(),
        size_class: z.enum(['xl', 'l', 'm', 's']),
        alignment: z.enum(['left', 'center', 'right', 'justified']),
        text_color: hex,
        effects: z.array(
          z.enum(['shadow', 'outline', 'gradient_fill', 'glow']),
        ),
      })
      .nullable()
      .describe('null for zones without printed text'),
    notes: z.string().nullable(),
  });

const analysisSchema = <V extends Vocabulary>(vocabulary: V) =>
  z.object({
    canvas: z.object({
      aspect_ratio: z.string().describe('e.g. 4:5, 9:16, 1:1, 16:9'),
      orientation: z.enum(['portrait', 'landscape', 'square']),
    }),
    tags: z.object({
      poster_type: z.enum(vocabulary.posterTypes as V['posterTypes']),
      languages: z.array(z.string()).min(1).describe('hi, en, ...'),
      mood: z.enum([
        'bold',
        'festive',
        'serious',
        'warm',
        'aggressive',
        'calm',
        'other',
      ]),
      overall_style: z
        .string()
        .describe('one sentence describing the design essence'),
    }),
    palette: z.object({
      dominant: z.array(hex).min(1),
      accent: z.array(hex),
      background_type: z.enum([
        'solid',
        'gradient',
        'photo',
        'pattern',
        'illustration',
      ]),
      gradient_direction: z
        .string()
        .nullable()
        .describe('e.g. top-to-bottom, radial, null'),
    }),
    zones: z.array(zoneSchema(vocabulary)).min(1),
    people: z.array(
      z.object({
        zone_id: z.string(),
        role: z.enum(['primary', 'secondary', 'other']),
        crop: z.enum(['face', 'bust', 'waist_up', 'full_body']),
        facing: z.enum(['toward_viewer', 'left', 'right', 'away']),
        relative_size: z.enum(['large', 'medium', 'small']),
        is_cutout_on_background: z.boolean(),
        position_note: z.string(),
      }),
    ),
    hierarchy: z
      .array(z.string())
      .describe('zone ids from most to least visually dominant'),
    reading_order: z
      .array(z.string())
      .describe('zone ids in the order a viewer reads them'),
    decor: z.array(
      z.object({
        type: z
          .string()
          .describe(
            'e.g. gradient burst, ribbon, flag motif, crowd silhouette, flowers, rays',
          ),
        bbox,
        color: hex,
      }),
    ),
    composition: z.object({
      layout_pattern: z.string(),
      balance: z.enum(['symmetric', 'asymmetric']),
      whitespace: z.enum(['tight', 'moderate', 'generous']),
      text_to_image_ratio: z.number().min(0).max(1),
      focal_point_bbox: bbox,
    }),
    quality: z.object({
      overall_confidence: z.number().min(0).max(1),
      needs_human_review: z.boolean(),
      review_reasons: z.array(z.string()),
    }),
  });
/** v1: the original poster-analysis schema. Never change it: v1 rows were produced with exactly this shape. */
export const posterAnalysisSchema = analysisSchema({
  zoneRoles: V1_ZONE_ROLES,
  textLanguages: ['hi', 'en', 'mixed'],
  posterTypes: [
    'rally',
    'campaign',
    'festival_greeting',
    'announcement',
    'manifesto',
    'other',
  ],
} as const);
export type PosterAnalysisV1 = z.infer<typeof posterAnalysisSchema>;

/** v2 adds the elements greeting posters are built from: the sender, a row of senior leaders, badges and quotes. */
export const ZONE_ROLES = [
  ...V1_ZONE_ROLES,
  'sender',
  'supporting_leaders',
  'badge',
  'quote',
] as const;

/** Occasions, so retrieval can ask for "birthday" rather than "festival_greeting". */
export const POSTER_TYPES = [
  'birthday',
  'jayanti_or_punyatithi',
  'festival_greeting',
  'foundation_day',
  'election_campaign',
  'rally',
  'achievement',
  'announcement',
  'manifesto',
  'condolence',
  'other',
] as const;

/** Layout archetypes seen across the library; a generator template exists (or will) for each. */
export const ARCHETYPES = [
  'duotone_closeup_with_cutout',
  'multi_pose_montage',
  'clean_side_portrait',
  'walking_on_road',
  'narrative_collage',
  'landmark_showcase',
  'single_portrait',
  'typographic',
  'other',
] as const;

const HERO_TREATMENTS = [
  'full_color',
  'black_and_white',
  'duotone',
  'sepia',
  'faded_ghost',
  'painted',
  'illustrated',
] as const;

const BACKGROUND_ELEMENTS = [
  'landmark',
  'map_silhouette',
  'crowd_silhouette',
  'road',
  'flags',
  'rays',
  'ink_splash',
  'smoke',
  'fire',
  'flowers',
  'city_skyline',
  'temple',
  'light_particles',
  'text_pattern',
  'ribbon',
] as const;

/** How a designer would rebuild the poster: the techniques, not the pixels. */
export const designRecipeSchema = z.object({
  archetype: z.enum(ARCHETYPES),
  hero: z.object({
    subject: z
      .enum(['politician', 'deity', 'symbol_or_object', 'none'])
      .describe('who or what the poster celebrates'),
    appearances: z
      .int()
      .min(0)
      .describe('how many times the main subject appears (poses, close-ups)'),
    instances: z.array(
      z.object({
        zone_id: z.string(),
        treatment: z.enum(HERO_TREATMENTS),
        pose: z.enum([
          'portrait',
          'namaste',
          'waving',
          'walking',
          'arms_crossed',
          'speaking',
          'looking_up',
          'profile',
          'other',
        ]),
        scale: z.enum(['giant_background', 'large', 'medium', 'small']),
        edge: z
          .enum([
            'hard_cutout',
            'soft_fade',
            'ink_or_brush_mask',
            'smoke',
            'frame',
          ])
          .describe('how the figure meets the background'),
      }),
    ),
  }),
  title: z
    .object({
      zone_id: z.string(),
      script: z.enum(['devanagari', 'latin', 'mixed']),
      style: z.enum([
        'brush_calligraphy',
        'display_heavy',
        'serif_classic',
        'grunge_textured',
        'metallic_3d',
        'signature_script',
        'sans_modern',
      ]),
      fill: z.enum(['solid', 'gradient', 'gold', 'texture', 'tricolour']),
      width_share: z
        .number()
        .min(0)
        .max(1)
        .describe('title width as a fraction of the canvas width'),
    })
    .nullable()
    .describe('the dominant name or occasion text; null when there is none'),
  background: z.object({
    base: z.enum([
      'paper_texture',
      'grunge',
      'solid_light',
      'solid_dark',
      'gradient',
      'photo_scene',
      'smoke_or_ink',
      'rays_or_bokeh',
    ]),
    tonality: z.enum([
      'monochrome',
      'duotone',
      'warm',
      'cool',
      'tricolour',
      'full_color',
    ]),
    elements: z.array(z.enum(BACKGROUND_ELEMENTS)),
    description: z
      .string()
      .describe('one sentence a background painter could follow'),
  }),
  addons: z.object({
    sender_strip: z
      .object({
        position: z.enum(['bottom', 'bottom_left', 'bottom_right', 'side']),
        has_photo: z.boolean(),
        has_designation: z.boolean(),
        has_contact: z.boolean(),
      })
      .nullable()
      .describe('the band naming who sends the greeting; null when absent'),
    supporting_leaders: z
      .object({
        count: z.int().min(1),
        shape: z.enum(['circle', 'square', 'cutout']),
        position: z.enum(['top', 'side', 'bottom']),
      })
      .nullable(),
    badges: z.array(
      z.object({
        kind: z.enum([
          'date',
          'ward_or_constituency',
          'occasion',
          'party_seal',
          'other',
        ]),
        text: z.string().nullable(),
      }),
    ),
    quote: z
      .object({
        kind: z.enum(['shloka', 'slogan', 'praise_lines', 'quotation']),
        zone_id: z.string(),
      })
      .nullable(),
    pillars_row: z
      .boolean()
      .describe('a row of icon + caption pillars (e.g. "Strong Leadership")'),
    social_handles: z.boolean(),
  }),
  attribution: z
    .object({
      designer_watermark: z
        .string()
        .nullable()
        .describe('studio name or handle printed on the poster'),
      has_phone_number: z.boolean(),
    })
    .describe('third-party marks; these posters are reference-only'),
  techniques: z
    .array(z.string())
    .min(1)
    .describe('ordered steps a designer would take to rebuild this style'),
});
export type DesignRecipe = z.infer<typeof designRecipeSchema>;

/** v2: v1's analysis plus Marathi, occasions, greeting-poster zones and the design recipe. */
export const posterAnalysisV2Schema = analysisSchema({
  zoneRoles: ZONE_ROLES,
  textLanguages: ['hi', 'mr', 'en', 'mixed'],
  posterTypes: POSTER_TYPES,
} as const).extend({ design: designRecipeSchema });
export type PosterAnalysisV2 = z.infer<typeof posterAnalysisV2Schema>;

const heroV2 = designRecipeSchema.shape.hero;
const backgroundV2 = designRecipeSchema.shape.background;
const bboxV3 = bbox;

/**
 * v3 recipe: v2 plus what the layered generator could not get from v2 — where background elements sit and how
 * dark they are relative to the people, whether each appearance is its own photo, the text as a type system,
 * colours by role, and the inputs a poster in this style needs.
 */
export const designRecipeV3Schema = designRecipeSchema.extend({
  hero: heroV2.extend({
    instances: z.array(
      heroV2.shape.instances.element.extend({
        shot: z
          .enum(['distinct_photo', 'same_photo_reused', 'unclear'])
          .describe(
            'whether this appearance is a different photo from the other appearances',
          ),
        expression: z.enum([
          'smiling',
          'serious',
          'joyful',
          'contemplative',
          'devotional',
          'other',
        ]),
        gaze: z.enum([
          'at_viewer',
          'left',
          'right',
          'up',
          'down',
          'eyes_closed',
        ]),
        attire: z
          .string()
          .describe(
            'e.g. "saffron turban and white kurta", "dark Nehru jacket"',
          ),
        integration: z.object({
          glow: hex
            .nullable()
            .describe(
              'colour of a halo or rim light around the figure, or null',
            ),
          cast_shadow: z.boolean(),
          color_grade: z
            .string()
            .nullable()
            .describe(
              'how the figure is toned to match the scene, e.g. "warm saffron cast", or null',
            ),
        }),
      }),
    ),
  }),
  background: backgroundV2.extend({
    layout: z
      .array(
        z.object({
          element: z.enum(BACKGROUND_ELEMENTS),
          bbox: bboxV3,
          tone: z.enum(['light', 'mid', 'dark']),
          relation: z
            .enum(['behind_figure', 'beside_figure', 'separate'])
            .describe('how it sits relative to the nearest person'),
          crosses_face: z
            .boolean()
            .describe('true when it passes behind or over any face'),
        }),
      )
      .describe(
        'each distinct background element with where it is and how strong it is',
      ),
  }),
  type_system: z
    .array(
      z.object({
        zone_id: z.string(),
        meaning: z.enum([
          'honorific',
          'first_name',
          'surname',
          'full_name',
          'designation',
          'organisation',
          'greeting',
          'occasion',
          'sender_label',
          'sender_name',
          'date',
          'shloka_or_quote',
          'slogan',
          'contact',
          'other',
        ]),
        block: z
          .string()
          .describe(
            'blocks read together share an id, e.g. "name" for honorific + first name + surname',
          ),
        line_height_share: z
          .number()
          .min(0)
          .max(1)
          .describe(
            'height of one line of this text as a fraction of the canvas height',
          ),
        fill: z.enum(['solid', 'gradient', 'gold', 'texture', 'tricolour']),
        outline: hex.nullable(),
        shadow: z.enum(['none', 'soft', 'hard', 'long']),
        depth_3d: z.boolean(),
      }),
    )
    .describe('every text zone by what it means, in reading order'),
  colour_roles: z.object({
    background: hex,
    title_fill: hex,
    title_outline: hex.nullable(),
    strip: hex.nullable(),
    accents: z.array(hex),
  }),
  requirements: z
    .object({
      main_person_photos: z
        .int()
        .min(0)
        .describe('distinct photos of the celebrated person the style needs'),
      sender_photos: z.int().min(0),
      supporting_leader_photos: z.int().min(0),
      logos: z.int().min(0),
      needs: z
        .array(
          z.enum([
            'first_name',
            'surname',
            'honorific',
            'designation',
            'organisation',
            'date',
            'occasion',
            'ward_or_constituency',
            'quote',
            'contact',
            'social_handles',
          ]),
        )
        .describe('texts a new poster in this style must be given'),
    })
    .describe('the inputs needed to make a new poster in this style'),
});
export type DesignRecipeV3 = z.infer<typeof designRecipeV3Schema>;

/** v3: v2's analysis with the v3 recipe. */
export const posterAnalysisV3Schema = analysisSchema({
  zoneRoles: ZONE_ROLES,
  textLanguages: ['hi', 'mr', 'en', 'mixed'],
  posterTypes: POSTER_TYPES,
} as const).extend({ design: designRecipeV3Schema });
export type PosterAnalysisV3 = z.infer<typeof posterAnalysisV3Schema>;

/** A stored analysis, from whichever version produced it. */
export type PosterAnalysis =
  PosterAnalysisV1 | PosterAnalysisV2 | PosterAnalysisV3;

/** The v3 recipe, when the analysis has one. */
export const designRecipeV3 = (
  analysis: PosterAnalysis,
): DesignRecipeV3 | null =>
  'design' in analysis && 'requirements' in analysis.design
    ? (analysis.design as DesignRecipeV3)
    : null;

/** The design recipe, when the analysis has one (v2 and later). */
export const designRecipe = (analysis: PosterAnalysis): DesignRecipe | null =>
  'design' in analysis ? analysis.design : null;

/** Leaders shown on the poster, from its zone roles. */
export const leaderCount = (analysis: PosterAnalysis): number =>
  analysis.zones.filter((zone) => zone.role.startsWith('leader_')).length;

/** One language code for retrieval filters: the only one, or `mixed`. */
export const primaryLanguage = (analysis: PosterAnalysis): string => {
  const languages = new Set(analysis.tags.languages);
  return languages.size === 1 ? [...languages][0] : 'mixed';
};
