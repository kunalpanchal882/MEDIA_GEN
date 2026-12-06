import {
  designRecipeV3,
  type PosterAnalysis,
  type PosterAnalysisV3,
} from '../../library/poster-analysis.schema.js';
import type {
  Frac,
  LayeredTemplate,
  LayeredTexts,
  TemplateElement,
  TextSlot,
} from './templates.js';
import { fontFor, type TextStyle } from './typesetter.js';

type Zone = PosterAnalysisV3['zones'][number];
type TypeEntry = PosterAnalysisV3['design']['type_system'][number];
type ColourRoles = PosterAnalysisV3['design']['colour_roles'];

/** A text zone of the reference with what it means and how it is set. */
interface TextZone {
  zone: Zone;
  type: TypeEntry | undefined;
  meaning: TypeEntry['meaning'];
}

const CANVAS_HEIGHT = 1350;

/**
 * The archetype's template laid out like the reference: every text slot takes the box, alignment, font, colours
 * and effects of the reference zone that plays the same part; the logo, leader row, sender photo and strip move
 * to where the reference has them; the figures fill the reference's own appearances at its sizes; and the plate is
 * briefed with the reference's composition. A reference without a v3 recipe leaves the template as it is.
 */
export function templateFromReference(
  analysis: PosterAnalysis,
  base: LayeredTemplate,
  texts: LayeredTexts,
): LayeredTemplate {
  const recipe = designRecipeV3(analysis);
  if (!recipe) return base;
  const zones = analysis.zones as Zone[];
  const types = new Map(recipe.type_system.map((type) => [type.zone_id, type]));
  const textZones: TextZone[] = zones
    .filter((zone) => zone.typography && zone.text?.content)
    .map((zone) => {
      const type = types.get(zone.id);
      return { zone, type, meaning: type?.meaning ?? meaningOfRole(zone.role) };
    });
  const slots = assignSlots(
    textZones,
    SLOT_ORDER.filter((slot) => texts[slot]?.trim()),
  );
  if (!slots.size) return base;

  const colours = recipe.colour_roles;
  const textElements: TemplateElement[] = [...slots].flatMap(
    ([slot, { zones: group, box }]): TemplateElement[] => {
      const parts = slot === 'title' ? splitAcross(group, texts.title) : null;
      if (parts)
        return parts.map(({ entry, text }) => ({
          kind: 'text',
          slot,
          text,
          box: capHeight(entry.zone.bbox as unknown as Frac, [entry]),
          style: styleOf([entry], slot, colours, text),
        }));
      return [
        {
          kind: 'text',
          slot,
          box: capHeight(box, group),
          style: styleOf(group, slot, colours, texts[slot] ?? ''),
        },
      ];
    },
  );

  const boxOf = (...roles: string[]) =>
    zones
      .filter((zone) => roles.includes(zone.role))
      .map((zone) => zone.bbox as unknown as Frac);
  const logoBox = boxOf('party_logo', 'party_symbol')[0];
  const leaderBoxes = boxOf('supporting_leaders');
  // The sender's photo: the biggest sender zone without printed text (sender zones also hold their name).
  const senderBox = zones
    .filter((zone) => zone.role === 'sender' && !zone.text?.content)
    .map((zone) => zone.bbox as unknown as Frac)
    .sort((a, b) => area(b) - area(a))[0];
  // The sender's strip starts just above the highest of the sender's own pieces in the lower part of the poster.
  const senderPieces = [
    ...(['senderName', 'senderRole'] as TextSlot[]).flatMap((slot) =>
      slots.get(slot) ? [slots.get(slot)!.box] : [],
    ),
    ...(logoBox ? [logoBox] : []),
  ].filter((box) => box[1] > 0.6);
  const stripTop = senderPieces.length
    ? Math.max(0, Math.min(...senderPieces.map((box) => box[1])) - 0.03)
    : undefined;

  const figures = figuresFromReference(recipe, zones, base, senderBox);
  const elements: TemplateElement[] = [...(figures?.behind ?? [])];
  let leadersPlaced = false;
  for (const element of base.elements) {
    switch (element.kind) {
      case 'text':
        continue;
      case 'logo':
        elements.push(logoBox ? { ...element, box: logoBox } : element);
        continue;
      case 'leaders':
        if (!leaderBoxes.length) elements.push(element);
        else if (!leadersPlaced)
          // The leaders shared out over the reference's groups, in order, each group aligned to its side.
          elements.push(
            ...leaderBoxes.map((box, index) => ({
              ...element,
              box,
              align: alignOf(box),
              share: [index, leaderBoxes.length] as const,
            })),
          );
        leadersPlaced = true;
        continue;
      case 'person':
      case 'closeup':
      case 'pose':
      case 'portrait':
      case 'clear':
        // Figures come from the reference's own appearances when it lists them.
        if (!figures) elements.push(element);
        continue;
      case 'band': {
        if (stripTop === undefined) {
          elements.push(element);
          continue;
        }
        const color = colours.strip ?? element.color;
        // A strip the sender's name would vanish into (teal name, teal strip) means the reference sets the name
        // on the background: no strip then.
        const senderStyle = textElements.find(
          (text) => text.kind === 'text' && text.slot === 'senderName',
        );
        const ink =
          senderStyle?.kind === 'text' &&
          typeof senderStyle.style.fill === 'string'
            ? senderStyle.style.fill
            : undefined;
        if (ink && Math.abs(luminance(ink) - luminance(color)) < 0.3) continue;
        elements.push({ ...element, box: [0, stripTop, 1, 1], color });
        continue;
      }
      default:
        elements.push(element);
    }
  }
  elements.push(...(figures?.front ?? []));
  // A logo the reference has but the archetype does not, so the reference's sender block is complete.
  if (logoBox && !elements.some((element) => element.kind === 'logo'))
    elements.push({
      kind: 'logo',
      box: logoBox,
      ring: colours.accents[0] ?? '#FF9933',
    });
  return {
    ...base,
    elements: [...elements, ...textElements],
    plateLayout: plateLayoutFrom(recipe, zones) ?? base.plateLayout,
  };
}

type Recipe = PosterAnalysisV3['design'];
type Instance = Recipe['hero']['instances'][number];

/** Poses an image model can make of the person that still keep both eyes visible for the face check. */
const POSE_WORDS: Record<Instance['pose'], string> = {
  portrait: 'head and shoulders portrait',
  namaste: 'waist-up, palms joined in namaste at the chest',
  waving: 'waist-up, one hand raised in a friendly wave',
  walking: 'three-quarter length, walking forward confidently',
  arms_crossed: 'waist-up, arms crossed confidently',
  speaking: 'waist-up, speaking with one hand gesturing',
  looking_up:
    'head and shoulders, face turned slightly up, looking into the distance',
  profile: 'head and shoulders, three-quarter view with both eyes visible',
  other: 'waist-up',
};
const GAZE_WORDS: Record<Instance['gaze'], string> = {
  at_viewer: 'facing the camera',
  left: 'face turned slightly to the left, both eyes visible',
  right: 'face turned slightly to the right, both eyes visible',
  up: 'eyes raised slightly',
  down: 'eyes lowered slightly',
  // Closed eyes defeat the face check.
  eyes_closed: 'calm, eyes open',
};

/** How the person is posed in one of the reference's appearances, as a brief for the image model. */
export const poseOf = (instance: Instance) =>
  [
    POSE_WORDS[instance.pose],
    GAZE_WORDS[instance.gaze],
    instance.expression === 'other' ? '' : `${instance.expression} expression`,
  ]
    .filter(Boolean)
    .join(', ');

/** The reference person's clothes for a new pose, without things that belong to their face (glasses). */
const attireOf = (instance: Instance) =>
  instance.attire
    .replace(/[^,;.]*\b(eye)?glasses\b[^,;.]*/gi, '')
    .replace(/\s*,\s*(,\s*)+/g, ', ')
    .replace(/^[\s,]+|[\s,]+$/g, '') || 'smart formal Indian attire';

/**
 * How much of the person's own (full-length) photo the reference's appearance shows, from the head down: a face
 * close-up, waist-up, or most of the figure. Generated poses are framed by their brief instead.
 */
export const framing = (instance: Instance) =>
  instance.scale === 'giant_background' ||
  ['portrait', 'looking_up', 'profile'].includes(instance.pose)
    ? 0.4
    : instance.pose === 'walking'
      ? 1
      : 0.62;

/** Most generated poses a poster may need: each is an image-model call. */
export const MAX_POSES = 4;

/**
 * The figures of the reference, at its sizes: when the poster celebrates a person (a politician), each of its
 * appearances becomes a figure of our person filling that zone exactly, in its treatment (colour, black and white,
 * ghost) and edge. The biggest is our person's own photo; the others are new poses generated from it (the
 * reference shows more photos than we have). A leader tribute puts the leader's photo in the biggest. When the hero
 * is painted (a deity), the plate paints it and our person stands where the reference's sender does.
 */
export function figuresFromReference(
  recipe: Recipe,
  zones: Zone[],
  base: LayeredTemplate,
  senderBox: Frac | undefined,
): { behind: TemplateElement[]; front: TemplateElement[] } | null {
  const appearances = (recipe.hero?.instances ?? [])
    .map((instance) => ({
      instance,
      zone: zones.find((zone) => zone.id === instance.zone_id),
    }))
    .filter(
      (entry): entry is { instance: Instance; zone: Zone } =>
        entry.zone !== undefined,
    )
    .sort((a, b) => a.zone.z_order - b.zone.z_order);
  const box = (zone: Zone) => zone.bbox as unknown as Frac;
  const basePerson = base.elements.find((element) => element.kind === 'person');
  const sender = (): TemplateElement[] =>
    senderBox
      ? [
          {
            kind: 'person',
            box: senderBox,
            crop: 1,
            fit: 'fill',
            ...(basePerson?.kind === 'person' && {
              glow: basePerson.glow,
              shadow: basePerson.shadow,
            }),
          },
        ]
      : basePerson
        ? [basePerson]
        : [];

  if (recipe.hero?.subject !== 'politician' || !appearances.length)
    return { behind: [], front: sender() };

  const biggest = appearances.reduce((best, entry) =>
    area(box(entry.zone)) > area(box(best.zone)) ? entry : best,
  );
  const portrait = base.elements.find((element) => element.kind === 'portrait');
  if (portrait?.kind === 'portrait')
    // A senior leader's tribute: their own photo, untouched, where the reference's main appearance is.
    return {
      behind: [{ ...portrait, box: box(biggest.zone) }],
      front: sender(),
    };

  // The person's own photo for the biggest appearance; the largest others become generated poses.
  const others = appearances
    .filter((entry) => entry !== biggest)
    .sort((a, b) => area(box(b.zone)) - area(box(a.zone)))
    .slice(0, MAX_POSES);
  const behind = appearances
    .filter((entry) => entry === biggest || others.includes(entry))
    .map(({ instance, zone }): TemplateElement => {
      const monochrome = ['black_and_white', 'duotone', 'faded_ghost'].includes(
        instance.treatment,
      );
      const opacity = instance.treatment === 'faded_ghost' ? 0.45 : 1;
      const fade =
        instance.edge === 'hard_cutout' || instance.edge === 'frame'
          ? 0.02
          : 0.25;
      if (zone === biggest.zone)
        return monochrome
          ? {
              kind: 'closeup',
              box: box(zone),
              crop: framing(instance),
              treatment: 'black_and_white',
              fade,
              opacity,
              fit: 'fill',
            }
          : {
              kind: 'person',
              box: box(zone),
              crop: framing(instance),
              fit: 'fill',
              ...(fade > 0.1 && { fade }),
              ...(instance.integration.glow && {
                glow: instance.integration.glow,
              }),
            };
      return {
        kind: 'pose',
        box: box(zone),
        pose: poseOf(instance),
        attire: attireOf(instance),
        crop: 1,
        anchor: 'top',
        treatment: monochrome ? 'black_and_white' : 'colour',
        opacity,
        fade,
        fit: 'fill',
      };
    });
  // The celebrated person is our person: the reference's sender photo is not repeated.
  return { behind, front: [] };
}

/** Where a painted hero goes in plain words, and the side that must stay free of it, which models follow better than numbers. */
export const sideOf = ([x1, , x2]: readonly number[]) => {
  const centre = (x1 + x2) / 2;
  if (centre < 0.42 && x2 < 0.8)
    return `The hero is on the LEFT side of the image. The right ${Math.round((1 - x2) * 100)}% of the width stays empty atmosphere for text: no part of the hero there.`;
  if (centre > 0.58 && x1 > 0.2)
    return `The hero is on the RIGHT side of the image. The left ${Math.round(x1 * 100)}% of the width stays empty atmosphere for text: no part of the hero there.`;
  return 'The hero is in the centre of the image.';
};

/**
 * The plate brief from the reference's own composition: where its background elements sit and how strong they are,
 * and where a painted hero (a deity) goes. Null when the reference lists no background layout.
 */
export function plateLayoutFrom(recipe: Recipe, zones: Zone[]): string | null {
  const where = ([x1, y1, x2, y2]: readonly number[]) =>
    `${Math.round(x1 * 100)}-${Math.round(x2 * 100)}% across, ${Math.round(y1 * 100)}-${Math.round(y2 * 100)}% down`;
  const lines: string[] = [];
  if (recipe.hero?.subject !== 'politician')
    for (const instance of recipe.hero?.instances ?? []) {
      const zone = zones.find((candidate) => candidate.id === instance.zone_id);
      if (zone)
        lines.push(
          `- ${sideOf(zone.bbox)}`,
          `- The hero, large and richly detailed, filling ${where(zone.bbox)}${instance.integration.glow ? `, with a ${instance.integration.glow} glow behind` : ''}${instance.integration.cast_shadow ? ', grounded by a cast shadow' : ''}.`,
        );
    }
  for (const element of recipe.background?.layout ?? [])
    lines.push(
      `- ${element.element.replace(/_/g, ' ')}, ${element.tone} in tone, at ${where(element.bbox)}.`,
    );
  if (!lines.length) return null;
  return `Composition for a 4:5 portrait poster, as fractions of the width (across) and height (down) from the top-left:\n${lines.join('\n')}`;
}

/**
 * A title set over the reference's own type hierarchy: when its block is several zones of different sizes (a small
 * first name over a huge honorific), each line of the title (or word, for a one-line title) takes one zone, in
 * reading order, with that zone's size and style. Fewer lines than zones use the biggest zones; more lines than
 * zones share the last. Null when the block is a single zone.
 */
export function splitAcross(
  group: TextZone[],
  title: string,
): { entry: TextZone; text: string }[] | null {
  if (group.length < 2) return null;
  const lines = title
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const units =
    lines.length > 1 ? lines : (lines[0] ?? '').split(/\s+/).filter(Boolean);
  if (units.length < 2) return null;
  const reading = (a: TextZone, b: TextZone) =>
    a.zone.bbox[1] - b.zone.bbox[1] || a.zone.bbox[0] - b.zone.bbox[0];
  const zones = [...group]
    .sort((a, b) => weight(b) - weight(a))
    .slice(0, units.length)
    .sort(reading);
  return zones.map((entry, index) => ({
    entry,
    text:
      index === zones.length - 1 ? units.slice(index).join(' ') : units[index],
  }));
}

const NAME_MEANINGS = new Set<TypeEntry['meaning']>([
  'honorific',
  'first_name',
  'surname',
  'full_name',
]);

/** v1/v2 zone roles read as a type-system meaning, for zones the type system does not list. */
function meaningOfRole(role: string): TypeEntry['meaning'] {
  switch (role) {
    case 'headline':
      return 'occasion';
    case 'subheadline':
      return 'greeting';
    case 'quote':
      return 'shloka_or_quote';
    case 'slogan':
      return 'slogan';
    case 'contact':
      return 'contact';
    case 'date_time':
      return 'date';
    default:
      return 'other';
  }
}

/** Size of a text zone on the poster: its line height times its lines, or its box height. */
const weight = ({ zone, type }: TextZone) =>
  type
    ? type.line_height_share * Math.max(1, zone.text?.lines ?? 1)
    : zone.bbox[3] - zone.bbox[1];

/** Where a slot is set: the reference zones it takes, and the box over them. */
export interface Assigned {
  zones: TextZone[];
  box: Frac;
}

const SLOT_ORDER: TextSlot[] = [
  'title',
  'designation',
  'greeting',
  'senderName',
  'senderRole',
  'quote',
];

/**
 * Which reference zones each slot takes. The title is the biggest block of the celebrated name or the occasion
 * (a name split over zones, e.g. first name and surname, is one block), unless the reference's biggest text is
 * far bigger; the sender's name and the designation just under it go to the sender slots; the biggest remaining
 * greeting or occasion is the greeting; a shloka, quote or slogan is the quote. A text the request has that no zone
 * means is set in a free zone of the reference, so nothing is dropped: a designation in the free zone nearest under
 * the title (as wide as the title), the others in the biggest free zones. Zones of one block that sit side by side
 * (a row of labels) count as one.
 */
export function assignSlots(
  zones: TextZone[],
  wanted: TextSlot[] = SLOT_ORDER,
): Map<TextSlot, Assigned> {
  const slots = new Map<TextSlot, Assigned>();
  const taken = new Set<TextZone>();
  const take = (slot: TextSlot, group: TextZone[], box?: Frac) => {
    // A slot the request leaves empty takes nothing: its zone stays free for a text that needs one.
    if (!group.length || slots.has(slot) || !wanted.includes(slot)) return;
    slots.set(slot, {
      zones: group,
      box: box ?? union(group.map((entry) => entry.zone.bbox)),
    });
    group.forEach((entry) => taken.add(entry));
  };
  const free = () => zones.filter((entry) => !taken.has(entry));
  const biggest = (candidates: TextZone[]) =>
    [...candidates].sort((a, b) => weight(b) - weight(a))[0];
  // Zones read together: the parts of a name sharing a type-system block (first name + surname), or the other
  // lines of the same occasion. A greeting in the same block keeps its own slot.
  const blockOf = (entry: TextZone) =>
    entry.type
      ? free().filter(
          (other) =>
            other.type?.block === entry.type?.block &&
            (NAME_MEANINGS.has(entry.meaning)
              ? NAME_MEANINGS.has(other.meaning)
              : other.meaning === entry.meaning),
        )
      : [entry];

  const senderName = biggest(
    free().filter((entry) => entry.meaning === 'sender_name'),
  );
  if (senderName) take('senderName', [senderName]);

  const names = free().filter((entry) => NAME_MEANINGS.has(entry.meaning));
  const occasions = free().filter((entry) => entry.meaning === 'occasion');
  let titleSeed = biggest(names) ?? biggest(occasions);
  const prominent = biggest(
    free().filter((entry) => !UNSUITED_FOR_TITLE.has(entry.meaning)),
  );
  // A name the reference prints small (a signature) is not where a poster about that person puts their name.
  if (prominent && (!titleSeed || weight(prominent) > 2 * weight(titleSeed)))
    titleSeed = prominent;
  if (titleSeed)
    take(
      'title',
      titleSeed === prominent && !NAME_MEANINGS.has(titleSeed.meaning)
        ? [titleSeed]
        : blockOf(titleSeed),
    );

  // A designation goes to the sender when it sits just under the sender's name, otherwise to the title's person.
  const nearSender = (entry: TextZone) =>
    senderName !== undefined &&
    entry.zone.bbox[1] >= senderName.zone.bbox[1] &&
    entry.zone.bbox[1] - senderName.zone.bbox[3] < 0.08;
  const senderRole =
    free().find(
      (entry) => entry.meaning === 'designation' && nearSender(entry),
    ) ??
    free().find(
      (entry) => entry.meaning === 'sender_label' && nearSender(entry),
    );
  if (senderRole) take('senderRole', [senderRole]);
  const designation = biggest(
    free().filter((entry) => entry.meaning === 'designation'),
  );
  if (designation) take('designation', [designation]);

  const greeting = biggest(
    free().filter(
      (entry) => entry.meaning === 'greeting' || entry.meaning === 'occasion',
    ),
  );
  if (greeting) take('greeting', [greeting]);
  const quote = biggest(
    free().filter(
      (entry) =>
        entry.meaning === 'shloka_or_quote' || entry.meaning === 'slogan',
    ),
  );
  if (quote) take('quote', [quote]);
  // With no sender name zone, an organisation line carries the sender text.
  const organisation = biggest(
    free().filter((entry) => entry.meaning === 'organisation'),
  );
  if (organisation) take('senderName', [organisation]);

  // Texts no zone means: the free zones, a row of one block's labels counting as one.
  const groups = () => {
    const byBlock = new Map<string, TextZone[]>();
    for (const entry of free().filter(
      (entry) => !UNSUITED_FOR_LEFTOVERS.has(entry.meaning),
    )) {
      const key = entry.type?.block ?? entry.zone.id;
      byBlock.set(key, [...(byBlock.get(key) ?? []), entry]);
    }
    return [...byBlock.values()].sort(
      (a, b) => Math.max(...b.map(weight)) - Math.max(...a.map(weight)),
    );
  };
  const title = slots.get('title');
  for (const slot of wanted.filter((slot) => !slots.has(slot))) {
    const options = groups();
    if (!options.length) break;
    if (slot === 'designation' && title) {
      const below = options
        .map((group) => ({ group, box: union(group.map((e) => e.zone.bbox)) }))
        .filter(({ box }) => box[1] >= title.box[3] - 0.03)
        .sort((a, b) => a.box[1] - b.box[1])[0];
      if (below) {
        take(slot, below.group, [
          title.box[0],
          below.box[1],
          title.box[2],
          below.box[3],
        ]);
        continue;
      }
    }
    take(slot, options[0]);
  }
  return slots;
}

/** Texts a poster's name should never replace, and that are not reused for other texts. */
const UNSUITED_FOR_TITLE = new Set<TypeEntry['meaning']>([
  'sender_name',
  'sender_label',
  'designation',
  'contact',
  'date',
  'organisation',
]);
const UNSUITED_FOR_LEFTOVERS = new Set<TypeEntry['meaning']>([
  'contact',
  'date',
]);

/**
 * The box no taller than the reference's lines need (line height x lines, with room for Devanagari's marks), kept
 * on its centre: the typesetter fills its box, so a loose box would set the text bigger than the reference.
 */
export function capHeight(box: Frac, group: TextZone[]): Frac {
  const lineHeight = Math.max(
    0,
    ...group.map((entry) => entry.type?.line_height_share ?? 0),
  );
  if (!lineHeight) return box;
  const most = lineHeight * linesOf(group) * 1.5;
  const height = box[3] - box[1];
  if (height <= most) return box;
  const centre = (box[1] + box[3]) / 2;
  return [box[0], centre - most / 2, box[2], centre + most / 2];
}

/** Lines of a group of zones: stacked zones add up, zones side by side (overlapping rows) share their lines. */
export function linesOf(group: TextZone[]): number {
  const rows: { bottom: number; lines: number }[] = [];
  for (const entry of [...group].sort(
    (a, b) => a.zone.bbox[1] - b.zone.bbox[1],
  )) {
    const lines = Math.max(1, entry.zone.text?.lines ?? 1);
    const row = rows.at(-1);
    if (row && entry.zone.bbox[1] < row.bottom - 0.005) {
      row.lines = Math.max(row.lines, lines);
      row.bottom = Math.max(row.bottom, entry.zone.bbox[3]);
    } else rows.push({ bottom: entry.zone.bbox[3], lines });
  }
  return rows.reduce((sum, row) => sum + row.lines, 0) || 1;
}

/** The style of the reference's lettering for a slot: its font, fill, outline, depth, glow and shadow. */
function styleOf(
  group: TextZone[],
  slot: TextSlot,
  colours: ColourRoles,
  text: string,
): TextStyle {
  const lead = [...group].sort((a, b) => weight(b) - weight(a))[0];
  const typography = lead.zone.typography!;
  const type = lead.type;
  const effects = new Set(typography.effects);
  // Line height in pixels on the output canvas sizes the outline, depth and shadow.
  const lineHeight =
    (type?.line_height_share ??
      (lead.zone.bbox[3] - lead.zone.bbox[1]) /
        Math.max(1, lead.zone.text?.lines ?? 1)) * CANVAS_HEIGHT;
  const colour = typography.text_color;
  const isTitle = slot === 'title';

  const fillKind =
    type?.fill ?? (effects.has('gradient_fill') ? 'gradient' : 'solid');
  const fill: TextStyle['fill'] =
    fillKind === 'gold'
      ? { from: '#FFF3B0', to: '#D49A1C' }
      : fillKind === 'tricolour'
        ? { from: '#FF9933', to: '#138808' }
        : fillKind === 'gradient' || effects.has('gradient_fill')
          ? { from: colour, to: mix(colour, '#FFFFFF', 0.75) }
          : colour;

  const outlineColour =
    type?.outline ??
    (effects.has('outline')
      ? (isTitle && colours.title_outline) || darken(colour)
      : null);
  const stroke = outlineColour
    ? { color: outlineColour, width: clamp(lineHeight * 0.06, 1.5, 9) }
    : undefined;
  const extrude = type?.depth_3d
    ? {
        color: darken(outlineColour ?? colour, 0.55),
        depth: clamp(lineHeight * 0.07, 2, 12),
      }
    : undefined;
  const glow = effects.has('glow')
    ? {
        color: mix(colour, '#FFFFFF', 0.5),
        blur: clamp(lineHeight * 0.12, 3, 18),
        opacity: 0.8,
      }
    : undefined;
  const shadowKind = type?.shadow ?? (effects.has('shadow') ? 'soft' : 'none');
  const blur = clamp(lineHeight * 0.06, 2, 12);
  const shadow =
    shadowKind === 'none'
      ? undefined
      : shadowKind === 'hard'
        ? {
            color: '#000000',
            blur: blur / 3,
            dx: Math.round(lineHeight * 0.03),
            dy: Math.round(lineHeight * 0.05),
            opacity: 0.9,
          }
        : shadowKind === 'long'
          ? {
              color: '#000000',
              blur: blur / 2,
              dx: Math.round(lineHeight * 0.06),
              dy: Math.round(lineHeight * 0.08),
              opacity: 0.6,
            }
          : {
              color: '#000000',
              blur,
              dx: 0,
              dy: Math.round(blur / 2),
              opacity: 0.55,
            };

  const lines = linesOf(group);
  return {
    // A title set in the reference's plain text face is set in its bold cut: it is the poster's name.
    font:
      isTitle && fontFor(typography.font_style) === 'sans'
        ? 'bold'
        : fontFor(typography.font_style),
    fill,
    align:
      typography.alignment === 'justified' ? 'center' : typography.alignment,
    // The reference's line count: a one-line text set over two lines wraps, given line breaks are kept as they are.
    wrap:
      lines > 1 && !text.includes('\n') && text.trim().includes(' ')
        ? 'word'
        : 'none',
    ...(stroke && { stroke }),
    ...(extrude && { extrude }),
    ...(glow && { glow }),
    ...(shadow && { shadow }),
  };
}

const union = (boxes: readonly (readonly number[])[]): Frac => [
  Math.min(...boxes.map((box) => box[0])),
  Math.min(...boxes.map((box) => box[1])),
  Math.max(...boxes.map((box) => box[2])),
  Math.max(...boxes.map((box) => box[3])),
];

const area = (box: Frac) => (box[2] - box[0]) * (box[3] - box[1]);

/** Relative luminance 0..1. */
export const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const alignOf = (box: readonly number[]): 'left' | 'center' | 'right' => {
  const centre = (box[0] + box[2]) / 2;
  return centre < 0.4 ? 'left' : centre > 0.6 ? 'right' : 'center';
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (channels: number[]) =>
  `#${channels
    .map((c) =>
      Math.round(clamp(c, 0, 255))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()}`;
/** `amount` of the way from `a` to `b`. */
export const mix = (a: string, b: string, amount: number) => {
  const [from, to] = [rgb(a), rgb(b)];
  return toHex(from.map((c, i) => c + (to[i] - c) * amount));
};
export const darken = (hex: string, amount = 0.6) =>
  mix(hex, '#000000', amount);
