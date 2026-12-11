import sharp, { type OverlayOptions } from 'sharp';
import type { FaceBox } from '../posters/pipeline/face-verifier.service.js';
import {
  gradeTowards,
  haloColour,
  lightnessOf,
  toHex,
  type Rgb,
} from './branding.js';
import {
  drawInSlot,
  drawLeader,
  lookOf,
  type LeaderSlot,
  matchLook,
  type Bust,
  type LeaderStyle,
} from './leaders.js';
import { roundPhoto } from './overlays.js';
import type { ReferenceAnalysis } from './reference.schema.js';

/** [left, top, right, bottom] as fractions of the canvas. */
export type Box = [number, number, number, number];

export interface LogoFacts {
  /** Size of the logo itself once its plain background is removed and the empty margin trimmed. */
  width: number;
  height: number;
  aspect: number;
  /** It came with transparency, or a plain background was keyed out, or it is an opaque rectangle. */
  background: 'transparent' | 'removed' | 'kept';
}

export interface PhotoFacts {
  width: number;
  height: number;
  /** The largest face, in fractions of the photo; null when none is found. */
  face: Box | null;
  /** How much of the photo's height the face takes: a large share means a close-up, a small one a full body. */
  faceHeightShare: number | null;
}

export interface FigureTarget {
  shot: string;
  position: string;
  box: Box;
  /** Where the reference has this person's face, and how tall it is against the canvas. */
  face: Box | null;
  faceHeightShare: number | null;
}

export type LeaderKind = 'cutout' | 'round';

export interface Placement {
  logo: { box: Box; spot: string } | null;
  /** How the logo got there: replacing the reference's, or added in a corner. Kept logos are not placed. */
  logoMode?: 'replace' | 'add';
  /** The reference's own logo, covered in the draft so the image model does not keep it under the new one. */
  cover?: Box | null;
  leaders: Box[];
  /** Per leader: a transparent PNG cut-out, or a photo shown as a round crop. */
  leaderKinds?: LeaderKind[];
  /** The reference's own leader places the uploaded leaders go into (same order as the leaders), when it has any. */
  leaderSlots?: LeaderSlot[];
  /** Reference leader places left without a new leader: the old leader there is removed. */
  emptySlots?: LeaderSlot[];
  figures: FigureTarget[];
}

const MIN_LOGO = 0.09;
const MAX_LOGO = 0.24;
const DEFAULT_LOGO_SPOT: Box = [0.03, 0.03, 0.2, 0.15];

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
const asBox = (v: number[]): Box | null =>
  v.length === 4 && v[2] > v[0] && v[3] > v[1]
    ? (v.map((n) => clamp(n, 0, 1)) as Box)
    : null;

/**
 * Logo with its plain background keyed out (flood-filled from the edges, so white inside the logo stays) and its
 * empty margin trimmed, as a PNG with transparency, with what was found.
 */
export async function prepareLogo(
  data: Buffer,
): Promise<{ image: Buffer; facts: LogoFacts }> {
  const { data: raw, info } = await sharp(data)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const at = (x: number, y: number) => (y * w + x) * 4;
  const edge: number[] = [];
  for (let x = 0; x < w; x++) edge.push(at(x, 0), at(x, h - 1));
  for (let y = 0; y < h; y++) edge.push(at(0, y), at(w - 1, y));

  let background: LogoFacts['background'] = 'kept';
  const clearEdge = edge.filter((i) => raw[i + 3] < 128).length / edge.length;
  if (clearEdge > 0.5) background = 'transparent';
  else {
    // A plain background: the edge is mostly one colour.
    const mean = [0, 1, 2].map(
      (c) => edge.reduce((sum, i) => sum + raw[i + c], 0) / edge.length,
    );
    const distance = (i: number) =>
      Math.hypot(raw[i] - mean[0], raw[i + 1] - mean[1], raw[i + 2] - mean[2]);
    const plain = edge.filter((i) => distance(i) < 30).length / edge.length;
    if (plain > 0.85) {
      background = 'removed';
      const seen = new Uint8Array(w * h);
      const stack = edge.map((i) => i / 4).filter((p) => distance(p * 4) < 40);
      for (const p of stack) seen[p] = 1;
      while (stack.length) {
        const p = stack.pop()!;
        const d = distance(p * 4);
        // Soft edge: fully clear well inside the tolerance, fading out towards it.
        raw[p * 4 + 3] = Math.min(
          raw[p * 4 + 3],
          d < 25 ? 0 : Math.round(((d - 25) / 15) * 255),
        );
        const x = p % w;
        const y = (p - x) / w;
        for (const [nx, ny] of [
          [x + 1, y],
          [x - 1, y],
          [x, y + 1],
          [x, y - 1],
        ]) {
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ny * w + nx;
          if (!seen[q] && distance(q * 4) < 40) {
            seen[q] = 1;
            stack.push(q);
          }
        }
      }
    }
  }

  const keyed = await sharp(raw, { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer();
  const trimmed =
    background === 'kept'
      ? keyed
      : await sharp(keyed)
          .trim({ threshold: 1 })
          .png()
          .toBuffer()
          .catch(() => keyed);
  const meta = await sharp(trimmed).metadata();
  const [tw, th] = [meta.width ?? w, meta.height ?? h];
  return {
    image: trimmed,
    facts: { width: tw, height: th, aspect: tw / th, background },
  };
}

/** The photo's size and its largest face. */
export function photoFacts(
  width: number,
  height: number,
  faces: FaceBox[],
): PhotoFacts {
  const face = faces[0]?.bbox ?? null;
  return {
    width,
    height,
    face,
    faceHeightShare: face ? face[3] - face[1] : null,
  };
}

/** A PNG whose border is mostly transparent is a cut-out (the person without background); anything else is a photo. */
export async function leaderKind(data: Buffer): Promise<LeaderKind> {
  const { data: raw, info } = await sharp(data)
    .ensureAlpha()
    .resize(64, 64, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  let clear = 0;
  let total = 0;
  for (let x = 0; x < w; x++)
    for (const y of [0, h - 1]) {
      total++;
      if (raw[(y * w + x) * 4 + 3] < 128) clear++;
    }
  for (let y = 0; y < h; y++)
    for (const x of [0, w - 1]) {
      total++;
      if (raw[(y * w + x) * 4 + 3] < 128) clear++;
    }
  return clear / total > 0.4 ? 'cutout' : 'round';
}

/** The reference's spot for a logo: its party logo, else where another logo was (it is removed), else top-left. */
export function logoSpot(analysis: Pick<ReferenceAnalysis, 'logos'>): {
  box: Box;
  spot: string;
} {
  const order = ['party', 'designer_or_company', 'other'];
  for (const owner of order)
    for (const logo of analysis.logos) {
      const box = logo.owner === owner ? asBox(logo.box) : null;
      if (box) return { box, spot: `${owner} logo spot (${logo.position})` };
    }
  return { box: DEFAULT_LOGO_SPOT, spot: 'top-left corner (no logo spot)' };
}

/**
 * The logo's exact box: as large as fits its spot at its own aspect, kept between a readable minimum and a
 * modest maximum of the canvas, pushed to the spot's outer side (a spot on the left aligns left), inside margins.
 */
export function fitLogo(
  spot: Box,
  logoAspect: number,
  canvas: { width: number; height: number },
): Box {
  const { width: W, height: H } = canvas;
  const [sw, sh] = [(spot[2] - spot[0]) * W, (spot[3] - spot[1]) * H];
  let [w, h] =
    sw / sh > logoAspect ? [sh * logoAspect, sh] : [sw, sw / logoAspect];
  const side = Math.max(w, h);
  const short = Math.min(W, H);
  const scale = clamp(side, MIN_LOGO * short, MAX_LOGO * short) / side;
  [w, h] = [w * scale, h * scale];
  const centre = (spot[0] + spot[2]) / 2;
  const margin = 0.02 * short;
  let left =
    centre < 0.4
      ? spot[0] * W
      : centre > 0.6
        ? spot[2] * W - w
        : centre * W - w / 2;
  let top = ((spot[1] + spot[3]) / 2) * H - h / 2;
  left = clamp(left, margin, W - margin - w);
  top = clamp(top, margin, H - margin - h);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return [r(left / W), r(top / H), r((left + w) / W), r((top + h) / H)];
}

/**
 * The new logo exactly where the reference's logo was: as large as fits that box at its own aspect, centred in it,
 * with no resizing to a minimum or maximum, so it takes the old logo's place and size.
 */
export function fitInside(
  box: Box,
  logoAspect: number,
  canvas: { width: number; height: number },
): Box {
  const { width: W, height: H } = canvas;
  const [bw, bh] = [(box[2] - box[0]) * W, (box[3] - box[1]) * H];
  const [w, h] =
    bw / bh > logoAspect ? [bh * logoAspect, bh] : [bw, bw / logoAspect];
  const left = ((box[0] + box[2]) / 2) * W - w / 2;
  const top = ((box[1] + box[3]) / 2) * H - h / 2;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return [r(left / W), r(top / H), r((left + w) / W), r((top + h) / H)];
}

/** Each appearance of the main person in the reference, with the reference face found inside it. */
export function figureTargets(
  analysis: Pick<ReferenceAnalysis, 'people'>,
  referenceFaces: FaceBox[],
): FigureTarget[] {
  const people = analysis.people.filter((p) => p.role === 'main_subject');
  const used = new Set<FaceBox>();
  return people.flatMap((person) => {
    const box = asBox(person.box);
    if (!box) return [];
    const face =
      referenceFaces.find((f) => {
        const [cx, cy] = [
          (f.bbox[0] + f.bbox[2]) / 2,
          (f.bbox[1] + f.bbox[3]) / 2,
        ];
        return (
          !used.has(f) &&
          cx >= box[0] &&
          cx <= box[2] &&
          cy >= box[1] &&
          cy <= box[3]
        );
      }) ?? null;
    if (face) used.add(face);
    return [
      {
        shot: person.shot,
        position: person.position,
        box,
        face: face?.bbox ?? null,
        faceHeightShare: face ? face.bbox[3] - face.bbox[1] : null,
      },
    ];
  });
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const where = (b: Box) =>
  `${pct(b[0])}–${pct(b[2])} across, ${pct(b[1])}–${pct(b[3])} down`;

/** The measured placement in words, for the prompt writer and the image model. */
export function placementInWords(
  placement: Placement,
  photo: PhotoFacts | null,
): string {
  const lines: string[] = [];
  placement.figures.forEach((figure, index) => {
    const face = figure.face
      ? ` His face must sit at ${where(figure.face)}, the face ${pct(figure.faceHeightShare!)} of the canvas height (the same size as the reference face there).`
      : '';
    lines.push(
      `Person appearance ${index + 1} (${figure.shot}, ${figure.position}): fills ${where(figure.box)}.${face}`,
    );
  });
  if (photo?.faceHeightShare != null) {
    const shot =
      photo.faceHeightShare > 0.3
        ? 'a close-up'
        : photo.faceHeightShare > 0.15
          ? 'head and upper body'
          : 'most of the body';
    lines.push(
      `The person's photo shows ${shot} (face ${pct(photo.faceHeightShare)} of its height): for appearances showing more of the body than the photo, continue the body naturally in matching clothes, at true proportions for the face size above.`,
    );
  }
  if (placement.logo)
    lines.push(
      `The party logo is already placed in IMAGE 1 at ${where(placement.logo.box)}${placement.logoMode === 'replace' ? ", where the reference's own logo was (that one is covered and must not come back anywhere)" : ''}: keep it exactly there, at that size, unchanged.`,
    );
  if (placement.leaderSlots?.length) {
    const shapes = { round: 'round frame', frame: 'frame', cutout: 'cut-out' };
    lines.push(
      `The supporting leaders are already placed in IMAGE 1 exactly where the reference's own leaders were, in the same frames: ${placement.leaderSlots.map((s, i) => `leader ${i + 1} at ${where(s.cell)} (${shapes[s.shape]})`).join('; ')}. Keep every frame, ring, border, size and position exactly as in the reference; nothing of the original leaders may remain.`,
    );
    if (placement.emptySlots?.length)
      lines.push(
        `No leader is given for the reference's leader place(s) at ${placement.emptySlots.map((s) => where(s.cell)).join('; ')}: remove the leader there along with its frame, and continue the background.`,
      );
  } else if (placement.leaders.length) {
    const kinds = placement.leaderKinds ?? [];
    const looks = placement.leaders.map(
      (box, i) =>
        `leader ${i + 1} at ${where(box)} (${kinds[i] === 'cutout' ? 'a cut-out portrait, fading out at its lower edge' : 'a round photo with a soft faded edge, no ring or outline'})`,
    );
    lines.push(
      `The supporting leaders are already placed in IMAGE 1, small, at the top: ${looks.join('; ')}. Keep them exactly there, unchanged; let the background flow behind them in the poster's colours, with no new frame or box around them.`,
    );
  }
  return lines.join('\n');
}

/** Mean colour of the poster around a box (the box grown by half its size each way): the ground an item sits on. */
async function groundUnder(
  poster: Buffer,
  box: Box,
  W: number,
  H: number,
): Promise<Rgb> {
  const [bw, bh] = [box[2] - box[0], box[3] - box[1]];
  const left = Math.floor(Math.max(0, box[0] - bw / 2) * W);
  const top = Math.floor(Math.max(0, box[1] - bh / 2) * H);
  const right = Math.ceil(Math.min(1, box[2] + bw / 2) * W);
  const bottom = Math.ceil(Math.min(1, box[3] + bh / 2) * H);
  const { channels } = await sharp(poster)
    .extract({
      left,
      top,
      width: Math.max(1, Math.min(W - left, right - left)),
      height: Math.max(1, Math.min(H - top, bottom - top)),
    })
    .stats();
  return [channels[0].mean, channels[1].mean, channels[2].mean].map(
    Math.round,
  ) as Rgb;
}

/** The poster around a box (grown by half its size each way), as an image. */
async function regionOf(poster: Buffer, box: Box, W: number, H: number) {
  const [bw, bh] = [box[2] - box[0], box[3] - box[1]];
  const left = Math.floor(Math.max(0, box[0] - bw / 2) * W);
  const top = Math.floor(Math.max(0, box[1] - bh / 2) * H);
  const right = Math.ceil(Math.min(1, box[2] + bw / 2) * W);
  const bottom = Math.ceil(Math.min(1, box[3] + bh / 2) * H);
  return sharp(poster)
    .extract({
      left,
      top,
      width: Math.max(1, Math.min(W - left, right - left)),
      height: Math.max(1, Math.min(H - top, bottom - top)),
    })
    .png()
    .toBuffer();
}

/** Mean colour of an image's visible pixels (transparent ones left out). */
async function visibleMean(image: Buffer): Promise<Rgb> {
  const { data } = await sharp(image)
    .ensureAlpha()
    .resize(48, 48, { fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const sum = [0, 0, 0];
  let weight = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    sum[0] += data[i] * a;
    sum[1] += data[i + 1] * a;
    sum[2] += data[i + 2] * a;
    weight += a;
  }
  return sum.map((v) => Math.round(v / Math.max(weight, 1e-6))) as Rgb;
}

/** A leader cut-out fitted into its cell, standing on the cell's bottom, its cut-off lower edge fading out. */
async function fittedCutout(
  data: Buffer,
  cell: Box,
  W: number,
  H: number,
): Promise<{ image: Buffer; box: Box }> {
  const trimmed = await sharp(data)
    .ensureAlpha()
    .trim({ threshold: 1 })
    .png()
    .toBuffer()
    .catch(() => data);
  const meta = await sharp(trimmed).metadata();
  const [cw, ch] = [(cell[2] - cell[0]) * W, (cell[3] - cell[1]) * H];
  const scale = Math.min(cw / (meta.width ?? 1), ch / (meta.height ?? 1));
  const w = Math.max(8, Math.round((meta.width ?? 1) * scale));
  const h = Math.max(8, Math.round((meta.height ?? 1) * scale));
  const fade = `<svg width="${w}" height="${h}"><defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0.78" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#f)"/></svg>`;
  const image = await sharp(trimmed)
    .resize(w, h, { fit: 'fill' })
    .composite([{ input: Buffer.from(fade), blend: 'dest-in' }])
    .png()
    .toBuffer();
  const left = ((cell[0] + cell[2]) / 2) * W - w / 2;
  const top = cell[3] * H - h;
  return { image, box: [left / W, top / H, (left + w) / W, (top + h) / H] };
}

/**
 * The reference's old logo covered with the colour round it, feathered, so the image model repaints the spot as
 * background instead of keeping the old logo under the new one.
 */
async function coverBox(poster: Buffer, box: Box, W: number, H: number) {
  const ground = await groundUnder(poster, box, W, H);
  const grow = 0.15;
  const [bw, bh] = [box[2] - box[0], box[3] - box[1]];
  const left = Math.round(Math.max(0, box[0] - bw * grow) * W);
  const top = Math.round(Math.max(0, box[1] - bh * grow) * H);
  const width = Math.max(
    4,
    Math.round(Math.min(1 - left / W, bw * (1 + 2 * grow)) * W),
  );
  const height = Math.max(
    4,
    Math.round(Math.min(1 - top / H, bh * (1 + 2 * grow)) * H),
  );
  const feather = Math.max(2, Math.round(Math.min(width, height) * 0.12));
  const patch = await sharp({
    create: {
      width: width + feather * 4,
      height: height + feather * 4,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([
      {
        input: Buffer.from(
          `<svg width="${width + feather * 4}" height="${height + feather * 4}"><rect x="${feather * 2}" y="${feather * 2}" width="${width}" height="${height}" rx="${feather}" fill="${toHex(ground)}"/></svg>`,
        ),
      },
    ])
    .blur(feather)
    .png()
    .toBuffer();
  return { input: patch, left: left - feather * 2, top: top - feather * 2 };
}

/**
 * The logo and leader photos pasted at their boxes so they sit in the poster: each with a soft shadow on a light
 * background or a soft glow on a dark one, made from its own shape. Used for the draft the image model sees and
 * again on its result, so the logo and faces are the originals, crisp, exactly where planned.
 */
export async function pasteBlended(
  poster: Buffer,
  placement: Placement,
  overlays: {
    logo?: Buffer;
    leaders: Buffer[];
    /** Each leader photo's face, so the round crop is around it. */
    leaderFaces?: (readonly number[] | null)[];
    /** The poster's colours, most prominent first: rings, shadows and glows are taken from them. */
    palette?: Rgb[];
    /** Cover the reference's old logo (the draft only). */
    cover?: boolean;
    /** Leaders already cut out and cropped to head and shoulders; drawn in `leaderStyle` instead of as photos. */
    busts?: (Bust | null)[];
    leaderStyle?: LeaderStyle;
  },
  /** The image the slots' frame colours are read from: the reference (old leaders still in it). Defaults to `poster`. */
  slotSource?: Buffer,
): Promise<Buffer> {
  const { width: W = 1024, height: H = 1024 } = await sharp(poster).metadata();
  const palette = overlays.palette ?? [];
  const items: { image: Buffer; box: Box; halo?: 'soft' | 'rim' | 'none' }[] =
    [];
  if (overlays.logo && placement.logo) {
    const [x1, y1, x2, y2] = placement.logo.box;
    items.push({
      image: await sharp(overlays.logo)
        .resize(
          Math.max(8, Math.round((x2 - x1) * W)),
          Math.max(8, Math.round((y2 - y1) * H)),
          { fit: 'fill' },
        )
        .png()
        .toBuffer(),
      box: placement.logo.box,
    });
  }
  for (const [index, cell] of placement.leaders.entries()) {
    const photo = overlays.leaders[index];
    if (!photo) continue;
    const kind = placement.leaderKinds?.[index] ?? 'round';
    const ground = await groundUnder(poster, cell, W, H);
    const bust = overlays.busts?.[index];
    const slot = placement.leaderSlots?.[index];
    if (bust && slot) {
      // Into the old leader's place: the poster's look there is the old leader's look (e.g. a sepia treatment).
      const around = await lookOf(await regionOf(poster, slot.cell, W, H));
      let toned = await matchLook(bust.image, around);
      const [r, g, b] = gradeTowards(await visibleMean(toned), ground);
      toned = await sharp(toned)
        .linear([r, g, b, 1], [0, 0, 0, 0])
        .png()
        .toBuffer();
      items.push(
        await drawInSlot(
          { ...bust, image: toned },
          slot,
          slotSource ?? poster,
          {
            width: W,
            height: H,
          },
        ),
      );
      continue;
    }
    if (bust) {
      // The poster's look around the cell (saturation, contrast), then its colour cast, then its style.
      const around = await lookOf(await regionOf(poster, cell, W, H));
      let toned = await matchLook(bust.image, around);
      const [r, g, b] = gradeTowards(await visibleMean(toned), ground);
      toned = await sharp(toned)
        .linear([r, g, b, 1], [0, 0, 0, 0])
        .png()
        .toBuffer();
      items.push(
        await drawLeader(
          { ...bust, image: toned },
          cell,
          overlays.leaderStyle ?? 'bust',
          palette,
          lightnessOf(ground),
          { width: W, height: H },
        ),
      );
      continue;
    }
    let item: { image: Buffer; box: Box };
    if (kind === 'cutout') item = await fittedCutout(photo, cell, W, H);
    else {
      const size = Math.round(
        Math.min((cell[2] - cell[0]) * W, (cell[3] - cell[1]) * H),
      );
      if (size < 16) continue;
      const [cx, cy] = [
        ((cell[0] + cell[2]) / 2) * W,
        ((cell[1] + cell[3]) / 2) * H,
      ];
      item = {
        image: await roundPhoto(
          photo,
          size,
          overlays.leaderFaces?.[index],
          null,
        ),
        box: [
          (cx - size / 2) / W,
          (cy - size / 2) / H,
          (cx + size / 2) / W,
          (cy + size / 2) / H,
        ],
      };
    }
    // The poster's shade: a quarter of the way to its colour cast and brightness, never the face's own colours.
    const [r, g, b] = gradeTowards(await visibleMean(item.image), ground);
    item.image = await sharp(item.image)
      .ensureAlpha()
      .linear([r, g, b, 1], [0, 0, 0, 0])
      .png()
      .toBuffer();
    items.push(item);
  }

  const layers: OverlayOptions[] = [];
  for (const item of items) {
    if (item.halo === 'none') {
      // Already in the reference's own frame: no shadow or glow of ours.
      layers.push({
        input: item.image,
        left: Math.round(item.box[0] * W),
        top: Math.round(item.box[1] * H),
      });
      continue;
    }
    const meta = await sharp(item.image).metadata();
    const [w, h] = [meta.width ?? 1, meta.height ?? 1];
    const left = Math.round(item.box[0] * W);
    const top = Math.round(item.box[1] * H);
    const light = lightnessOf(await groundUnder(poster, item.box, W, H)) > 0.55;
    const blur = Math.max(2, Math.round(Math.min(w, h) * 0.06));
    const pad = blur * 3;
    // The item's own shape, tinted, blurred: a shadow below-right on light ground, a glow all round on dark.
    const alpha = await sharp(item.image).extractChannel(3).toBuffer();
    const [tr, tg, tb] = haloColour(palette, light);
    const tint = { r: tr, g: tg, b: tb };
    const strength = light ? 0.35 : 0.45;
    const shape = await sharp({
      create: { width: w, height: h, channels: 3, background: tint },
    })
      .joinChannel(alpha)
      .png()
      .toBuffer();
    const halo = await sharp(shape)
      .extend({
        top: pad,
        bottom: pad,
        left: pad,
        right: pad,
        background: { ...tint, alpha: 0 },
      })
      .blur(blur)
      .linear([1, 1, 1, strength], [0, 0, 0, 0])
      .png()
      .toBuffer();
    const offset = light ? Math.round(blur * 0.6) : 0;
    layers.push({
      input: halo,
      left: left - pad + offset,
      top: top - pad + offset,
    });
    if (item.halo === 'rim') {
      // A thin light rim from the upper left, in the poster's lightest colour, so the cut-out catches its light.
      const [lr, lg, lb] = haloColour(palette, false);
      const rimBlur = Math.max(1, Math.round(Math.min(w, h) * 0.012));
      const rimPad = rimBlur * 3 + 2;
      const rim = await sharp({
        create: {
          width: w,
          height: h,
          channels: 3,
          background: { r: lr, g: lg, b: lb },
        },
      })
        .joinChannel(alpha)
        .extend({
          top: rimPad,
          bottom: rimPad,
          left: rimPad,
          right: rimPad,
          background: { r: lr, g: lg, b: lb, alpha: 0 },
        })
        .blur(rimBlur)
        .linear([1, 1, 1, 0.9], [0, 0, 0, 0])
        .png()
        .toBuffer();
      const shift = Math.max(1, Math.round(Math.min(w, h) * 0.012));
      layers.push({
        input: rim,
        left: left - rimPad - shift,
        top: top - rimPad - shift,
      });
    }
    layers.push({ input: item.image, left, top });
  }
  if (overlays.cover && placement.cover)
    layers.unshift(await coverBox(poster, placement.cover, W, H));
  // Layers may reach past the edge (halos): sharp refuses those, so the canvas is padded and cropped back.
  const margin = 200;
  return sharp(poster)
    .extend({
      top: margin,
      bottom: margin,
      left: margin,
      right: margin,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .composite(
      layers.map((l) => ({
        ...l,
        left: (l.left ?? 0) + margin,
        top: (l.top ?? 0) + margin,
      })),
    )
    .png()
    .toBuffer()
    .then((padded) =>
      sharp(padded)
        .extract({ left: margin, top: margin, width: W, height: H })
        .png()
        .toBuffer(),
    );
}
