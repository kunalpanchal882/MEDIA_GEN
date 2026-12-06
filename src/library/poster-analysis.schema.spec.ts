import {
  designRecipe,
  designRecipeV3,
  leaderCount,
  posterAnalysisSchema,
  posterAnalysisV2Schema,
  posterAnalysisV3Schema,
  primaryLanguage,
  type PosterAnalysis,
} from './poster-analysis.schema.js';

const zone = (id: string, role: string, bbox: number[], content?: string) => ({
  id,
  role,
  bbox,
  z_order: 1,
  text: content
    ? { content, language: 'hi', lines: 1, low_confidence: false }
    : null,
  typography: content
    ? {
        font_style: 'heavy devanagari sans',
        size_class: 'xl',
        alignment: 'center',
        text_color: '#FFFFFF',
        effects: ['shadow'],
      }
    : null,
  notes: null,
});

const analysis = {
  canvas: { aspect_ratio: '4:5', orientation: 'portrait' },
  tags: {
    poster_type: 'rally',
    languages: ['hi', 'en'],
    mood: 'bold',
    overall_style:
      'Saffron gradient with a large leader cutout and heavy headline.',
  },
  palette: {
    dominant: ['#FF9933', '#FFFFFF'],
    accent: ['#138808'],
    background_type: 'gradient',
    gradient_direction: 'top-to-bottom',
  },
  zones: [
    zone('z1', 'headline', [0.1, 0.05, 0.9, 0.2], 'विशाल जनसभा'),
    zone('z2', 'leader_primary', [0.3, 0.25, 0.9, 0.85]),
    zone('z3', 'leader_other', [0.05, 0.6, 0.25, 0.85]),
  ],
  people: [
    {
      zone_id: 'z2',
      role: 'primary',
      crop: 'waist_up',
      facing: 'toward_viewer',
      relative_size: 'large',
      is_cutout_on_background: true,
      position_note: 'center-right',
    },
  ],
  hierarchy: ['z2', 'z1', 'z3'],
  reading_order: ['z1', 'z2', 'z3'],
  decor: [{ type: 'rays', bbox: [0, 0, 1, 0.5], color: '#FFD700' }],
  composition: {
    layout_pattern: 'central hero with headline on top',
    balance: 'asymmetric',
    whitespace: 'tight',
    text_to_image_ratio: 0.2,
    focal_point_bbox: [0.3, 0.25, 0.9, 0.85],
  },
  quality: {
    overall_confidence: 0.9,
    needs_human_review: false,
    review_reasons: [],
  },
};

describe('posterAnalysisSchema', () => {
  it('accepts a complete analysis and derives the retrieval fields', () => {
    const parsed: PosterAnalysis = posterAnalysisSchema.parse(analysis);
    expect(leaderCount(parsed)).toBe(2);
    expect(primaryLanguage(parsed)).toBe('mixed');
    expect(
      primaryLanguage({
        ...parsed,
        tags: { ...parsed.tags, languages: ['hi'] },
      }),
    ).toBe('hi');
  });

  it('rejects pixel or inverted boxes and unknown roles', () => {
    const withZone = (bad: object) => ({
      ...analysis,
      zones: [{ ...analysis.zones[0], ...bad }],
    });
    expect(
      posterAnalysisSchema.safeParse(withZone({ bbox: [10, 20, 300, 400] }))
        .success,
    ).toBe(false);
    expect(
      posterAnalysisSchema.safeParse(withZone({ bbox: [0.5, 0.1, 0.2, 0.3] }))
        .success,
    ).toBe(false);
    expect(
      posterAnalysisSchema.safeParse(withZone({ role: 'banner' })).success,
    ).toBe(false);
  });
});

const recipe = {
  archetype: 'duotone_closeup_with_cutout',
  hero: {
    subject: 'politician',
    appearances: 2,
    instances: [
      {
        zone_id: 'z2',
        treatment: 'black_and_white',
        pose: 'portrait',
        scale: 'giant_background',
        edge: 'ink_or_brush_mask',
      },
      {
        zone_id: 'z3',
        treatment: 'full_color',
        pose: 'walking',
        scale: 'large',
        edge: 'hard_cutout',
      },
    ],
  },
  title: {
    zone_id: 'z1',
    script: 'devanagari',
    style: 'brush_calligraphy',
    fill: 'solid',
    width_share: 0.6,
  },
  background: {
    base: 'paper_texture',
    tonality: 'monochrome',
    elements: ['ink_splash', 'map_silhouette'],
    description:
      'Off-white paper with grey ink splashes and a faint state map.',
  },
  addons: {
    sender_strip: {
      position: 'bottom',
      has_photo: true,
      has_designation: true,
      has_contact: false,
    },
    supporting_leaders: { count: 13, shape: 'square', position: 'top' },
    badges: [{ kind: 'date', text: '०६ एप्रिल' }],
    quote: null,
    pillars_row: false,
    social_handles: false,
  },
  attribution: { designer_watermark: 'Studio', has_phone_number: true },
  techniques: ['Paper texture base', 'Black-and-white close-up, faded edges'],
};

const birthday = {
  ...analysis,
  tags: { ...analysis.tags, poster_type: 'birthday', languages: ['mr'] },
  zones: [
    {
      ...analysis.zones[0],
      text: { ...analysis.zones[0].text!, language: 'mr' },
    },
    ...analysis.zones.slice(1),
    zone('z4', 'sender', [0, 0.85, 0.4, 1], 'ओंकार पाटील'),
  ],
  design: recipe,
};

describe('posterAnalysisV2Schema', () => {
  it('accepts occasions, Marathi, greeting zones and the design recipe', () => {
    const parsed: PosterAnalysis = posterAnalysisV2Schema.parse(birthday);
    expect(designRecipe(parsed)?.archetype).toBe('duotone_closeup_with_cutout');
    expect(primaryLanguage(parsed)).toBe('mr');
    expect(leaderCount(parsed)).toBe(2);
  });

  it('requires the recipe', () => {
    const { design: _, ...withoutRecipe } = birthday;
    expect(posterAnalysisV2Schema.safeParse(withoutRecipe).success).toBe(false);
  });

  it('leaves v1 unchanged', () => {
    expect(posterAnalysisSchema.safeParse(birthday).success).toBe(false);
    expect(designRecipe(posterAnalysisSchema.parse(analysis))).toBeNull();
  });
});

const v3 = {
  ...birthday,
  design: {
    ...recipe,
    hero: {
      ...recipe.hero,
      instances: recipe.hero.instances.map((instance, index) => ({
        ...instance,
        shot: 'distinct_photo',
        expression: index ? 'smiling' : 'serious',
        gaze: 'at_viewer',
        attire: index ? 'white kurta' : 'saffron turban',
        integration: { glow: null, cast_shadow: false, color_grade: null },
      })),
    },
    background: {
      ...recipe.background,
      layout: [
        {
          element: 'map_silhouette',
          bbox: [0.3, 0.2, 0.9, 0.6],
          tone: 'light',
          relation: 'behind_figure',
          crosses_face: false,
        },
      ],
    },
    type_system: [
      {
        zone_id: 'z1',
        meaning: 'first_name',
        block: 'name',
        line_height_share: 0.08,
        fill: 'gradient',
        outline: '#5A1A00',
        shadow: 'soft',
        depth_3d: false,
      },
    ],
    colour_roles: {
      background: '#F4EFE6',
      title_fill: '#E8650A',
      title_outline: null,
      strip: '#E8650A',
      accents: ['#138808'],
    },
    requirements: {
      main_person_photos: 2,
      sender_photos: 1,
      supporting_leader_photos: 13,
      logos: 1,
      needs: ['first_name', 'surname', 'designation'],
    },
  },
};

describe('posterAnalysisV3Schema', () => {
  it('accepts placement, shots, the type system and requirements', () => {
    const parsed = posterAnalysisV3Schema.parse(v3);
    expect(designRecipeV3(parsed)?.requirements.main_person_photos).toBe(2);
    expect(designRecipe(parsed)?.archetype).toBe('duotone_closeup_with_cutout');
  });

  it('rejects a v2 recipe, and v2 analyses have no v3 recipe', () => {
    expect(posterAnalysisV3Schema.safeParse(birthday).success).toBe(false);
    expect(designRecipeV3(posterAnalysisV2Schema.parse(birthday))).toBeNull();
  });
});
