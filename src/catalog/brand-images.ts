import sharp from 'sharp';
import { ASSET_SIZE } from './catalog.constants.js';

/** [left, top, right, bottom] as fractions of an image. */
export type Box = [number, number, number, number];

/** A leader square: head and shoulders, the face always the same size and in the same place. */
export const LEADER_FRAME = {
  /** Face heights above the face, below it (to the chest), and across: 0.6 + 1 + 1.6 = 3.2, so the frame is square. */
  above: 0.6,
  below: 1.6,
  wide: 3.2,
} as const;

/** A logo square: the logo fits inside this share of the side, centred, keeping its own shape. */
export const LOGO_FILL = 0.88;

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
const round4 = (v: number) => Math.round(v * 10000) / 10000;
const hex = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;

async function rgba(image: Buffer) {
  const { data, info } = await sharp(image)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** Share of the image's edge pixels that are see-through: high for a cut-out PNG, 0 for a photo. */
export async function clearEdgeShare(image: Buffer): Promise<number> {
  const {
    data,
    width: w,
    height: h,
  } = await rgba(
    await sharp(image)
      .ensureAlpha()
      .resize(64, 64, { fit: 'fill' })
      .png()
      .toBuffer(),
  );
  let clear = 0;
  let total = 0;
  const at = (x: number, y: number) => data[(y * w + x) * 4 + 3];
  for (let x = 0; x < w; x++)
    for (const y of [0, h - 1]) {
      total++;
      if (at(x, y) < 128) clear++;
    }
  for (let y = 1; y < h - 1; y++)
    for (const x of [0, w - 1]) {
      total++;
      if (at(x, y) < 128) clear++;
    }
  return clear / total;
}

/** The box around everything not see-through (alpha above `threshold`), in pixels; null when it is all clear. */
export async function opaqueBounds(
  image: Buffer,
  threshold = 8,
): Promise<{
  left: number;
  top: number;
  width: number;
  height: number;
} | null> {
  const { data, width, height } = await rgba(image);
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3] > threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0
    ? null
    : { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/**
 * Keys out a plain background: pixels joined to the edge and close to the edge colour become clear, with a soft
 * edge. Colours inside the logo that match the background (white inside a white-backed logo) are kept, because only
 * what is reachable from the border is removed. Returns null when the edge is not one plain colour.
 */
export async function removePlainBackground(
  image: Buffer,
): Promise<Buffer | null> {
  const { data, width: w, height: h } = await rgba(image);
  const edge: number[][] = [];
  const push = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    edge.push([data[i], data[i + 1], data[i + 2]]);
  };
  for (let x = 0; x < w; x++) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y);
    push(w - 1, y);
  }
  const median = [0, 1, 2].map((c) => {
    const values = edge.map((p) => p[c]).sort((a, b) => a - b);
    return values[values.length >> 1];
  });
  const distance = (i: number) =>
    Math.hypot(
      data[i] - median[0],
      data[i + 1] - median[1],
      data[i + 2] - median[2],
    );
  const near = edge.filter(
    (p) =>
      Math.hypot(p[0] - median[0], p[1] - median[1], p[2] - median[2]) < 30,
  ).length;
  if (near / edge.length < 0.9) return null;

  const HARD = 24;
  const SOFT = 64;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const seed = (x: number, y: number) => {
    const p = y * w + x;
    if (!seen[p] && distance(p * 4) < SOFT) {
      seen[p] = 1;
      stack.push(p);
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x, 0);
    seed(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    seed(0, y);
    seed(w - 1, y);
  }
  const out = Buffer.from(data);
  while (stack.length) {
    const p = stack.pop()!;
    const d = distance(p * 4);
    // Close to the background: clear. Between HARD and SOFT: partly clear (anti-aliased edge), and the fill stops.
    const keep = clamp((d - HARD) / (SOFT - HARD), 0, 1);
    out[p * 4 + 3] = Math.round(out[p * 4 + 3] * keep);
    if (d >= HARD) continue;
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) seed(x - 1, y);
    if (x < w - 1) seed(x + 1, y);
    if (y > 0) seed(x, y - 1);
    if (y < h - 1) seed(x, y + 1);
  }
  return sharp(out, { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer();
}

/** The most used colours of the visible pixels, most used first, as hex; near-duplicates merged. */
export async function mainColours(image: Buffer, count = 4): Promise<string[]> {
  const { data } = await rgba(
    await sharp(image).resize(128, 128, { fit: 'inside' }).png().toBuffer(),
  );
  const bins = new Map<
    number,
    { n: number; r: number; g: number; b: number }
  >();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const key =
      ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bin.n++;
    bin.r += data[i];
    bin.g += data[i + 1];
    bin.b += data[i + 2];
    bins.set(key, bin);
  }
  const picked: [number, number, number][] = [];
  for (const bin of [...bins.values()].sort((a, b) => b.n - a.n)) {
    const colour: [number, number, number] = [
      bin.r / bin.n,
      bin.g / bin.n,
      bin.b / bin.n,
    ];
    if (
      picked.some(
        (p) =>
          Math.hypot(p[0] - colour[0], p[1] - colour[1], p[2] - colour[2]) < 48,
      )
    )
      continue;
    picked.push(colour);
    if (picked.length === count) break;
  }
  return picked.map(([r, g, b]) => hex(r, g, b));
}

/** Mean colour of the visible pixels, as hex. */
export async function meanColour(image: Buffer): Promise<string | null> {
  const { data } = await rgba(
    await sharp(image).resize(128, 128, { fit: 'inside' }).png().toBuffer(),
  );
  let [n, r, g, b] = [0, 0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    n++;
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
  }
  return n ? hex(r / n, g / n, b / n) : null;
}

/**
 * A logo in the square format: trimmed of its clear margin, fitted inside `LOGO_FILL` of the side keeping its shape,
 * centred on a clear background. Returns where it sits and its own aspect.
 */
export async function squareLogo(
  image: Buffer,
  size = ASSET_SIZE,
): Promise<{ image: Buffer; aspect: number; contentBox: Box }> {
  const meta = await sharp(image).metadata();
  const bounds = (await opaqueBounds(image)) ?? {
    left: 0,
    top: 0,
    width: meta.width ?? 1,
    height: meta.height ?? 1,
  };
  const trimmed = await sharp(image)
    .ensureAlpha()
    .extract(bounds)
    .png()
    .toBuffer();
  const aspect = bounds.width / bounds.height;
  const room = Math.round(size * LOGO_FILL);
  const [w, h] =
    aspect >= 1
      ? [room, Math.max(1, Math.round(room / aspect))]
      : [Math.max(1, Math.round(room * aspect)), room];
  const fitted = await sharp(trimmed)
    .resize(w, h, { fit: 'fill', kernel: 'lanczos3' })
    .png()
    .toBuffer();
  const left = Math.floor((size - w) / 2);
  const top = Math.floor((size - h) / 2);
  const square = await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: fitted, left, top }])
    .png()
    .toBuffer();
  return {
    image: square,
    aspect: round4(aspect),
    contentBox: [
      left / size,
      top / size,
      (left + w) / size,
      (top + h) / size,
    ].map(round4) as Box,
  };
}

/**
 * A leader in the square format: head and shoulders, the face `1 / LEADER_FRAME.wide` of the side tall, centred
 * across, with `LEADER_FRAME.above` face heights over it. Parts of the frame outside the photo stay clear.
 * `face` is the face box as fractions of `image`. Returns the face box in the square.
 */
export async function squareLeader(
  image: Buffer,
  face: readonly number[],
  size = ASSET_SIZE,
): Promise<{ image: Buffer; faceBox: Box }> {
  const { width = 1, height = 1 } = await sharp(image).metadata();
  const [fx0, fy0, fx1, fy1] = [
    face[0] * width,
    face[1] * height,
    face[2] * width,
    face[3] * height,
  ];
  const faceH = Math.max(1, fy1 - fy0);
  const side = Math.round(faceH * LEADER_FRAME.wide);
  const left = Math.round((fx0 + fx1) / 2 - side / 2);
  const top = Math.round(fy0 - faceH * LEADER_FRAME.above);
  // Pad first (clear), then cut: sharp runs extract before extend inside one pipeline, so these are two steps.
  const pad = {
    left: Math.max(0, -left),
    top: Math.max(0, -top),
    right: Math.max(0, left + side - width),
    bottom: Math.max(0, top + side - height),
  };
  const padded = await sharp(image)
    .ensureAlpha()
    .extend({ ...pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const square = await sharp(padded)
    .extract({
      left: left + pad.left,
      top: top + pad.top,
      width: side,
      height: side,
    })
    .resize(size, size, { kernel: 'lanczos3' })
    .png()
    .toBuffer();
  return {
    image: square,
    faceBox: [
      (fx0 - left) / side,
      (fy0 - top) / side,
      (fx1 - left) / side,
      (fy1 - top) / side,
    ].map((v) => round4(clamp(v, 0, 1))) as Box,
  };
}

/** The image model works at 2:3 or 3:2: a photo padded to that (edges copied) keeps its mask aligned pixel for pixel. */
export async function padForCutout(image: Buffer): Promise<Buffer> {
  const { width = 1, height = 1 } = await sharp(image).metadata();
  const [tw, th] =
    width > height
      ? [
          Math.max(width, Math.round((height * 3) / 2)),
          Math.max(height, Math.round((width * 2) / 3)),
        ]
      : [
          Math.max(width, Math.round((height * 2) / 3)),
          Math.max(height, Math.round((width * 3) / 2)),
        ];
  const padX = tw - width;
  const padY = th - height;
  return sharp(image)
    .extend({
      left: Math.floor(padX / 2),
      right: Math.ceil(padX / 2),
      top: Math.floor(padY / 2),
      bottom: Math.ceil(padY / 2),
      extendWith: 'copy',
    })
    .png()
    .toBuffer();
}
