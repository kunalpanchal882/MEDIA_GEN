import sharp from 'sharp';
import {
  haloColour,
  lightnessOf,
  ringColour,
  saturationOf,
  toHex,
  type Box,
  type Rgb,
} from './branding.js';
import type { ReferenceAnalysis } from './reference.schema.js';

/**
 * How the leaders are shown, from the poster's own look:
 * - badge: round, filled with the poster's colours behind the cut-out, a thin ring in its accent (posters that show
 *   leaders in round spots);
 * - rim: cut-out busts with a light rim and glow (dark, cinematic posters);
 * - bust: cut-out busts fading out at the bottom into the background, no frame (light, clean posters).
 */
export type LeaderStyle = 'badge' | 'rim' | 'bust';

/** A leader cut out of their background and cropped to head and shoulders, with where the face is in the crop. */
export interface Bust {
  image: Buffer;
  /** The face in the crop, as fractions. */
  face: Box;
  /** Where the transparency came from: the PNG itself, or a mask laid over the original photo. */
  source: 'transparent' | 'masked';
}

/** Head and shoulders around the face: 0.6 face heights above it, 1.6 below (to the chest), 3.2 wide. */
const ABOVE = 0.6;
const BELOW = 1.6;
const WIDE = 3.2;
/** A bust's height in face heights, and so its aspect. */
export const BUST_FACES = ABOVE + 1 + BELOW;

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

/** The poster's leader style: round spots in the reference make badges; else dark posters get rims, light ones busts. */
export function chooseLeaderStyle(
  analysis: Pick<ReferenceAnalysis, 'leader_spots'>,
  topLightness: number,
): LeaderStyle {
  if (analysis.leader_spots.some((s) => /round|circle|ring/i.test(s.shape)))
    return 'badge';
  return topLightness < 0.42 ? 'rim' : 'bust';
}

/**
 * The original photo with the transparency of a background-removed copy, so not one pixel of the leader is redrawn:
 * only the mask comes from the copy. The copy may come back slightly moved or rescaled, so its mask is lined up on the
 * original by the two face boxes. Null when the faces differ too much in size for that to be the same framing.
 */
export async function maskOriginal(
  original: Buffer,
  originalFace: readonly number[],
  cutout: Buffer,
  cutoutFace: readonly number[] | null,
): Promise<Buffer | null> {
  if (!cutoutFace) return null;
  const { width: W = 1, height: H = 1 } = await sharp(original).metadata();
  const { width: cw = 1, height: ch = 1 } = await sharp(cutout).metadata();
  const px = (f: readonly number[], w: number, h: number) => ({
    cx: ((f[0] + f[2]) / 2) * w,
    cy: ((f[1] + f[3]) / 2) * h,
    w: (f[2] - f[0]) * w,
    h: (f[3] - f[1]) * h,
  });
  const o = px(originalFace, W, H);
  const c = px(cutoutFace, cw, ch);
  const scale = (o.w / c.w + o.h / c.h) / 2;
  if (Math.abs(o.w / c.w - o.h / c.h) / scale > 0.15) return null;
  const [sw, sh] = [Math.round(cw * scale), Math.round(ch * scale)];
  const left = Math.round(o.cx - c.cx * scale);
  const top = Math.round(o.cy - c.cy * scale);
  const alpha = await sharp(cutout)
    .ensureAlpha()
    .extractChannel(3)
    .resize(sw, sh, { fit: 'fill' })
    .toBuffer();
  // Place the mask on a canvas big enough for any offset, then cut the original's frame out of it.
  const margin = Math.max(sw, sh, W, H);
  const big = await sharp({
    create: {
      width: W + margin * 2,
      height: H + margin * 2,
      channels: 3,
      background: { r: 0, g: 0, b: 0 },
    },
  })
    .composite([{ input: alpha, left: left + margin, top: top + margin }])
    .greyscale()
    .png()
    .toBuffer();
  const mask = await sharp(big)
    .extract({ left: margin, top: margin, width: W, height: H })
    .extractChannel(0)
    .toBuffer();
  return withAlpha(original, mask);
}

/**
 * The leader as a clean head-and-shoulders cut-out: edges pulled in slightly and softened (no light fringe from the
 * old background), cropped around the face so every leader is framed the same.
 */
export async function bustOf(
  cutout: Buffer,
  face: readonly number[],
  source: Bust['source'],
): Promise<Bust> {
  const { width: W = 1, height: H = 1 } = await sharp(cutout).metadata();
  // Edge clean-up: a light blur of the mask, then a curve that drops the faint outer pixels.
  const alpha = await sharp(cutout)
    .ensureAlpha()
    .extractChannel(3)
    .blur(0.8)
    .linear(1.25, -0.2 * 255)
    .toBuffer();
  const clean = await withAlpha(cutout, alpha);

  const fh = (face[3] - face[1]) * H;
  const fcx = ((face[0] + face[2]) / 2) * W;
  const [cw, ch] = [Math.round(fh * WIDE), Math.round(fh * BUST_FACES)];
  const left = Math.round(fcx - cw / 2);
  const top = Math.round(face[1] * H - fh * ABOVE);
  // The crop may reach past the photo (a tight portrait): pad with transparency, never squash.
  const pad = {
    left: Math.max(0, -left),
    top: Math.max(0, -top),
    right: Math.max(0, left + cw - W),
    bottom: Math.max(0, top + ch - H),
  };
  // Two steps: sharp would crop before padding in one pipeline.
  const padded = await sharp(clean)
    .extend({ ...pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const image = await sharp(padded)
    .extract({
      left: left + pad.left,
      top: top + pad.top,
      width: cw,
      height: ch,
    })
    .png()
    .toBuffer();
  const fw = (face[2] - face[0]) * W;
  return {
    image,
    face: [
      (cw - fw) / 2 / cw,
      ABOVE / BUST_FACES,
      (cw + fw) / 2 / cw,
      (ABOVE + 1) / BUST_FACES,
    ],
    source,
  };
}

/**
 * The image's colours with this alpha channel. Two steps: in one pipeline sharp removes the alpha after joining it,
 * which silently drops the new one.
 */
async function withAlpha(image: Buffer, alpha: Buffer): Promise<Buffer> {
  const rgb = await sharp(image).removeAlpha().png().toBuffer();
  return sharp(rgb).joinChannel(alpha).png().toBuffer();
}

/** A size×size transparent canvas with the part of an image that falls inside it, at (left, top). */
async function placeOn(
  size: number,
  image: Buffer,
  w: number,
  h: number,
  left: number,
  top: number,
): Promise<Buffer> {
  const x0 = Math.max(0, -left);
  const y0 = Math.max(0, -top);
  const x1 = Math.min(w, size - left);
  const y1 = Math.min(h, size - top);
  const canvas = sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  });
  if (x1 <= x0 || y1 <= y0) return canvas.png().toBuffer();
  const part = await sharp(image)
    .extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 })
    .png()
    .toBuffer();
  return canvas
    .composite([{ input: part, left: left + x0, top: top + y0 }])
    .png()
    .toBuffer();
}

/** Mean colour and saturation of a region's visible pixels. */
export async function lookOf(
  image: Buffer,
): Promise<{ mean: Rgb; saturation: number; contrast: number }> {
  const { data } = await sharp(image)
    .ensureAlpha()
    .resize(64, 64, { fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const sum = [0, 0, 0];
  let [weight, sat, lum, lum2] = [0, 0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    if (a < 0.05) continue;
    const c: Rgb = [data[i], data[i + 1], data[i + 2]];
    c.forEach((v, k) => (sum[k] += v * a));
    sat += saturationOf(c) * a;
    const l = lightnessOf(c);
    lum += l * a;
    lum2 += l * l * a;
    weight += a;
  }
  const w = Math.max(weight, 1e-6);
  const meanL = lum / w;
  return {
    mean: sum.map((v) => Math.round(v / w)) as Rgb,
    saturation: sat / w,
    contrast: Math.sqrt(Math.max(0, lum2 / w - meanL * meanL)),
  };
}

/**
 * The leader moved part of the way to the poster's look around it: saturation and contrast (a vivid photo on a muted
 * sepia poster is what makes it look pasted), and a light film grain at the poster's scale so it is not sharper than
 * what is around it. Never far enough to change the person.
 */
export async function matchLook(
  bust: Buffer,
  ground: { saturation: number; contrast: number },
): Promise<Buffer> {
  const own = await lookOf(bust);
  const saturation = clamp(
    1 + (ground.saturation / Math.max(own.saturation, 0.02) - 1) * 0.45,
    0.55,
    1.1,
  );
  const contrast = clamp(
    1 + (ground.contrast / Math.max(own.contrast, 0.02) - 1) * 0.3,
    0.85,
    1.1,
  );
  const meta = await sharp(bust).metadata();
  const [w, h] = [meta.width ?? 1, meta.height ?? 1];
  const alpha = await sharp(bust).ensureAlpha().extractChannel(3).toBuffer();
  const offset = 128 * (1 - contrast);
  const rgb = await sharp(bust)
    .removeAlpha()
    .modulate({ saturation })
    .linear([contrast, contrast, contrast], [offset, offset, offset])
    .png()
    .toBuffer();
  // Grain: soft-light noise kept inside the leader's own shape.
  const noise = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const v = clamp(128 + Math.round((Math.random() - 0.5) * 22), 0, 255);
    noise[i * 3] = noise[i * 3 + 1] = noise[i * 3 + 2] = v;
  }
  const grain = await sharp(noise, {
    raw: { width: w, height: h, channels: 3 },
  })
    .png()
    .toBuffer();
  // Separate steps: sharp joins channels before compositing within one pipeline.
  const grained = await sharp(rgb)
    .composite([{ input: grain, blend: 'soft-light' }])
    .png()
    .toBuffer();
  return withAlpha(grained, alpha);
}

/**
 * One leader drawn in the poster's style into its cell. Every leader gets the same face height (the cell's height
 * sets it) and the face at the same height in the cell, so a row of them shares one eye line.
 */
export async function drawLeader(
  bust: Bust,
  cell: Box,
  style: LeaderStyle,
  palette: Rgb[],
  groundLightness: number,
  canvas: { width: number; height: number },
): Promise<{ image: Buffer; box: Box; halo: 'soft' | 'rim' }> {
  const { width: W, height: H } = canvas;
  const [cw, ch] = [(cell[2] - cell[0]) * W, (cell[3] - cell[1]) * H];
  const meta = await sharp(bust.image).metadata();
  const [bw, bh] = [meta.width ?? 1, meta.height ?? 1];

  if (style === 'badge') {
    const size = Math.round(Math.min(cw, ch));
    // Face a third of the circle, a little above its centre: the bust is scaled to that and centred on the face.
    const faceH = size * 0.36;
    const scale = faceH / ((bust.face[3] - bust.face[1]) * bh);
    const [sw, sh] = [Math.round(bw * scale), Math.round(bh * scale)];
    const faceCx = ((bust.face[0] + bust.face[2]) / 2) * sw;
    const faceTop = bust.face[1] * sh;
    const left = Math.round(size / 2 - faceCx);
    const top = Math.round(size * 0.24 - faceTop);
    const scaled = await sharp(bust.image)
      .resize(sw, sh, { fit: 'fill' })
      .png()
      .toBuffer();
    const accent = ringColour(palette, groundLightness);
    const light = haloColour(palette, false);
    const ring = Math.max(2, Math.round(size * 0.025));
    const r = size / 2;
    // Behind the leader: a gradient in the poster's own colours (light at the top, its accent at the bottom).
    const fill = `<svg width="${size}" height="${size}"><defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${toHex(light)}"/><stop offset="1" stop-color="${toHex(accent)}" stop-opacity="0.85"/></linearGradient></defs><circle cx="${r}" cy="${r}" r="${r - ring}" fill="url(#b)"/></svg>`;
    // The bust may reach past the circle: only the part inside the circle's square is placed.
    const placed = await placeOn(size, scaled, sw, sh, left, top);
    const inside = await sharp(placed)
      .composite([
        {
          input: Buffer.from(
            `<svg width="${size}" height="${size}"><circle cx="${r}" cy="${r}" r="${r - ring}"/></svg>`,
          ),
          blend: 'dest-in',
        },
      ])
      .png()
      .toBuffer();
    const image = await sharp(Buffer.from(fill))
      .composite([
        { input: inside },
        {
          input: Buffer.from(
            `<svg width="${size}" height="${size}"><circle cx="${r}" cy="${r}" r="${r - ring / 2}" fill="none" stroke="${toHex(accent)}" stroke-width="${ring}"/></svg>`,
          ),
        },
      ])
      .png()
      .toBuffer();
    const [cx, cy] = [
      ((cell[0] + cell[2]) / 2) * W,
      ((cell[1] + cell[3]) / 2) * H,
    ];
    return {
      image,
      box: [
        (cx - size / 2) / W,
        (cy - size / 2) / H,
        (cx + size / 2) / W,
        (cy + size / 2) / H,
      ],
      halo: 'soft',
    };
  }

  // bust and rim: the cut-out itself, the cell's height for the whole bust, its lower edge fading into the poster.
  // The cell's height sets the size (so every face is the same height); the width may spill into the gap.
  const scale = Math.min(ch / bh, (cw * 1.3) / bw);
  const [w, h] = [
    Math.max(8, Math.round(bw * scale)),
    Math.max(8, Math.round(bh * scale)),
  ];
  const fade = `<svg width="${w}" height="${h}"><defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0.72" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#f)"/></svg>`;
  const image = await sharp(bust.image)
    .resize(w, h, { fit: 'fill' })
    .composite([{ input: Buffer.from(fade), blend: 'dest-in' }])
    .png()
    .toBuffer();
  const left = ((cell[0] + cell[2]) / 2) * W - w / 2;
  const top = cell[1] * H;
  return {
    image,
    box: [left / W, top / H, (left + w) / W, (top + h) / H],
    halo: style === 'rim' ? 'rim' : 'soft',
  };
}

/**
 * Leader cells moved so the row lines up with the heading on the other side of the top (its middle level with the
 * faces), when there is one and the move keeps them clear of people and inside the top band.
 */
export function alignToHeader(
  cells: Box[],
  analysis: Pick<ReferenceAnalysis, 'text_blocks' | 'people'>,
  style: LeaderStyle,
  margin = 0.015,
): Box[] {
  if (!cells.length) return cells;
  const rowLeft = Math.min(...cells.map((c) => c[0]));
  const rowRight = Math.max(...cells.map((c) => c[2]));
  const onLeft = (rowLeft + rowRight) / 2 < 0.5;
  const heading = analysis.text_blocks
    .filter((t) => !['credit', 'contact'].includes(t.role))
    .map((t) => t.box)
    .filter(
      (b) =>
        b.length === 4 && b[1] < 0.25 && (onLeft ? b[0] > 0.5 : b[2] < 0.5),
    )
    .sort((a, b) => a[1] - b[1])[0];
  if (!heading) return cells;
  // Where the face's middle sits in a cell: a third of the way down a bust, 0.42 of a badge.
  const faceAt = style === 'badge' ? 0.42 : 1.1 / BUST_FACES;
  const faceMid = (c: Box) => c[1] + (c[3] - c[1]) * faceAt;
  const dy = (heading[1] + heading[3]) / 2 - faceMid(cells[0]);
  const moved = cells.map(
    (c) =>
      [
        c[0],
        Math.max(margin, c[1] + dy),
        c[2],
        Math.max(margin, c[1] + dy) + (c[3] - c[1]),
      ] as Box,
  );
  const hitsPerson = moved.some((c) =>
    analysis.people.some((p) => {
      const b = p.box;
      return (
        b.length === 4 &&
        Math.min(c[2], b[2]) > Math.max(c[0], b[0]) &&
        Math.min(c[3], b[3]) > Math.max(c[1], b[1])
      );
    }),
  );
  return hitsPerson || Math.max(...moved.map((c) => c[3])) > 0.35
    ? cells
    : moved;
}

/** How the reference shows a leader: in a round frame, in a rectangular frame or box, or cut out on the background. */
export type SlotShape = 'round' | 'frame' | 'cutout';

/** A place in the reference where a supporting leader already is, with that leader's face when it was found. */
export interface LeaderSlot {
  cell: Box;
  face: Box | null;
  shape: SlotShape;
}

const shapeOf = (words: string): SlotShape =>
  /round|circle|circular|ring|oval/i.test(words)
    ? 'round'
    : /cut ?-?out|bust|no (frame|background)|without (a )?(frame|background)|png/i.test(
          words,
        )
      ? 'cutout'
      : 'frame';

const centreIn = (f: readonly number[], b: readonly number[]) => {
  const [cx, cy] = [(f[0] + f[2]) / 2, (f[1] + f[3]) / 2];
  return cx >= b[0] && cx <= b[2] && cy >= b[1] && cy <= b[3];
};
const asBox = (v: readonly number[]): Box | null =>
  v.length === 4 && v[2] > v[0] && v[3] > v[1]
    ? (v.map((n) => clamp(n, 0, 1)) as Box)
    : null;

/**
 * Where the reference's own leaders are, left to right: its leader spots (split into one cell per leader shown,
 * around the faces found there when there are any) and any supporting leader shown outside them.
 */
export function leaderSlots(
  analysis: Pick<ReferenceAnalysis, 'leader_spots' | 'people'>,
  referenceFaces: { bbox: readonly number[] }[],
): LeaderSlot[] {
  const slots: LeaderSlot[] = [];
  const used = new Set<number>();
  for (const spot of analysis.leader_spots) {
    const box = asBox(spot.box);
    if (!box) continue;
    const shape = shapeOf(spot.shape);
    const faces = referenceFaces
      .map((f, i) => ({ f: f.bbox, i }))
      .filter(({ f, i }) => !used.has(i) && centreIn(f, box))
      .sort((a, b) => a.f[0] - b.f[0]);
    const n = faces.length || Math.max(1, Math.round(spot.count));
    const horizontal = box[2] - box[0] >= box[3] - box[1];
    for (let k = 0; k < n; k++) {
      const cell: Box = horizontal
        ? [
            box[0] + ((box[2] - box[0]) * k) / n,
            box[1],
            box[0] + ((box[2] - box[0]) * (k + 1)) / n,
            box[3],
          ]
        : [
            box[0],
            box[1] + ((box[3] - box[1]) * k) / n,
            box[2],
            box[1] + ((box[3] - box[1]) * (k + 1)) / n,
          ];
      const face = faces[k];
      if (face) used.add(face.i);
      slots.push({
        cell,
        face: face ? (face.f.slice(0, 4) as Box) : null,
        shape,
      });
    }
  }
  for (const person of analysis.people) {
    if (person.role !== 'supporting_leader') continue;
    const box = asBox(person.box);
    if (
      !box ||
      slots.some((s) => centreIn(s.cell, box) || centreIn(box, s.cell))
    )
      continue;
    const index = referenceFaces.findIndex(
      (f, i) => !used.has(i) && centreIn(f.bbox, box),
    );
    if (index >= 0) used.add(index);
    slots.push({
      cell: box,
      face: index >= 0 ? (referenceFaces[index].bbox.slice(0, 4) as Box) : null,
      shape: shapeOf(`${person.shot} ${person.treatment}`),
    });
  }
  return slots.sort((a, b) => a.cell[0] - b.cell[0] || a.cell[1] - b.cell[1]);
}

/**
 * One more slot after the last, the same size and spacing, going towards the middle of the canvas: for a leader
 * beyond the reference's own spots. Null when it would leave the canvas.
 */
export function nextSlot(slots: LeaderSlot[]): LeaderSlot | null {
  const last = slots[slots.length - 1];
  if (!last) return null;
  const prev = slots[slots.length - 2];
  const w = last.cell[2] - last.cell[0];
  const centreX = (last.cell[0] + last.cell[2]) / 2;
  const dx = prev
    ? last.cell[0] - prev.cell[0]
    : (centreX > 0.5 ? -1 : 1) * w * 1.08;
  const dy = prev ? last.cell[1] - prev.cell[1] : 0;
  const move = (b: Box): Box => [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy];
  const cell = move(last.cell);
  if (cell[0] < 0 || cell[2] > 1 || cell[1] < 0 || cell[3] > 1) return null;
  return { cell, face: last.face ? move(last.face) : null, shape: last.shape };
}

/** Mean colour of the poster's pixels inside a region, where `keep(x, y)` (0..1 in the region) says. */
async function meanWhere(
  poster: Buffer,
  region: { left: number; top: number; width: number; height: number },
  keep: (x: number, y: number) => boolean,
): Promise<Rgb> {
  const { data, info } = await sharp(poster)
    .extract(region)
    .removeAlpha()
    .resize(48, 48, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++) {
      if (!keep(x / info.width, y / info.height)) continue;
      const i = (y * info.width + x) * info.channels;
      sum[0] += data[i];
      sum[1] += data[i + 1];
      sum[2] += data[i + 2];
      n++;
    }
  return sum.map((v) => Math.round(v / Math.max(n, 1))) as Rgb;
}

/**
 * The new leader in the old one's place, exactly: the face the same size and at the same spot as the old face, inside
 * the same frame. In a round or rectangular frame the old photo is replaced whole (the frame's inside filled with the
 * old photo's own background colour behind the new cut-out), so the ring or border around it stays as it was. A
 * cut-out leader is replaced by the new cut-out at the same scale, its lower edge fading like the old one's.
 */
export async function drawInSlot(
  bust: Bust,
  slot: LeaderSlot,
  /** Where the frame's inside colour is read: the reference, with the old leader still in it. */
  poster: Buffer,
  canvas: { width: number; height: number },
): Promise<{ image: Buffer; box: Box; halo: 'none' }> {
  const { width: W, height: H } = canvas;
  const [cx0, cy0, cx1, cy1] = [
    slot.cell[0] * W,
    slot.cell[1] * H,
    slot.cell[2] * W,
    slot.cell[3] * H,
  ];
  const [cw, ch] = [cx1 - cx0, cy1 - cy0];
  // The old face, or where a face would sit in this cell.
  const face = slot.face
    ? {
        cx: ((slot.face[0] + slot.face[2]) / 2) * W,
        cy: ((slot.face[1] + slot.face[3]) / 2) * H,
        h: (slot.face[3] - slot.face[1]) * H,
      }
    : slot.shape === 'round'
      ? { cx: (cx0 + cx1) / 2, cy: cy0 + ch * 0.42, h: Math.min(cw, ch) * 0.36 }
      : {
          cx: (cx0 + cx1) / 2,
          cy: cy0 + (ch * 1.1) / BUST_FACES,
          h: ch / BUST_FACES,
        };

  const meta = await sharp(bust.image).metadata();
  const [bw, bh] = [meta.width ?? 1, meta.height ?? 1];
  const scale = face.h / ((bust.face[3] - bust.face[1]) * bh);
  const [sw, sh] = [
    Math.max(4, Math.round(bw * scale)),
    Math.max(4, Math.round(bh * scale)),
  ];
  const scaled = await sharp(bust.image)
    .resize(sw, sh, { fit: 'fill' })
    .png()
    .toBuffer();
  const bustLeft = face.cx - ((bust.face[0] + bust.face[2]) / 2) * sw;
  const bustTop = face.cy - ((bust.face[1] + bust.face[3]) / 2) * sh;

  if (slot.shape === 'cutout') {
    // No frame: the new cut-out at the old one's scale, down to the cell's bottom, fading there.
    const bottom = Math.min(sh, Math.round(cy1 - bustTop));
    const visible = Math.max(4, bottom);
    const fade = `<svg width="${sw}" height="${visible}"><defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0.8" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="${sw}" height="${visible}" fill="url(#f)"/></svg>`;
    const image = await sharp(scaled)
      .extract({ left: 0, top: 0, width: sw, height: Math.min(sh, visible) })
      .composite([{ input: Buffer.from(fade), blend: 'dest-in' }])
      .png()
      .toBuffer();
    return {
      image,
      box: [
        bustLeft / W,
        bustTop / H,
        (bustLeft + sw) / W,
        (bustTop + Math.min(sh, visible)) / H,
      ],
      halo: 'none',
    };
  }

  // A frame: its inside. A round frame is centred on the cell when the old face sits in it, else around the face.
  let frame: {
    left: number;
    top: number;
    width: number;
    height: number;
    round: boolean;
  };
  if (slot.shape === 'round') {
    let r = (Math.min(cw, ch) / 2) * 0.9;
    let [ccx, ccy] = [(cx0 + cx1) / 2, (cy0 + cy1) / 2];
    if (Math.hypot(face.cx - ccx, face.cy - ccy) > r * 0.6) {
      r = face.h * 1.35;
      [ccx, ccy] = [face.cx, face.cy + face.h * 0.2];
    }
    frame = {
      left: ccx - r,
      top: ccy - r,
      width: r * 2,
      height: r * 2,
      round: true,
    };
  } else {
    const inset = Math.min(cw, ch) * 0.04;
    frame = {
      left: cx0 + inset,
      top: cy0 + inset,
      width: cw - inset * 2,
      height: ch - inset * 2,
      round: false,
    };
  }
  const f = {
    left: Math.max(0, Math.round(frame.left)),
    top: Math.max(0, Math.round(frame.top)),
    width: Math.max(4, Math.round(Math.min(frame.width, W - frame.left))),
    height: Math.max(4, Math.round(Math.min(frame.height, H - frame.top))),
  };
  // The old photo's own background: just inside the frame's edge, upper half (where the old body is not).
  // Read in the source's own size: the reference may not be the generated poster's size.
  const src = await sharp(poster).metadata();
  const [sx, sy] = [(src.width ?? W) / W, (src.height ?? H) / H];
  const region = {
    left: Math.min((src.width ?? W) - 1, Math.round(f.left * sx)),
    top: Math.min((src.height ?? H) - 1, Math.round(f.top * sy)),
    width: 1,
    height: 1,
  };
  region.width = Math.max(
    1,
    Math.min((src.width ?? W) - region.left, Math.round(f.width * sx)),
  );
  region.height = Math.max(
    1,
    Math.min((src.height ?? H) - region.top, Math.round(f.height * sy)),
  );
  const fill = await meanWhere(poster, region, (x, y) => {
    if (y > 0.5) return false;
    if (!frame.round) return y < 0.12 || x < 0.08 || x > 0.92;
    const d = Math.hypot(x - 0.5, y - 0.5);
    return d > 0.38 && d < 0.47;
  });
  const placed = await placeOn(
    Math.max(f.width, f.height),
    scaled,
    sw,
    sh,
    Math.round(bustLeft - f.left),
    Math.round(bustTop - f.top),
  );
  const shapeSvg = frame.round
    ? `<circle cx="${f.width / 2}" cy="${f.height / 2}" r="${Math.min(f.width, f.height) / 2}" fill="${toHex(fill)}"/>`
    : `<rect width="${f.width}" height="${f.height}" fill="${toHex(fill)}"/>`;
  const svg = `<svg width="${f.width}" height="${f.height}">${shapeSvg}</svg>`;
  const person = await sharp(placed)
    .extract({ left: 0, top: 0, width: f.width, height: f.height })
    .composite([{ input: Buffer.from(svg), blend: 'dest-in' }])
    .png()
    .toBuffer();
  const image = await sharp(Buffer.from(svg))
    .composite([{ input: person }])
    .png()
    .toBuffer();
  return {
    image,
    box: [
      f.left / W,
      f.top / H,
      (f.left + f.width) / W,
      (f.top + f.height) / H,
    ],
    halo: 'none',
  };
}
