import sharp, { type OverlayOptions } from 'sharp';
import {
  toBox,
  type FigureFit,
  type LayeredTemplate,
  type LayeredTexts,
  type TemplateElement,
} from './templates.js';
import { typeset, type Box } from './typesetter.js';

export interface LayeredParts {
  /** The painted background, no text and no real people. */
  plate: Buffer;
  /** The person cut out on a transparent background (for `person` and `closeup` elements). */
  person?: Buffer;
  /** Generated poses keyed to transparency, one per `pose` element in template order. */
  poses?: Buffer[];
  /** The party logo. */
  logo: Buffer;
  /** Senior leaders' own photos for the top row, in order. Placed untouched, never generated. */
  leaders?: Buffer[];
  /**
   * The plate's paper colour (its lightest large colour cluster). A soft oval of it is laid behind a close-up's
   * head, so nothing the model painted there shows through the face.
   */
  paper?: string;
  /** A senior leader's own photo for a `portrait` element. Placed untouched, never generated. */
  heroPhoto?: Buffer;
  texts: LayeredTexts;
}

/**
 * Builds the poster the way a designer stacks layers, in the template's order. Every pixel of a real person and
 * every letter come from the inputs, so neither can drift.
 */
export async function composeLayered(
  parts: LayeredParts,
  template: LayeredTemplate,
  fontsDir: string,
): Promise<Buffer> {
  const { width, height } = template;
  const floor = template.plateFloor ?? 0;
  const plate = await sharp(parts.plate)
    .resize(width, height, { fit: 'cover', position: 'attention' })
    // Map 0..255 onto floor..255: same picture, nothing darker than the floor.
    .linear((255 - floor) / 255, floor)
    .png()
    .toBuffer();
  const person = parts.person
    ? await sharp(parts.person).trim().png().toBuffer()
    : await sharp({
        create: { width: 1, height: 1, channels: 4, background: '#0000' },
      })
        .png()
        .toBuffer();

  const layers: OverlayOptions[] = [];
  let poseIndex = 0;
  for (const element of template.elements) {
    const box = toBox(element.box, width, height);
    layers.push(
      ...(element.kind === 'pose'
        ? await poseLayer(parts.poses?.[poseIndex++], element, box)
        : await render(element, box, parts, person, template, fontsDir)),
    );
  }
  return sharp(plate).composite(layers).png().toBuffer();
}

async function render(
  element: TemplateElement,
  box: Box,
  parts: LayeredParts,
  person: Buffer,
  template: LayeredTemplate,
  fontsDir: string,
): Promise<OverlayOptions[]> {
  switch (element.kind) {
    case 'band':
      return [{ input: band(element, box, template), left: 0, top: 0 }];
    case 'person':
      return personLayer(person, element, box);
    case 'closeup':
      return closeupLayer(person, element, box, parts.paper);
    case 'portrait':
      return parts.heroPhoto
        ? portraitLayer(parts.heroPhoto, element, box, parts.paper)
        : [];
    case 'leaders': {
      const leaders = shareOf(parts.leaders ?? [], element.share);
      return leaders.length ? leaderRow(leaders, element, box) : [];
    }
    case 'pose':
      return [];
    case 'clear':
      return parts.paper
        ? [{ input: clearPatch(box, parts.paper, template), left: 0, top: 0 }]
        : [];
    case 'logo':
      return [await logoLayer(parts.logo, element.ring, box)];
    case 'text': {
      const text = (element.text ?? parts.texts[element.slot])?.trim();
      return text ? typeset(text, box, element.style, fontsDir) : [];
    }
  }
}

/** A paper-coloured patch over the box, its edges feathered into the plate. */
function clearPatch(
  box: Box,
  paper: string,
  { width, height }: LayeredTemplate,
) {
  const feather = Math.round(Math.min(box.width, box.height) * 0.08);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <defs><filter id="s" x="-20%" y="-20%" width="140%" height="140%">
        <feGaussianBlur stdDeviation="${feather}"/>
      </filter></defs>
      <rect x="${box.left + feather}" y="${box.top + feather}" width="${box.width - feather * 2}" height="${box.height - feather * 2}" fill="${paper}" filter="url(#s)"/>
    </svg>`,
  );
}

/** A colour band, fading in from above, edged with coloured rules. */
function band(
  element: Extract<TemplateElement, { kind: 'band' }>,
  box: Box,
  { width, height }: LayeredTemplate,
) {
  const fade = Math.round(box.height * element.fade);
  const total = box.height + fade;
  const rules = (element.rules ?? [])
    .map(
      (color, index) =>
        `<rect x="0" y="${box.top + index * 5}" width="${width}" height="${index ? 3 : 5}" fill="${color}"/>`,
    )
    .join('');
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${element.color}" stop-opacity="${fade ? 0 : element.opacity}"/>
        <stop offset="${(fade / total).toFixed(3)}" stop-color="${element.color}" stop-opacity="${element.opacity * 0.85}"/>
        <stop offset="1" stop-color="${element.color}" stop-opacity="${element.opacity}"/>
      </linearGradient></defs>
      <rect x="0" y="${box.top - fade}" width="${width}" height="${total}" fill="url(#b)"/>
      ${rules}
    </svg>`,
  );
}

/** The top `crop` of the trimmed cutout, fitted inside `box`. */
async function upperPart(
  person: Buffer,
  crop: number,
  box: Box,
  fit: FigureFit = 'inside',
) {
  if (fit === 'fill') {
    // The framing first (head down to `crop`), its empty sides trimmed, so the box is filled by the figure itself.
    const full = await sharp(person).metadata();
    const framed = await sharp(person)
      .extract({
        left: 0,
        top: 0,
        width: full.width,
        height: Math.max(1, Math.round(full.height * crop)),
      })
      .png()
      .toBuffer();
    person = await sharp(framed)
      .trim()
      .png()
      .toBuffer()
      .catch(() => framed);
    const meta = await sharp(person).metadata();
    // The box's proportions cut out of the figure from the head down (or, for a figure too short, centred across).
    const height = Math.round((meta.width * box.height) / box.width);
    const region =
      height <= meta.height
        ? { left: 0, top: 0, width: meta.width, height: Math.max(1, height) }
        : (() => {
            const width = Math.max(
              1,
              Math.round((meta.height * box.width) / box.height),
            );
            return {
              left: Math.round((meta.width - width) / 2),
              top: 0,
              width,
              height: meta.height,
            };
          })();
    return sharp(person)
      .extract(region)
      .resize({ width: box.width, height: box.height, fit: 'fill' })
      .png()
      .toBuffer({ resolveWithObject: true });
  }
  const meta = await sharp(person).metadata();
  return sharp(person)
    .extract({
      left: 0,
      top: 0,
      width: meta.width,
      height: Math.max(1, Math.round(meta.height * crop)),
    })
    .resize({ width: box.width, height: box.height, fit: 'inside' })
    .png()
    .toBuffer({ resolveWithObject: true });
}

/**
 * The person bottom-aligned and centred in their box, lifted off the background by a soft light halo and a
 * shadow on the side away from the light, as designers do with cutouts.
 */
async function personLayer(
  person: Buffer,
  element: Extract<TemplateElement, { kind: 'person' }>,
  box: Box,
): Promise<OverlayOptions[]> {
  const upper = await upperPart(person, element.crop, box, element.fit);
  const { info } = upper;
  // A figure cut by its box fades out over the lower `fade` of its height instead of ending in a straight edge.
  const data = element.fade
    ? await maskAlpha(upper.data, [
        bottomFade(info.width, info.height, element.fade),
      ])
    : upper.data;
  const left = box.left + Math.round((box.width - info.width) / 2);
  const top = box.top + box.height - info.height;
  const pad = 40;
  const silhouette = (color: string, blur: number, opacity: number) =>
    sharp(data)
      .extend({
        top: pad,
        bottom: pad,
        left: pad,
        right: pad,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .blur(blur)
      .png()
      .toBuffer()
      .then((blurred) =>
        sharp({
          create: {
            width: info.width + pad * 2,
            height: info.height + pad * 2,
            channels: 4,
            background: { ...hexToRgb(color), alpha: opacity },
          },
        })
          .composite([{ input: blurred, blend: 'dest-in' }])
          .png()
          .toBuffer(),
      );
  const layers: OverlayOptions[] = [];
  if (element.shadow)
    layers.push({
      input: await silhouette(element.shadow, 14, 0.45),
      left: left - pad + 14,
      top: top - pad + 6,
    });
  if (element.glow)
    layers.push({
      input: await silhouette(element.glow, 10, 0.85),
      left: left - pad,
      top: top - pad,
    });
  layers.push({ input: data, left, top });
  return layers;
}

/** A mask opaque from the top, fading to clear over the lower `fade` of its height. */
const bottomFade = (width: number, height: number, fade: number) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fff"/>
        <stop offset="${(1 - fade).toFixed(3)}" stop-color="#fff"/>
        <stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </linearGradient></defs>
      <rect width="100%" height="100%" fill="url(#f)"/>
    </svg>`,
  );

/**
 * Multiplies an image's alpha by each mask's alpha. A dest-in composite would leave the colours premultiplied, so a
 * faded white turns grey and darkens whatever it is multiplied into; this keeps them as they are.
 */
async function maskAlpha(image: Buffer, masks: Buffer[]): Promise<Buffer> {
  const { data, info } = await sharp(image)
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (const mask of masks) {
    const alpha = await sharp(mask)
      .resize(info.width, info.height, { fit: 'fill' })
      .toColourspace('srgb')
      .ensureAlpha()
      .raw()
      .toBuffer();
    for (let i = 3; i < data.length; i += 4)
      data[i] = Math.round((data[i] * alpha[i]) / 255);
  }
  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

/**
 * For layers multiplied into the paper: fades toward white instead of toward transparent. White is what multiply
 * leaves unchanged, and the compositor's multiply darkens half-transparent pixels, so this is the exact fade.
 */
async function fadeToWhite(image: Buffer, masks: Buffer[]): Promise<Buffer> {
  return sharp(await maskAlpha(image, masks))
    .flatten({ background: '#FFFFFF' })
    .png()
    .toBuffer();
}

const hexToRgb = (color: string) => ({
  r: parseInt(color.slice(1, 3), 16),
  g: parseInt(color.slice(3, 5), 16),
  b: parseInt(color.slice(5, 7), 16),
});

/** A giant toned head-and-shoulders, fading out toward its lower edge, top-aligned and centred. */
async function closeupLayer(
  person: Buffer,
  element: Extract<TemplateElement, { kind: 'closeup' }>,
  box: Box,
  paper?: string,
): Promise<OverlayOptions[]> {
  const { data, info } = await upperPart(
    person,
    element.crop,
    box,
    element.fit,
  );
  // Lifted midtones keep the face from turning into a dark mass once multiplied.
  let toned = sharp(data).greyscale().linear(0.9, 30);
  if (element.treatment === 'duotone' && element.tint)
    toned = toned.tint(element.tint);
  // Feathered on every side, strongest at the face (upper middle), gone by the lower edge.
  const solidStop = (1 - element.fade).toFixed(3);
  const fadeMask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${info.width}" height="${info.height}">
      <defs>
        <radialGradient id="f" cx="0.5" cy="0.38" r="0.62" fx="0.5" fy="0.34">
          <stop offset="0" stop-color="#fff" stop-opacity="${element.opacity}"/>
          <stop offset="${solidStop}" stop-color="#fff" stop-opacity="${element.opacity}"/>
          <stop offset="1" stop-color="#fff" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#f)"/>
    </svg>`,
  );
  const faded = await fadeToWhite(await toned.ensureAlpha().png().toBuffer(), [
    fadeMask,
  ]);
  const left = box.left + Math.round((box.width - info.width) / 2);
  const closeup: OverlayOptions = {
    input: faded,
    left,
    top: box.top,
    // Multiply prints the greys into the paper texture instead of pasting a photo on top.
    blend: 'multiply',
  };
  if (!paper) return [closeup];
  // The head sits in the upper middle of a head-and-shoulders crop.
  return [
    {
      input: paperClearing(info.width, info.height, paper, 0.42, 0.46, 0.5),
      left,
      top: box.top,
    },
    closeup,
  ];
}

/**
 * A feathered oval of the paper colour, centred at `cy` of the area with radii `rx` and `ry` (fractions of its
 * width and height): laid under a multiplied photo so nothing painted there shows through it.
 */
function paperClearing(
  width: number,
  height: number,
  paper: string,
  cy: number,
  rx: number,
  ry: number,
) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <defs><radialGradient id="c" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stop-color="${paper}" stop-opacity="1"/>
        <stop offset="0.7" stop-color="${paper}" stop-opacity="0.9"/>
        <stop offset="1" stop-color="${paper}" stop-opacity="0"/>
      </radialGradient></defs>
      <ellipse cx="${width / 2}" cy="${height * cy}" rx="${width * rx}" ry="${height * ry}" fill="url(#c)"/>
    </svg>`,
  );
}

/**
 * A leader's own photo, pixels untouched: fitted in the box, faded out toward its lower edge, and multiplied into
 * the paper so its plain light backdrop drops out.
 */
async function portraitLayer(
  photo: Buffer,
  element: Extract<TemplateElement, { kind: 'portrait' }>,
  box: Box,
  paper?: string,
): Promise<OverlayOptions[]> {
  const { data, info } = await sharp(photo)
    .resize({ width: box.width, height: box.height, fit: 'inside' })
    .ensureAlpha()
    .png()
    .toBuffer({ resolveWithObject: true });
  const solidStop = (1 - element.fade).toFixed(3);
  const fadeMask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${info.width}" height="${info.height}">
      <defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fff" stop-opacity="1"/>
        <stop offset="${solidStop}" stop-color="#fff" stop-opacity="1"/>
        <stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </linearGradient></defs>
      <rect width="100%" height="100%" fill="url(#f)"/>
    </svg>`,
  );
  // The photo's own crop often cuts through the sleeves: feather the sides too, so no hard edge shows.
  const side = (element.sideFade ?? 0).toFixed(3);
  const sideMask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${info.width}" height="${info.height}">
      <defs><linearGradient id="s" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#fff" stop-opacity="${element.sideFade ? 0 : 1}"/>
        <stop offset="${side}" stop-color="#fff" stop-opacity="1"/>
        <stop offset="${(1 - Number(side)).toFixed(3)}" stop-color="#fff" stop-opacity="1"/>
        <stop offset="1" stop-color="#fff" stop-opacity="${element.sideFade ? 0 : 1}"/>
      </linearGradient></defs>
      <rect width="100%" height="100%" fill="url(#s)"/>
    </svg>`,
  );
  const faded = await fadeToWhite(data, [fadeMask, sideMask]);
  const left = box.left + Math.round((box.width - info.width) / 2);
  const portrait: OverlayOptions = {
    input: faded,
    left,
    top: box.top,
    blend: 'multiply',
  };
  if (!paper) return [portrait];
  return [
    {
      input: paperClearing(info.width, info.height, paper, 0.45, 0.55, 0.6),
      left,
      top: box.top,
    },
    portrait,
  ];
}

/** A generated pose: trimmed, cropped, toned and faded, then anchored in its box (black and white multiplied in). */
async function poseLayer(
  image: Buffer | undefined,
  element: Extract<TemplateElement, { kind: 'pose' }>,
  box: Box,
): Promise<OverlayOptions[]> {
  if (!image) return [];
  const trimmed = await sharp(image).trim().png().toBuffer();
  const { data, info } = await upperPart(
    trimmed,
    element.crop,
    box,
    element.fit,
  );
  const blackAndWhite = element.treatment === 'black_and_white';
  const toned = blackAndWhite
    ? await sharp(data)
        .greyscale()
        .linear(0.9, 30)
        .ensureAlpha()
        .png()
        .toBuffer()
    : data;
  const solidStop = (1 - element.fade).toFixed(3);
  const fadeMask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${info.width}" height="${info.height}">
      <defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fff" stop-opacity="${element.opacity}"/>
        <stop offset="${solidStop}" stop-color="#fff" stop-opacity="${element.opacity}"/>
        <stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </linearGradient></defs>
      <rect width="100%" height="100%" fill="url(#f)"/>
    </svg>`,
  );
  const faded = blackAndWhite
    ? await fadeToWhite(toned, [fadeMask])
    : await maskAlpha(toned, [fadeMask]);
  return [
    {
      input: faded,
      left: box.left + Math.round((box.width - info.width) / 2),
      top:
        element.anchor === 'top' ? box.top : box.top + box.height - info.height,
      ...(blackAndWhite ? { blend: 'multiply' as const } : {}),
    },
  ];
}

/** Round, face-weighted crops of each leader's own photo with a coloured ring, side by side. */
async function leaderRow(
  photos: Buffer[],
  element: Extract<TemplateElement, { kind: 'leaders' }>,
  box: Box,
): Promise<OverlayOptions[]> {
  const gap = Math.round(box.height * 0.12);
  const size = Math.min(
    box.height,
    Math.floor((box.width - gap * (photos.length - 1)) / photos.length),
  );
  const rowWidth = size * photos.length + gap * (photos.length - 1);
  const start =
    box.left +
    (element.align === 'center'
      ? Math.round((box.width - rowWidth) / 2)
      : element.align === 'right'
        ? box.width - rowWidth
        : 0);
  const ringWidth = Math.max(3, Math.round(size * 0.035));
  const disc = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`,
  );
  const ring = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - ringWidth / 2}" fill="none" stroke="${element.ring}" stroke-width="${ringWidth}"/></svg>`,
  );
  return Promise.all(
    photos.map(async (photo, index) => {
      const meta = await sharp(photo).metadata();
      // Portraits: a tight square on the head, which sits in the upper middle of a portrait photo.
      const side = Math.round(Math.min(meta.width, meta.height) * 0.72);
      const square = await sharp(photo)
        .extract({
          left: Math.round((meta.width - side) / 2),
          top: Math.round(Math.min(meta.height - side, meta.height * 0.04)),
          width: side,
          height: side,
        })
        .resize(size, size)
        .png()
        .toBuffer();
      const round = await sharp(square)
        .composite([{ input: disc, blend: 'dest-in' }, { input: ring }])
        .png()
        .toBuffer();
      return {
        input: round,
        left: start + index * (size + gap),
        top: box.top + Math.round((box.height - size) / 2),
      };
    }),
  );
}

/** The party logo on a white disc. */
async function logoLayer(
  logo: Buffer,
  ringColor: string,
  box: Box,
): Promise<OverlayOptions> {
  const size = Math.min(box.width, box.height);
  const inner = Math.round(size * 0.78);
  const mark = await sharp(logo)
    .resize(inner, inner, { fit: 'contain', background: '#FFFFFF' })
    .png()
    .toBuffer();
  const disc = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - 2}" fill="#FFFFFF" stroke="${ringColor}" stroke-width="4"/>
    </svg>`,
  );
  const badge = await sharp(disc)
    .composite([
      {
        input: mark,
        left: Math.round((size - inner) / 2),
        top: Math.round((size - inner) / 2),
      },
    ])
    .png()
    .toBuffer();
  return {
    input: badge,
    left: box.left + Math.round((box.width - size) / 2),
    top: box.top + Math.round((box.height - size) / 2),
  };
}

/** The i-th of n even shares of a list, in order (earlier shares take the remainder); all of it without a share. */
export function shareOf<T>(items: T[], share?: readonly [number, number]): T[] {
  if (!share) return items;
  const [index, count] = share;
  const base = Math.floor(items.length / count);
  const extra = items.length % count;
  const start = index * base + Math.min(index, extra);
  return items.slice(start, start + base + (index < extra ? 1 : 0));
}
