import sharp, { type OverlayOptions } from 'sharp';
import type { ImageInput } from '../ai/image-models.service.js';
import type { ReferenceAnalysis } from './reference.schema.js';

type Box = [number, number, number, number];

/** Where leaders go when the reference has no leader spots: a row along the top right. */
const DEFAULT_LEADER_BOX: Box = [0.6, 0.02, 0.98, 0.16];
/** Where the logo goes when the reference has none. */
const DEFAULT_LOGO_BOX: Box = [0.02, 0.02, 0.18, 0.14];
const RING = '#FF9933';

const asBox = (value: number[]): Box | null =>
  value.length === 4 && value[2] > value[0] && value[3] > value[1]
    ? ([value[0], value[1], value[2], value[3]].map((v) =>
        Math.min(1, Math.max(0, v)),
      ) as Box)
    : null;

/**
 * One cell per leader, left to right: the reference's leader spots split into as many cells as they show, in order,
 * then the default row for any left over.
 */
export function leaderCells(
  analysis: Pick<ReferenceAnalysis, 'leader_spots'>,
  count: number,
): Box[] {
  const cells: Box[] = [];
  const split = (box: Box, parts: number) => {
    const width = (box[2] - box[0]) / parts;
    for (let i = 0; i < parts && cells.length < count; i++)
      cells.push([
        box[0] + i * width,
        box[1],
        box[0] + (i + 1) * width,
        box[3],
      ]);
  };
  for (const spot of analysis.leader_spots) {
    const box = asBox(spot.box);
    if (box) split(box, Math.max(1, Math.round(spot.count)));
  }
  if (cells.length < count) split(DEFAULT_LEADER_BOX, count - cells.length);
  return cells.slice(0, count);
}

/** The reference's party logo spot (or any logo spot), else the top-left corner. */
export function logoBox(analysis: Pick<ReferenceAnalysis, 'logos'>): Box {
  const spots = [...analysis.logos].sort(
    (a, b) => Number(b.owner === 'party') - Number(a.owner === 'party'),
  );
  for (const spot of spots) {
    const box = asBox(spot.box);
    if (box) return box;
  }
  return DEFAULT_LOGO_BOX;
}

/**
 * The square of the photo a round portrait shows: head and shoulders around the face (the face about 40% of the
 * square, set a little above centre), kept inside the photo. Null without a face.
 */
export function portraitSquare(
  width: number,
  height: number,
  face: readonly number[] | null | undefined,
): { left: number; top: number; width: number; height: number } | null {
  if (!face) return null;
  const faceHeight = (face[3] - face[1]) * height;
  const side = Math.round(Math.min(width, height, faceHeight * 2.5));
  const cx = ((face[0] + face[2]) / 2) * width;
  const cy = ((face[1] + face[3]) / 2) * height + faceHeight * 0.3;
  const left = Math.round(Math.min(width - side, Math.max(0, cx - side / 2)));
  const top = Math.round(Math.min(height - side, Math.max(0, cy - side / 2)));
  return { left, top, width: side, height: side };
}

/**
 * A round crop of the photo, around the face when it is known, else around what draws the eye. With a ring colour it
 * gets a coloured ring (v1); without one its edge fades softly into the poster, no outline (v2).
 */
export async function roundPhoto(
  photo: Buffer,
  size: number,
  face?: readonly number[] | null,
  ringColour: string | null = RING,
): Promise<Buffer> {
  const ring = ringColour ? Math.max(3, Math.round(size * 0.04)) : 0;
  const inner = size - ring * 2;
  const meta = await sharp(photo).metadata();
  const square = portraitSquare(meta.width ?? 0, meta.height ?? 0, face);
  const source = square ? await sharp(photo).extract(square).toBuffer() : photo;
  const r = inner / 2;
  const mask = ringColour
    ? `<svg width="${inner}" height="${inner}"><circle cx="${r}" cy="${r}" r="${r}"/></svg>`
    : `<svg width="${inner}" height="${inner}"><defs><radialGradient id="g"><stop offset="0.86" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><circle cx="${r}" cy="${r}" r="${r}" fill="url(#g)"/></svg>`;
  const portrait = await sharp(source)
    .resize(inner, inner, { fit: 'cover', position: sharp.strategy.attention })
    .ensureAlpha()
    .composite([{ input: Buffer.from(mask), blend: 'dest-in' }])
    .png()
    .toBuffer();
  if (!ringColour) return portrait;
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([
      {
        input: Buffer.from(
          `<svg width="${size}" height="${size}"><circle cx="${r + ring}" cy="${r + ring}" r="${size / 2}" fill="${ringColour}"/></svg>`,
        ),
      },
      { input: portrait, left: ring, top: ring },
    ])
    .png()
    .toBuffer();
}

/**
 * Pastes the real leader photos (round, ringed) and logo onto a generated poster, at the reference's spots: the
 * fallback when the image model did not keep them as they are.
 */
export async function pasteOverlays(
  poster: Buffer,
  analysis: Pick<ReferenceAnalysis, 'leader_spots' | 'logos'>,
  overlays: { logo?: ImageInput; leaders: ImageInput[] },
): Promise<Buffer> {
  const { width = 1024, height = 1024 } = await sharp(poster).metadata();
  const layers: OverlayOptions[] = [];
  const cells = leaderCells(analysis, overlays.leaders.length);
  for (const [index, cell] of cells.entries()) {
    const [x1, y1, x2, y2] = [
      cell[0] * width,
      cell[1] * height,
      cell[2] * width,
      cell[3] * height,
    ];
    const size = Math.round(Math.min(x2 - x1, y2 - y1) * 0.92);
    if (size < 16) continue;
    layers.push({
      input: await roundPhoto(overlays.leaders[index].data, size),
      left: Math.round((x1 + x2 - size) / 2),
      top: Math.round((y1 + y2 - size) / 2),
    });
  }
  if (overlays.logo) {
    const [x1, y1, x2, y2] = logoBox(analysis);
    const [boxWidth, boxHeight] = [
      Math.max(16, Math.round((x2 - x1) * width)),
      Math.max(16, Math.round((y2 - y1) * height)),
    ];
    const logo = await sharp(overlays.logo.data)
      .resize(boxWidth, boxHeight, { fit: 'inside' })
      .png()
      .toBuffer();
    const meta = await sharp(logo).metadata();
    layers.push({
      input: logo,
      left: Math.round(x1 * width + (boxWidth - (meta.width ?? boxWidth)) / 2),
      top: Math.round(
        y1 * height + (boxHeight - (meta.height ?? boxHeight)) / 2,
      ),
    });
  }
  return sharp(poster).composite(layers).png().toBuffer();
}
