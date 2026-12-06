import type { ReferenceAnalysis } from './reference.schema.js';

/** [left, top, right, bottom] as fractions of the canvas. */
export type Box = [number, number, number, number];
export type Rgb = [number, number, number];

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
const asBox = (v: readonly number[]): Box | null =>
  v.length === 4 && v[2] > v[0] && v[3] > v[1]
    ? (v.map((n) => clamp(n, 0, 1)) as Box)
    : null;
const area = (b: Box) => (b[2] - b[0]) * (b[3] - b[1]);
const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
  Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

/** A party logo smaller than this share of the canvas is a pin or a badge detail, not the poster's logo. */
const MIN_PARTY_LOGO_AREA = 0.002;

/** The reference's own party logo: the largest one marked as the party's, ignoring pins and tiny marks. */
export function referencePartyLogo(
  analysis: Pick<ReferenceAnalysis, 'logos'>,
): { box: Box; position: string; description: string } | null {
  let best: { box: Box; position: string; description: string } | null = null;
  for (const logo of analysis.logos) {
    const box = logo.owner === 'party' ? asBox(logo.box) : null;
    if (!box || area(box) < MIN_PARTY_LOGO_AREA) continue;
    if (!best || area(box) > area(best.box))
      best = { box, position: logo.position, description: logo.description };
  }
  return best;
}

const NEGATED =
  /\b(don'?t|do not|no need to|never|without)\b[^.!?\n]{0,25}\b(use|change|replace|swap|add|put)\b/i;
const OWN_LOGO_EN = [
  /\b(my|our|own|new|given|uploaded|attached|provided|this)\s+(party\s+)?(logo|symbol|emblem)\b/i,
  /\b(use|replace|change|swap|put|apply|switch)\b[^.!?\n]{0,40}\b(logo|symbol|emblem)\b/i,
  /\b(logo|symbol|emblem)\b[^.!?\n]{0,30}\b(replace|change|swap|instead)\b/i,
];
const LOGO_WORD = /(लोगो|लोगो|चिन्ह|चिह्न)/;
const OWN_WORD = /(बदल|हमार|मेरा|मेरे|आमच|माझ|वापर|लगा|टाक|नया|नवीन)/;

/** The user asks in the prompt to use their own logo (in place of the reference's). */
export function wantsOwnLogo(prompt: string): boolean {
  if (NEGATED.test(prompt)) return false;
  if (OWN_LOGO_EN.some((re) => re.test(prompt))) return true;
  return LOGO_WORD.test(prompt) && OWN_WORD.test(prompt);
}

export type LogoMode = 'keep' | 'replace' | 'add' | 'remove' | 'none';
/** How the caller wants the logo handled: by the prompt (auto), always theirs (own), or never theirs (template). */
export type LogoPreference = 'auto' | 'own' | 'template';

export interface LogoDecision {
  mode: LogoMode;
  /** The reference's party logo (keep and replace). */
  referenceBox: Box | null;
  reason: string;
}

/**
 * What happens to the logo. The search picks a reference of the user's party, so its own party logo is kept even
 * when a logo is uploaded, unless the prompt asks to use theirs: then theirs goes in the same spot. A reference with
 * no party logo gets the uploaded one in a top corner.
 */
export function decideLogo(
  analysis: Pick<ReferenceAnalysis, 'logos'>,
  hasLogo: boolean,
  prompt: string,
  /** The reference belongs to another party than the user's (known on both sides). */
  otherParty = false,
  /**
   * The caller's choice: "auto" follows the prompt (the rules above), "own" always uses the uploaded logo,
   * "template" never does.
   */
  preference: LogoPreference = 'auto',
): LogoDecision {
  const party = referencePartyLogo(analysis);
  if (preference === 'template') hasLogo = false;
  if (party && otherParty)
    return hasLogo
      ? {
          mode: 'replace',
          referenceBox: party.box,
          reason: `the reference is another party's poster: the uploaded logo replaces its logo (${party.position}) in the same spot`,
        }
      : {
          mode: 'remove',
          referenceBox: party.box,
          reason: `the reference is another party's poster and no logo was uploaded: its logo (${party.position}) is removed`,
        };
  if (party) {
    if (hasLogo && (preference === 'own' || wantsOwnLogo(prompt)))
      return {
        mode: 'replace',
        referenceBox: party.box,
        reason: `${preference === 'own' ? 'the own logo was chosen' : 'the prompt asks for the uploaded logo'}: it replaces the reference's party logo (${party.position}) in the same spot`,
      };
    return {
      mode: 'keep',
      referenceBox: party.box,
      reason: `the reference has its party logo (${party.position}): kept as it is${hasLogo ? '; the uploaded logo is not used (the prompt does not ask for it)' : ''}`,
    };
  }
  if (hasLogo)
    return {
      mode: 'add',
      referenceBox: null,
      reason:
        'the reference has no party logo: the uploaded logo goes in a top corner',
    };
  return {
    mode: 'none',
    referenceBox: null,
    reason: 'no party logo in the reference and none uploaded',
  };
}

/** Logo side in a top corner, against the canvas's short side: small, like a normal poster logo. */
export const CORNER_LOGO = 0.13;
/** A round leader photo's diameter in a top corner, against the canvas's short side. */
export const CORNER_LEADER = 0.12;
/** A cut-out leader's head-and-shoulders bust in a top corner (square), against the canvas's short side. */
export const CORNER_CUTOUT = 0.15;
/** Distance from the canvas edges: leaders sit tight in the corner, the logo a little further in. */
const LOGO_MARGIN = 0.03;
const LEADER_MARGIN = 0.015;
const REMOVED_TEXT = new Set(['credit', 'contact']);
const GAP = 0.012;
/** Covering a person (or deity) costs this many times more than covering text. */
const PERSON_WEIGHT = 20;
const TEXT_WEIGHT = 4;
/** Leaders shrink in these steps, down to 72%, to clear a person; shrinking costs about as much as covering text. */
const SHRINK = [1, 0.86, 0.72];
const SHRINK_COST = 0.05;

/** How much of the reference's people (weighted) and its text and leader spots a box would cover (canvas area). */
function busyness(
  box: Box,
  analysis: Pick<ReferenceAnalysis, 'text_blocks' | 'people' | 'leader_spots'>,
) {
  let covered = 0;
  for (const item of [
    // Credits and contact lines are removed from the new poster: their space is free.
    ...analysis.text_blocks.filter((t) => !REMOVED_TEXT.has(t.role as string)),
    ...analysis.leader_spots,
  ]) {
    const b = asBox(item.box);
    if (b) covered += overlap(box, b);
  }
  // Area, not share: a wide leader row over the person costs more than a small logo over it. Text that stays on
  // the poster is worth keeping clear of: covering it costs more than shrinking the leaders a step.
  return TEXT_WEIGHT * covered + PERSON_WEIGHT * personOverlap(box, analysis);
}

/** Canvas area of the box over any person or deity in the reference (the new person takes their place). */
function personOverlap(box: Box, analysis: Pick<ReferenceAnalysis, 'people'>) {
  let covered = 0;
  for (const person of analysis.people) {
    const b = asBox(person.box);
    if (b) covered += overlap(box, b);
  }
  return covered;
}

type Side = 'left' | 'right';
type Size = { w: number; h: number };

/**
 * Cells from a top corner inwards: along the top (row) or down the side (column), each size in short-side units.
 */
function fromCorner(
  side: Side,
  sizes: Size[],
  canvas: { width: number; height: number },
  margin: number,
  direction: 'row' | 'column' = 'row',
): Box[] {
  const short = Math.min(canvas.width, canvas.height);
  const [mx, my] = [
    (margin * short) / canvas.width,
    (margin * short) / canvas.height,
  ];
  const cells: Box[] = [];
  let x = side === 'left' ? mx : 1 - mx;
  let y = my;
  for (const size of sizes) {
    const w = (size.w * short) / canvas.width;
    const h = (size.h * short) / canvas.height;
    const left = side === 'left' ? x : x - w;
    cells.push([left, y, left + w, y + h]);
    if (direction === 'row')
      x += ((side === 'left' ? 1 : -1) * (size.w + GAP) * short) / canvas.width;
    else y += ((size.h + GAP) * short) / canvas.height;
  }
  return cells;
}

const leftToRight = (cells: Box[]) =>
  [...cells].sort((a, b) => a[0] - b[0] || a[1] - b[1]);

export interface CornerPlan {
  logo: { box: Box; spot: string } | null;
  leaders: Box[];
  leaderSide: 'left' | 'right' | 'reference spots' | null;
}

/**
 * Top-corner spots for an added logo and the leaders. Leaders sit tight in a top corner, in a row along the top or a
 * column down the side, wherever they cover no person (shrinking a little if they must) and the least text; the logo
 * takes the other corner, or the corner end of the leaders' row. A reference with leader spots keeps them.
 */
export function planCorners(
  analysis: Pick<ReferenceAnalysis, 'text_blocks' | 'people' | 'leader_spots'>,
  canvas: { width: number; height: number },
  wants: {
    logo: boolean;
    /** One entry per leader: a cut-out (transparent PNG) or a photo for a round crop. */
    leaders: ('cutout' | 'round')[];
    /** Cells from the reference's leader spots, when it has them. */
    spotCells: Box[];
  },
): CornerPlan {
  const baseSizes = wants.leaders.map((kind) =>
    kind === 'cutout'
      ? // Narrower than the bust: neighbours' shoulders overlap a little, as leaders stand in real posters.
        { w: CORNER_CUTOUT * 0.82, h: CORNER_CUTOUT }
      : { w: CORNER_LEADER, h: CORNER_LEADER },
  );
  const logoSize = { w: CORNER_LOGO, h: CORNER_LOGO };
  const useSpots = wants.leaders.length > 0 && wants.spotCells.length > 0;

  interface Option {
    logoSide: Side | null;
    leaderSide: Side | null;
    direction: 'row' | 'column';
    scale: number;
  }
  const options: Option[] = [];
  const leaderSides: (Side | null)[] =
    wants.leaders.length && !useSpots ? ['left', 'right'] : [null];
  const logoSides: (Side | null)[] = wants.logo ? ['left', 'right'] : [null];
  for (const logoSide of logoSides)
    for (const leaderSide of leaderSides)
      for (const direction of ['row', 'column'] as const)
        for (const scale of leaderSide ? SHRINK : [1])
          if (direction === 'row' || leaderSide)
            options.push({ logoSide, leaderSide, direction, scale });

  const layout = (o: Option) => {
    const sizes = baseSizes.map((s) => ({
      w: s.w * o.scale,
      h: s.h * o.scale,
    }));
    const shared = o.logoSide && o.logoSide === o.leaderSide;
    if (shared) {
      // Logo in the corner; the leaders next to it along the top, or below it down the side.
      const logo = fromCorner(o.logoSide!, [logoSize], canvas, LOGO_MARGIN)[0];
      const leaders =
        o.direction === 'row'
          ? fromCorner(
              o.logoSide!,
              [{ w: logoSize.w + LOGO_MARGIN - LEADER_MARGIN, h: 0 }, ...sizes],
              canvas,
              LEADER_MARGIN,
            ).slice(1)
          : fromCorner(
              o.logoSide!,
              [{ w: 0, h: logoSize.h + LOGO_MARGIN - LEADER_MARGIN }, ...sizes],
              canvas,
              LEADER_MARGIN,
              'column',
            ).slice(1);
      return { logo, leaders: leftToRight(leaders) };
    }
    return {
      logo: o.logoSide
        ? fromCorner(o.logoSide, [logoSize], canvas, LOGO_MARGIN)[0]
        : null,
      leaders: o.leaderSide
        ? leftToRight(
            fromCorner(o.leaderSide, sizes, canvas, LEADER_MARGIN, o.direction),
          )
        : [],
    };
  };
  const fits = (cells: Box[]) => cells.every((c) => c[2] <= 1 && c[3] <= 1);
  const score = (o: Option) => {
    const { logo, leaders } = layout(o);
    if (!fits([...(logo ? [logo] : []), ...leaders])) return Infinity;
    let s = 0;
    if (logo) s += busyness(logo, analysis);
    for (const cell of leaders) s += busyness(cell, analysis);
    if (logo && useSpots)
      s += wants.spotCells.some((c) => overlap(c, logo) > 0) ? 10 : 0;
    // Ties: full size first, a row before a column, logo on the left and leaders on the right as most posters do,
    // and sharing a side only when it covers less.
    s += (1 - o.scale) * SHRINK_COST;
    if (o.direction === 'column') s += 1e-5;
    if (o.logoSide === 'right') s += 1e-6;
    if (o.logoSide && o.logoSide === o.leaderSide) s += 2e-6;
    return s;
  };
  const best = options.sort((a, b) => score(a) - score(b))[0];
  const chosen = layout(best);

  return {
    logo: chosen.logo
      ? {
          box: chosen.logo,
          spot: `top-${best.logoSide} corner (the reference has no party logo)`,
        }
      : null,
    leaders: useSpots
      ? wants.spotCells.slice(0, wants.leaders.length)
      : chosen.leaders,
    leaderSide: useSpots ? 'reference spots' : best.leaderSide,
  };
}

/** Whether a box covers any person or deity of the reference. */
export function coversPerson(
  box: Box,
  analysis: Pick<ReferenceAnalysis, 'people'>,
): boolean {
  return personOverlap(box, analysis) > 0;
}

/** Hex colours (#RRGGBB) to RGB, skipping anything else. */
export function paletteOf(colours: readonly { hex: string }[]): Rgb[] {
  return colours.flatMap(({ hex }) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) return [];
    const n = parseInt(m[1], 16);
    return [[(n >> 16) & 255, (n >> 8) & 255, n & 255] as Rgb];
  });
}

export const lightnessOf = ([r, g, b]: Rgb) =>
  (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
export const saturationOf = ([r, g, b]: Rgb) => {
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  return max === 0 ? 0 : (max - min) / max;
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb =>
  a.map((v, i) => Math.round(v + (b[i] - v) * t)) as Rgb;
export const toHex = (c: Rgb) =>
  `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/**
 * The ring round a leader's photo: the poster's own accent colour that stands out from the ground under it (the
 * palette is in order of prominence), else white on dark ground and the poster's darkest colour on light.
 */
export function ringColour(palette: Rgb[], groundLightness: number): Rgb {
  const accent = palette.find(
    (c) =>
      saturationOf(c) >= 0.45 &&
      Math.abs(lightnessOf(c) - groundLightness) >= 0.2,
  );
  if (accent) return accent;
  if (groundLightness < 0.5) return [255, 255, 255];
  return (
    [...palette].sort((a, b) => lightnessOf(a) - lightnessOf(b))[0] ?? [
      40, 40, 40,
    ]
  );
}

/**
 * The halo behind a placed item, in the poster's colours: on light ground a shadow in its darkest colour (a coloured
 * shadow, not grey), on dark ground a glow in its lightest warm colour.
 */
export function haloColour(palette: Rgb[], light: boolean): Rgb {
  if (!palette.length) return light ? [0, 0, 0] : [255, 255, 255];
  const byLightness = [...palette].sort(
    (a, b) => lightnessOf(a) - lightnessOf(b),
  );
  return light
    ? mix(byLightness[0], [0, 0, 0], 0.5)
    : mix(byLightness[byLightness.length - 1], [255, 255, 255], 0.3);
}

/**
 * Per-channel multipliers that move a photo part of the way to the poster's colour cast and brightness around it,
 * so a leader's photo shares the poster's shade without losing its own colours: at most ±12% brightness and a quarter
 * of the cast difference.
 */
export function gradeTowards(photoMean: Rgb, groundMean: Rgb): Rgb {
  const grey = (c: Rgb) => Math.max(1, (c[0] + c[1] + c[2]) / 3);
  const [pg, gg] = [grey(photoMean), grey(groundMean)];
  const brightness = clamp(1 + ((gg - pg) / pg) * 0.25, 0.88, 1.12);
  return photoMean.map((p, i) => {
    const photoCast = Math.max(1, p) / pg;
    const groundCast = Math.max(1, groundMean[i]) / gg;
    const cast = 1 + (groundCast / photoCast - 1) * 0.25;
    return Math.round(clamp(cast, 0.9, 1.1) * brightness * 1000) / 1000;
  }) as Rgb;
}
