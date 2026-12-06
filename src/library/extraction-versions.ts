import type { z } from 'zod';
import {
  posterAnalysisSchema,
  posterAnalysisV2Schema,
  posterAnalysisV3Schema,
  type PosterAnalysis,
} from './poster-analysis.schema.js';

interface ExtractionVersionDefinition {
  /** The structured-output schema the model fills; each version can widen it, so it travels with the prompt. */
  schema: z.ZodType<PosterAnalysis>;
  instructions: string;
}

/** v2: a designer reverse-engineering the poster into a rebuildable recipe. */
const V2_INSTRUCTIONS = `You are a senior Indian political-poster designer reverse-engineering a reference poster.
Fill the schema twice over: first what is on the poster (canvas, tags, palette, zones, people, hierarchy,
reading order, decor, composition, quality), then how a designer would rebuild its style ("design").
The recipe is used to make new, original posters in the same style; it must describe techniques, never copy
the poster.

Coordinates
- Every bbox is [x1, y1, x2, y2] as fractions 0..1 of the canvas, origin top-left, x2 > x1 and y2 > y1.

Zones
- Make every distinct text block its own zone, even small ones (designations, phone numbers, handles, watermarks).
- leader_primary is the person the poster celebrates or features most. When that person appears more than once
  (a giant faded close-up and a full-body cutout, or several poses), give each appearance its own leader zone:
  the largest or most prominent one is leader_primary, the others leader_secondary.
- Other politicians are leader_other.
- sender is the local worker or office-bearer who sends the greeting: their photo and their name/designation
  block, usually in a strip at the bottom.
- supporting_leaders is a row or group of small portraits of senior leaders (circles or squares).
- badge is a small self-contained mark: a date ("०६ एप्रिल"), a ward number, an occasion seal.
- quote is a shloka, slogan, praise lines or a quotation.
- A designer watermark or studio credit is "other" with the text recorded.

Text
- Copy printed text exactly, in its own script. Language codes: hi (Hindi), mr (Marathi), en, mixed.
  Marathi and Hindi share Devanagari: decide from the words (e.g. "शुभेच्छा", "आपणास", "वाढदिवसाच्या" are Marathi;
  "शुभकामनाएं", "जन्मदिवस" are Hindi).
- tags.languages lists each language used, e.g. ["mr"] or ["hi", "en"].
- font_style names the lettering, e.g. "brush calligraphy devanagari", "heavy display devanagari",
  "script latin", "condensed sans latin".

Tags
- poster_type is the occasion: birthday (वाढदिवस, जन्मदिन, Happy Birthday), jayanti_or_punyatithi, festival_greeting
  (Ram Navami, Diwali…), foundation_day (स्थापना दिवस), election_campaign (ward/constituency, निवडणूक), rally,
  achievement (development works, anniversaries of a government), announcement, manifesto, condolence, other.

design (the recipe)
- archetype, choosing the closest:
  duotone_closeup_with_cutout: a giant faded, black-and-white, duotone or sepia close-up behind a full-colour
    cutout of the same person;
  multi_pose_montage: the same person in three or more poses blended together;
  clean_side_portrait: light or paper background, one large cutout on one side, title on the other;
  walking_on_road: a full-body figure walking toward the viewer on a road or path;
  narrative_collage: many scenes, people or objects telling a story;
  landmark_showcase: the figure beside a monument or building that anchors the scene;
  single_portrait: one portrait and text with none of the above;
  typographic: text is the hero, no person.
- hero.instances: one entry per appearance of the main subject, with its zone id, treatment, pose, scale and how
  its edge meets the background.
- title: the dominant name or occasion lettering. width_share is its width over the canvas width.
- background.description: one sentence a background painter could follow with no people and no text in it.
- addons: record the sender strip, supporting leaders, badges, quote, a row of icon pillars and social handles
  exactly as present; null or false when absent.
- attribution: the designer studio or handle printed on the poster, and whether a phone number is printed.
- techniques: 4 to 8 ordered steps a designer would take to rebuild the style, specific enough to follow
  (e.g. "convert the close-up to black-and-white and fade its lower edge into the paper texture").

Quality
- overall_confidence is your confidence in the whole analysis.
- Set needs_human_review when text is unreadable, boxes overlap heavily, or you are unsure about a zone or
  the archetype, and say why in review_reasons.`;

/** v3 asks for everything v2 does, then for the placement, shot, type and input details the generator needs. */
const V3_INSTRUCTIONS = `${V2_INSTRUCTIONS}

v3 additions to "design"
- hero.instances: for each appearance also give shot (distinct_photo when it is visibly a different photo from the
  other appearances: other clothes, pose, angle or expression; same_photo_reused when it is the same picture again),
  expression, gaze, attire, and integration (the colour of any halo or rim light, whether it casts a shadow, and any
  colour grading that matches it to the scene).
- background.layout: every distinct background element (map, temple, landmark, ink splash, smoke, flags, rays...)
  with its bbox, its tone (light, mid or dark against the rest of the background), how it sits relative to the
  nearest person (behind_figure, beside_figure, separate), and crosses_face = true if it passes behind or over any
  face.
- type_system: one entry per text zone, in reading order. meaning says what the text is (split a name into honorific,
  first_name and surname when they are set as separate lines or sizes; otherwise full_name). Give texts that read
  together the same block id (e.g. "name", "greeting", "sender"). line_height_share is the height of one line of
  that text over the canvas height. Record its fill, outline colour (or null), shadow and whether it has 3D depth.
- colour_roles: the background colour, the title fill, the title outline (or null), the strip colour (or null) and
  the accents, all as hex.
- requirements: what someone needs to supply to make a new poster in this style: how many distinct photos of the
  celebrated person (count distinct shots, not appearances), sender photos, supporting-leader photos and logos, and
  which texts (first_name, surname, honorific, designation, organisation, date, occasion, ward_or_constituency,
  quote, contact, social_handles).`;

/**
 * Every poster-analysis prompt ever used, by version. A published version never changes: its rows in
 * `design_extractions` were produced by exactly this text. To change the prompt, add a version, run it over the
 * library (`POST /library/extractions`), compare (`GET /library/extractions/versions`), then make it active with
 * `EXTRACTION_VERSION`.
 */
export const EXTRACTION_VERSIONS = {
  v1: {
    schema: posterAnalysisSchema,
    instructions: `Analyse this poster and fill this schema.

{
  "canvas": {
    "aspect_ratio": "e.g. 4:5, 9:16, 1:1, 16:9",
    "orientation": "portrait | landscape | square"
  },
  "tags": {
    "poster_type": "rally | campaign | festival_greeting | announcement | manifesto | other",
    "languages": ["hi", "en", "..."],
    "mood": "bold | festive | serious | warm | aggressive | calm | other",
    "overall_style": "one sentence describing the design essence"
  },
  "palette": {
    "dominant": ["#hex", "#hex", "#hex"],
    "accent": ["#hex"],
    "background_type": "solid | gradient | photo | pattern | illustration",
    "gradient_direction": "e.g. top-to-bottom, radial, null"
  },
  "zones": [
    {
      "id": "z1",
      "role": "headline | subheadline | leader_primary | leader_secondary | leader_other | crowd | party_logo | party_symbol | event_details | date_time | venue | slogan | contact | qr_code | decor | background | frame_or_border | other",
      "bbox": [x1, y1, x2, y2],
      "z_order": 1,
      "text": {
        "content": "exact printed text or null",
        "language": "hi | en | mixed | null",
        "lines": 1,
        "low_confidence": false
      },
      "typography": {
        "font_style": "e.g. heavy devanagari sans, condensed english serif, hand-lettered",
        "size_class": "xl | l | m | s",
        "alignment": "left | center | right | justified",
        "text_color": "#hex",
        "effects": ["shadow", "outline", "gradient_fill", "glow"]
      },
      "notes": "short note on style, or null"
    }
  ],
  "people": [
    {
      "zone_id": "z2",
      "role": "primary | secondary | other",
      "crop": "face | bust | waist_up | full_body",
      "facing": "toward_viewer | left | right | away",
      "relative_size": "large | medium | small",
      "is_cutout_on_background": true,
      "position_note": "e.g. center-right, overlapping headline"
    }
  ],
  "hierarchy": ["zone ids from most to least visually dominant"],
  "reading_order": ["zone ids in the order a viewer reads them"],
  "decor": [
    {
      "type": "e.g. gradient burst, ribbon, flag motif, crowd silhouette, flowers, rays",
      "bbox": [x1, y1, x2, y2],
      "color": "#hex"
    }
  ],
  "composition": {
    "layout_pattern": "e.g. central hero with headline on top, split left-right, stacked bands",
    "balance": "symmetric | asymmetric",
    "whitespace": "tight | moderate | generous",
    "text_to_image_ratio": 0.0,
    "focal_point_bbox": [x1, y1, x2, y2]
  },
  "quality": {
    "overall_confidence": 0.0,
    "needs_human_review": false,
    "review_reasons": ["e.g. overlapping text, tiny unreadable text, blurry"]
  }
}

Instructions:
- Include every distinct text block as its own zone, even small ones.
- Give each visible person their own entry in "people" and a matching leader
  or crowd zone.
- Set text_to_image_ratio to the fraction of the canvas covered by text.
- Set needs_human_review to true if any text is unreadable, boxes overlap
  heavily, or you are unsure about a zone.`,
  },
  v2: {
    schema: posterAnalysisV2Schema,
    instructions: V2_INSTRUCTIONS,
  },
  v3: {
    schema: posterAnalysisV3Schema,
    instructions: V3_INSTRUCTIONS,
  },
} as const satisfies Record<string, ExtractionVersionDefinition>;

export type ExtractionVersion = keyof typeof EXTRACTION_VERSIONS;

export const EXTRACTION_VERSION_NAMES = Object.keys(EXTRACTION_VERSIONS) as [
  ExtractionVersion,
  ...ExtractionVersion[],
];
