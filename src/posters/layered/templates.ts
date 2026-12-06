import type { TextStyle } from './typesetter.js';

/** [x1, y1, x2, y2] as fractions of the canvas, origin top-left. */
export type Frac = readonly [number, number, number, number];

export interface LayeredTexts {
  title: string;
  /** The main person's designation, set under their name (the sender's own role is `senderRole`). */
  designation?: string;
  greeting: string;
  quote?: string;
  senderName: string;
  senderRole?: string;
}
export type TextSlot = keyof LayeredTexts;

/**
 * How a figure meets its box. `inside` (the default): the top `crop` of the cutout, shrunk to fit inside the box.
 * `fill`: the figure covers the box exactly, head at the top, its body cut where the box's proportions end, as a
 * reference's figure fills the zone measured around it.
 */
export type FigureFit = 'inside' | 'fill';

/** One layer of a template, stacked in order over the plate. */
export type TemplateElement =
  /** A band of colour (a name strip): solid from `box` down, fading in over `fade` of its height above. */
  | {
      kind: 'band';
      box: Frac;
      color: string;
      opacity: number;
      fade: number;
      rules?: string[];
    }
  /**
   * The person, head down to `crop` of their cutout, bottom-aligned and centred in `box`, optionally with a soft
   * halo (`glow`) and a cast shadow (`shadow`) in those colours.
   */
  | {
      kind: 'person';
      box: Frac;
      crop: number;
      glow?: string;
      shadow?: string;
      fit?: FigureFit;
      /** Fades out over this share of its lower height (a figure the reference softens into the scene). */
      fade?: number;
    }
  /**
   * The same person as a giant close-up: head and shoulders (`crop` of the cutout), toned and faded out toward
   * the bottom over `fade` of its height.
   */
  | {
      kind: 'closeup';
      box: Frac;
      crop: number;
      treatment: 'black_and_white' | 'duotone';
      tint?: string;
      fade: number;
      opacity: number;
      fit?: FigureFit;
    }
  /**
   * A senior leader's own photo on its plain light backdrop, placed untouched: multiplied into the paper so the
   * backdrop drops out, fitted in `box` (top-aligned, centred), and faded out over the lower `fade` of its height
   * and the outer `sideFade` of its width on each side.
   */
  | { kind: 'portrait'; box: Frac; fade: number; sideFade?: number }
  /**
   * A new pose of the person, generated from their own photo on a green screen and face-checked: `pose` and
   * `attire` brief the image model; the top `crop` is fitted in `box`, anchored at its top or bottom, in colour or
   * black and white, faded out over the lower `fade` of its height.
   */
  | {
      kind: 'pose';
      box: Frac;
      pose: string;
      attire: string;
      crop: number;
      anchor: 'top' | 'bottom';
      treatment: 'colour' | 'black_and_white';
      opacity: number;
      fade: number;
      fit?: FigureFit;
    }
  /** A soft patch of the plate's paper colour over `box`, so a text column stays clean whatever the model painted. */
  | { kind: 'clear'; box: Frac }
  /**
   * Round portraits of senior leaders in a row, from their own photos, never generated. With `share` [i, n], this
   * row holds the i-th of n even shares of the leaders (a reference with leader groups in two corners).
   */
  | {
      kind: 'leaders';
      box: Frac;
      ring: string;
      align: 'left' | 'center' | 'right';
      share?: readonly [number, number];
    }
  /** The party logo on a disc. */
  | { kind: 'logo'; box: Frac; ring: string }
  /** A text slot set in `box`; `text`, when given, is the part of the slot's text this element sets. */
  | {
      kind: 'text';
      slot: TextSlot;
      box: Frac;
      style: TextStyle;
      text?: string;
    };

export interface LayeredTemplate {
  /** The archetype this template rebuilds (see ARCHETYPES in the poster-analysis schema). */
  archetype: string;
  width: number;
  height: number;
  elements: TemplateElement[];
  /**
   * Darkest level (0..255) the plate may keep: its tones are compressed above this, so a light layout stays light
   * whatever the model paints (e.g. a dark map behind a black-and-white close-up).
   */
  plateFloor?: number;
  /** Plain-language layout for the background painter. */
  plateLayout: string;
}

const darkShadow = { color: '#000000', blur: 6, dx: 0, dy: 4, opacity: 0.85 };
const softShadow = { color: '#3A1A00', blur: 5, dx: 0, dy: 3, opacity: 0.45 };

/**
 * clean_side_portrait, as in devotional festival greetings: the deity or hero on the left, verse, brush title and
 * greeting stacked on the right, and a sender strip (party logo, name, designation, sender photo) at the bottom,
 * above the compliance label.
 */
export const CLEAN_SIDE_PORTRAIT: LayeredTemplate = {
  archetype: 'clean_side_portrait',
  width: 1080,
  height: 1350,
  elements: [
    {
      kind: 'band',
      box: [0, 0.755, 1, 0.9],
      color: '#140602',
      opacity: 0.9,
      fade: 0.35,
      rules: ['#FF9933', '#138808'],
    },
    { kind: 'person', box: [0.6, 0.56, 0.99, 0.9], crop: 0.6 },
    { kind: 'logo', box: [0.035, 0.77, 0.165, 0.885], ring: '#FF9933' },
    {
      kind: 'leaders',
      box: [0.56, 0.02, 0.98, 0.11],
      ring: '#FF9933',
      align: 'right',
    },
    {
      kind: 'text',
      slot: 'quote',
      box: [0.52, 0.12, 0.98, 0.195],
      style: {
        font: 'hand',
        fill: '#FFFFFF',
        wrap: 'none',
        shadow: darkShadow,
      },
    },
    {
      kind: 'text',
      slot: 'title',
      box: [0.53, 0.2, 0.98, 0.44],
      style: {
        font: 'brush',
        fill: { from: '#FFF200', to: '#FFFFFF' },
        stroke: { color: '#7A1500', width: 7 },
        shadow: { ...darkShadow, blur: 12, dy: 10, opacity: 0.95 },
        grunge: 0.35,
      },
    },
    {
      kind: 'text',
      slot: 'greeting',
      box: [0.58, 0.445, 0.96, 0.535],
      style: { font: 'sans', fill: '#FFFFFF', shadow: darkShadow },
    },
    {
      kind: 'text',
      slot: 'senderName',
      box: [0.185, 0.765, 0.6, 0.84],
      style: {
        font: 'hand',
        fill: '#FFFFFF',
        align: 'left',
        shadow: darkShadow,
      },
    },
    {
      kind: 'text',
      slot: 'senderRole',
      box: [0.185, 0.84, 0.6, 0.885],
      style: {
        font: 'sans',
        fill: '#FFD600',
        align: 'left',
        shadow: darkShadow,
      },
    },
  ],
  plateLayout: `Composition for a 4:5 portrait poster:
- Left 58% of the width, from near the top down to about 76% of the height: the hero, large, richly detailed,
  full colour, grounded by a dark shadow below.
- Right 42%, top to 55% of the height: only soft atmosphere (smoke, glow, dark bokeh) with no objects, for text.
- Bottom quarter: a deep dark vignette with no objects, for a name strip.`,
};

/**
 * duotone_closeup_with_cutout, as in birthday tributes: senior leaders in a row at the top, a giant black-and-white
 * close-up of the person fading into a light paper background, the same person in full colour standing in front,
 * their name and the greeting large at the lower left, and a party strip at the bottom.
 */
export const DUOTONE_CLOSEUP_WITH_CUTOUT: LayeredTemplate = {
  archetype: 'duotone_closeup_with_cutout',
  width: 1080,
  height: 1350,
  // A safety floor only: the plate is matched to the reference's measured lightness first.
  plateFloor: 60,
  elements: [
    {
      kind: 'closeup',
      box: [0.0, 0.11, 0.72, 0.7],
      crop: 0.36,
      treatment: 'black_and_white',
      fade: 0.5,
      opacity: 0.95,
    },
    {
      kind: 'band',
      box: [0, 0.835, 1, 0.9],
      color: '#E8650A',
      opacity: 1,
      fade: 0,
      rules: ['#FFFFFF', '#138808'],
    },
    {
      kind: 'person',
      box: [0.52, 0.3, 0.99, 0.9],
      crop: 0.86,
      glow: '#FFFFFF',
      shadow: '#3A2A1A',
    },
    {
      kind: 'leaders',
      box: [0.03, 0.02, 0.5, 0.125],
      ring: '#FF9933',
      align: 'left',
    },
    { kind: 'logo', box: [0.85, 0.02, 0.975, 0.125], ring: '#FF9933' },
    {
      kind: 'text',
      slot: 'quote',
      box: [0.52, 0.025, 0.83, 0.12],
      style: { font: 'sans', fill: '#5A2A0A', align: 'right', wrap: 'none' },
    },
    {
      kind: 'text',
      slot: 'title',
      box: [0.03, 0.62, 0.56, 0.735],
      style: {
        font: 'serif',
        fill: { from: '#FF9A1A', to: '#D9480F' },
        stroke: { color: '#5A1A00', width: 4 },
        shadow: { ...softShadow, blur: 4, dx: 4, dy: 7, opacity: 0.6 },
        align: 'left',
        wrap: 'none',
      },
    },
    {
      kind: 'text',
      slot: 'designation',
      box: [0.035, 0.738, 0.5, 0.776],
      style: { font: 'sans', fill: '#5A2A0A', align: 'left', wrap: 'none' },
    },
    {
      kind: 'text',
      slot: 'greeting',
      box: [0.03, 0.78, 0.56, 0.83],
      style: { font: 'sans', fill: '#0F4C3A', align: 'left', wrap: 'none' },
    },
    {
      kind: 'text',
      slot: 'senderName',
      box: [0.04, 0.845, 0.5, 0.893],
      style: {
        font: 'sans',
        fill: '#FFFFFF',
        align: 'left',
        wrap: 'none',
        shadow: softShadow,
      },
    },
  ],
  plateLayout: `Composition for a 4:5 portrait poster. There are no people in this image: they are added later.
- A light, airy background over the whole canvas, brightest in the upper two-thirds.
- Upper-left and centre: soft, pale ink-wash shapes and splashes in warm grey with a little saffron and green,
  very low contrast: nothing darker than a light grey, no solid dark masses, no map or silhouette filled in dark,
  so a black-and-white portrait printed over them stays readable.
- Lower-left quarter: calm and light, for large dark lettering.
- Bottom 10%: plain, for a coloured strip.`,
};

/**
 * leader_tribute, as in birthday greetings to a senior leader: the leader's own photo large in the upper left,
 * their designation, name and the greeting stacked below it, and the sender (cutout, name, role) on a party strip
 * at the bottom right. Used whenever a hero photo is supplied; the leader's photo is never generated or edited.
 */
export const LEADER_TRIBUTE: LayeredTemplate = {
  archetype: 'leader_tribute',
  width: 1080,
  height: 1350,
  plateFloor: 60,
  elements: [
    {
      kind: 'portrait',
      box: [0.04, 0.05, 0.74, 0.64],
      fade: 0.3,
      sideFade: 0.14,
    },
    {
      kind: 'band',
      box: [0, 0.835, 1, 0.9],
      color: '#E8650A',
      opacity: 1,
      fade: 0,
      rules: ['#FFFFFF', '#138808'],
    },
    {
      kind: 'person',
      box: [0.6, 0.5, 0.99, 0.9],
      crop: 0.62,
      glow: '#FFFFFF',
      shadow: '#3A2A1A',
    },
    { kind: 'logo', box: [0.85, 0.02, 0.975, 0.125], ring: '#FF9933' },
    {
      kind: 'text',
      slot: 'quote',
      box: [0.68, 0.16, 0.98, 0.3],
      style: { font: 'hand', fill: '#5A2A0A', align: 'right' },
    },
    {
      kind: 'text',
      slot: 'designation',
      box: [0.04, 0.6, 0.58, 0.64],
      style: { font: 'sans', fill: '#5A2A0A', align: 'left', wrap: 'none' },
    },
    {
      kind: 'text',
      slot: 'title',
      box: [0.03, 0.64, 0.6, 0.755],
      style: {
        font: 'serif',
        fill: { from: '#FF9A1A', to: '#D9480F' },
        stroke: { color: '#5A1A00', width: 4 },
        shadow: { ...softShadow, blur: 4, dx: 4, dy: 7, opacity: 0.6 },
        align: 'left',
        wrap: 'none',
      },
    },
    {
      kind: 'text',
      slot: 'greeting',
      box: [0.04, 0.76, 0.58, 0.825],
      style: { font: 'sans', fill: '#0F4C3A', align: 'left', wrap: 'none' },
    },
    {
      kind: 'text',
      slot: 'senderName',
      box: [0.04, 0.838, 0.56, 0.872],
      style: {
        font: 'sans',
        fill: '#FFFFFF',
        align: 'left',
        wrap: 'none',
        shadow: softShadow,
      },
    },
    {
      kind: 'text',
      slot: 'senderRole',
      box: [0.04, 0.872, 0.56, 0.897],
      style: { font: 'sans', fill: '#FFF3D6', align: 'left', wrap: 'none' },
    },
  ],
  plateLayout: `Composition for a 4:5 portrait poster. There are no people in this image: they are added later.
- A light, warm paper background over the whole canvas, brightest and calmest across the upper-left two-thirds,
  where a portrait photo will be printed: no shapes, maps or silhouettes there.
- Right side and upper right: soft saffron and green watercolour brush strokes and a faint tricolour wave, low
  contrast.
- Lower-left quarter: calm and light, for large dark lettering.
- Bottom 10%: plain, for a coloured strip.`,
};

/**
 * multi_pose_montage, as in leader profile posters: the same person several times in different poses and outfits,
 * a faded black-and-white profile behind, a large hopeful close-up, a smiling waist-up and a namaste in front, with
 * quote, designation and name in a column on the right and a party strip at the bottom.
 */
export const MULTI_POSE_MONTAGE: LayeredTemplate = {
  archetype: 'multi_pose_montage',
  width: 1080,
  height: 1350,
  plateFloor: 60,
  elements: [
    { kind: 'clear', box: [0.68, 0.0, 1.0, 0.62] },
    {
      kind: 'pose',
      box: [0.0, 0.02, 0.48, 0.36],
      pose: 'head and shoulders, face turned a little to the right with both eyes visible, thoughtful, calm',
      attire: 'a dark Nehru jacket over a white kurta',
      crop: 0.5,
      anchor: 'top',
      treatment: 'black_and_white',
      opacity: 0.6,
      fade: 0.45,
    },
    {
      kind: 'pose',
      box: [0.24, 0.04, 0.74, 0.62],
      pose: 'head and shoulders, face turned slightly up and to the right, confident and hopeful, looking into the distance',
      attire: 'a charcoal Nehru jacket over a crisp white kurta',
      crop: 0.55,
      anchor: 'top',
      treatment: 'colour',
      opacity: 1,
      fade: 0.3,
    },
    {
      kind: 'pose',
      box: [0.0, 0.3, 0.46, 0.7],
      pose: 'waist-up, body angled slightly, facing the camera with a warm broad smile',
      attire: 'a beige Nehru jacket over a white kurta',
      crop: 0.6,
      anchor: 'bottom',
      treatment: 'colour',
      opacity: 1,
      fade: 0.25,
    },
    {
      kind: 'pose',
      box: [0.22, 0.5, 0.74, 0.9],
      pose: 'waist-up, facing the camera, palms joined in namaste at the chest, gentle smile',
      attire: 'a white kurta with a saffron stole around the neck',
      crop: 0.7,
      anchor: 'bottom',
      treatment: 'colour',
      opacity: 1,
      fade: 0.1,
    },
    {
      kind: 'band',
      box: [0, 0.86, 1, 0.9],
      color: '#E8650A',
      opacity: 1,
      fade: 0,
      rules: ['#FFFFFF', '#138808'],
    },
    {
      kind: 'text',
      slot: 'quote',
      box: [0.74, 0.05, 0.98, 0.25],
      style: { font: 'sans', fill: '#3A2A1A', align: 'left' },
    },
    {
      kind: 'text',
      slot: 'designation',
      box: [0.75, 0.3, 0.98, 0.34],
      style: { font: 'sans', fill: '#5A2A0A', align: 'left' },
    },
    {
      kind: 'text',
      slot: 'title',
      box: [0.75, 0.34, 0.98, 0.5],
      style: {
        font: 'serif',
        fill: { from: '#FF9A1A', to: '#D9480F' },
        stroke: { color: '#5A1A00', width: 3 },
        shadow: { ...softShadow, blur: 4, dx: 3, dy: 5, opacity: 0.5 },
        align: 'left',
      },
    },
    {
      kind: 'text',
      slot: 'greeting',
      box: [0.75, 0.51, 0.98, 0.57],
      style: { font: 'sans', fill: '#0F4C3A', align: 'left' },
    },
    { kind: 'logo', box: [0.8, 0.64, 0.95, 0.76], ring: '#FF9933' },
    {
      kind: 'text',
      slot: 'senderName',
      box: [0.04, 0.863, 0.96, 0.897],
      style: {
        font: 'sans',
        fill: '#FFFFFF',
        wrap: 'none',
        shadow: softShadow,
      },
    },
  ],
  plateLayout: `Composition for a 4:5 portrait poster. There are no people in this image: they are added later.
- A bright, clean white-to-ivory background over the whole canvas.
- Behind the upper-left and centre: bold diagonal saffron and green watercolour brush strokes (an Indian tricolour
  feel), and a navy Ashoka-chakra-like wheel motif small at the centre right.
- Right side, lower half: a faint, misty silhouette of a domed heritage government building, low contrast.
- Right column top to middle: plain and light, for dark text.
- Bottom 15%: plain white, for a coloured strip.`,
};

export const LAYERED_TEMPLATES = {
  multi_pose_montage: MULTI_POSE_MONTAGE,
  clean_side_portrait: CLEAN_SIDE_PORTRAIT,
  duotone_closeup_with_cutout: DUOTONE_CLOSEUP_WITH_CUTOUT,
} as const;
export type LayeredArchetype = keyof typeof LAYERED_TEMPLATES;

export const toBox = (frac: Frac, width: number, height: number) => ({
  left: Math.round(frac[0] * width),
  top: Math.round(frac[1] * height),
  width: Math.round((frac[2] - frac[0]) * width),
  height: Math.round((frac[3] - frac[1]) * height),
});

/** The box a template gives a text slot, for tests and checks. */
export const textBox = (template: LayeredTemplate, slot: TextSlot): Frac => {
  const element = template.elements.find(
    (candidate) => candidate.kind === 'text' && candidate.slot === slot,
  );
  if (!element) throw new Error(`${template.archetype} has no ${slot} slot`);
  return element.box;
};
