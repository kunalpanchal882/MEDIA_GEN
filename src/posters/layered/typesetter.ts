import { join } from 'node:path';
import sharp, { type Sharp } from 'sharp';

/** The bundled OFL display fonts (assets/fonts), by the role they play on a poster. */
export const FONTS = {
  /** Brush display: festival titles. */
  brush: { family: 'Yatra One', file: 'YatraOne-Regular.ttf' },
  /** High-contrast display serif: formal names. */
  serif: { family: 'Rozha One', file: 'RozhaOne-Regular.ttf' },
  /** Handwritten: verses, casual names. */
  hand: { family: 'Kalam Bold', file: 'Kalam-Bold.ttf' },
  /** Condensed sans: dense lines. */
  condensed: { family: 'Khand SemiBold', file: 'Khand-SemiBold.ttf' },
  /** Clean sans: greetings, designations, quotes. */
  sans: { family: 'Mukta SemiBold', file: 'Mukta-SemiBold.ttf' },
  /** Bold sans: sender names, strong lines. */
  bold: { family: 'Mukta ExtraBold', file: 'Mukta-ExtraBold.ttf' },
  /** Very heavy rounded display: big poster titles and names. */
  heavy: { family: 'Modak', file: 'Modak-Regular.ttf' },
  /** Calligraphic: "हार्दिक शुभेच्छा", stylised names. */
  calligraphy: { family: 'Amita Bold', file: 'Amita-Bold.ttf' },
  /** Traditional text serif: shlokas and verses. */
  traditional: {
    family: 'Tiro Devanagari Marathi',
    file: 'TiroDevanagariMarathi-Regular.ttf',
  },
} as const;
export type FontRole = keyof typeof FONTS;

/** The bundled font closest to a reference's description of its lettering (e.g. "bold brush calligraphy"). */
export function fontFor(description: string): FontRole {
  const style = description.toLowerCase();
  const has = (...words: string[]) =>
    words.some((word) => style.includes(word));
  if (has('brush')) return 'brush';
  if (has('calligraph', 'script', 'stylized', 'stylised', 'cursive'))
    return 'calligraphy';
  if (has('handwrit', 'hand-drawn', 'hand drawn')) return 'hand';
  if (has('heavy', 'black', 'extra bold', 'extrabold', 'fat', 'rounded', '3d'))
    return 'heavy';
  if (has('serif') && !has('sans')) {
    return has('traditional', 'book', 'text', 'classic')
      ? 'traditional'
      : 'serif';
  }
  if (has('condensed', 'narrow')) return 'condensed';
  if (has('bold', 'display', 'strong')) return 'bold';
  return 'sans';
}

/** Pixel box on the canvas. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TextStyle {
  font: FontRole;
  /** A solid colour, or a top-to-bottom gradient. */
  fill: string | { from: string; to: string };
  align?: 'left' | 'center' | 'right';
  /** `none` keeps the given line breaks and shrinks the type to fit instead of wrapping. */
  wrap?: 'word' | 'none';
  stroke?: { color: string; width: number };
  /** Worn-print speckles knocked out of the fill; 0..1 is how much of it they take. */
  grunge?: number;
  shadow?: {
    color: string;
    blur: number;
    dx: number;
    dy: number;
    opacity: number;
  };
  /** A soft halo all round the letters. */
  glow?: { color: string; blur: number; opacity: number };
  /** 3D depth: the letters extruded `depth` pixels down and to the right in a darker colour. */
  extrude?: { color: string; depth: number };
}

export interface Layer {
  input: Buffer;
  left: number;
  top: number;
}

/**
 * Sets Devanagari or Latin text in a box: Pango shapes it with the bundled font and picks the largest size that
 * fits, then the fill, outline and shadow are built from the glyph mask.
 */
export async function typeset(
  text: string,
  box: Box,
  style: TextStyle,
  fontsDir: string,
): Promise<Layer[]> {
  const font = FONTS[style.font];
  const align = style.align ?? 'center';
  const { data: mask, info } = await sharp({
    text: {
      text: `<span foreground="#FFFFFF">${escapeMarkup(text)}</span>`,
      font: font.family,
      fontfile: join(fontsDir, font.file),
      width: Math.max(1, Math.round(box.width)),
      height: Math.max(1, Math.round(box.height)),
      align,
      rgba: true,
      wrap: style.wrap ?? 'word',
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });

  // Room around the glyphs for the outline and the shadow.
  const pad = Math.ceil(
    Math.max(
      (style.stroke?.width ?? 0) + (style.extrude?.depth ?? 0),
      (style.glow?.blur ?? 0) * 2,
      (style.shadow?.blur ?? 0) * 2 +
        Math.max(
          Math.abs(style.shadow?.dx ?? 0),
          Math.abs(style.shadow?.dy ?? 0),
        ),
    ),
  );
  const width = info.width + pad * 2;
  const height = info.height + pad * 2;
  // White glyphs on transparency, padded: every effect is a colour layer cut to (a variant of) this mask.
  const glyphs = await sharp(mask)
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: CLEAR })
    .png()
    .toBuffer();

  const layers: Buffer[] = [];
  if (style.shadow) {
    const { color, blur, dx, dy, opacity } = style.shadow;
    const shadow = await sharp(glyphs)
      .extend({
        top: Math.max(0, dy),
        bottom: Math.max(0, -dy),
        left: Math.max(0, dx),
        right: Math.max(0, -dx),
        background: CLEAR,
      })
      .png()
      .toBuffer();
    const cropped = await sharp(shadow)
      .extract({ left: Math.max(0, -dx), top: Math.max(0, -dy), width, height })
      .blur(Math.max(0.3, blur))
      .png()
      .toBuffer();
    layers.push(await cutTo(cropped, solid(color, width, height, opacity)));
  }
  if (style.glow) {
    const halo = await sharp(glyphs)
      .blur(Math.max(0.3, style.glow.blur))
      .png()
      .toBuffer();
    layers.push(
      await cutTo(
        halo,
        solid(style.glow.color, width, height, style.glow.opacity),
      ),
    );
  }
  // The outline (or the glyphs themselves) is what gets extruded, so the depth reads as one solid block.
  const body = style.stroke
    ? await outline(glyphs, width, height, style.stroke.width)
    : glyphs;
  if (style.extrude) {
    const depth = Math.max(1, Math.round(style.extrude.depth));
    const solidDepth = await sharp({
      create: { width, height, channels: 4, background: CLEAR },
    })
      .composite(
        Array.from({ length: depth }, (_, i) => ({
          input: body,
          left: i + 1,
          top: i + 1,
        })),
      )
      .png()
      .toBuffer();
    layers.push(
      await cutTo(solidDepth, solid(style.extrude.color, width, height)),
    );
  }
  if (style.stroke)
    layers.push(await cutTo(body, solid(style.stroke.color, width, height)));
  let fill = await cutTo(
    glyphs,
    typeof style.fill === 'string'
      ? solid(style.fill, width, height)
      : sharp(gradient(style.fill, width, height)),
  );
  if (style.grunge)
    fill = await sharp(fill)
      .composite([
        {
          input: await speckles(width, height, style.grunge),
          blend: 'dest-out',
        },
      ])
      .png()
      .toBuffer();
  layers.push(fill);

  const offsetX =
    align === 'center'
      ? (box.width - info.width) / 2
      : align === 'right'
        ? box.width - info.width
        : 0;
  const left = Math.round(box.left + Math.max(0, offsetX) - pad);
  const top = Math.round(
    box.top + Math.max(0, (box.height - info.height) / 2) - pad,
  );
  return layers.map((input) => ({ input, left, top }));
}

const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };

/** The glyph mask grown by `radius`: copies of it stamped in a ring (sharp's dilate ignores alpha). */
async function outline(
  glyphs: Buffer,
  width: number,
  height: number,
  radius: number,
) {
  const steps = Math.max(12, Math.round(radius * 4));
  const stamps = Array.from({ length: steps }, (_, i) => {
    const angle = (2 * Math.PI * i) / steps;
    return {
      input: glyphs,
      left: Math.round(Math.cos(angle) * radius),
      top: Math.round(Math.sin(angle) * radius),
    };
  });
  return sharp({ create: { width, height, channels: 4, background: CLEAR } })
    .composite(stamps)
    .png()
    .toBuffer();
}

/** Opaque specks on transparency, from blurred noise cut at a threshold: more `amount`, more specks. */
async function speckles(width: number, height: number, amount: number) {
  const cut = Math.round(255 - Math.min(1, Math.max(0, amount)) * 110);
  const alpha = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: '#000000',
      noise: { type: 'gaussian', mean: 128, sigma: 60 },
    },
  })
    .greyscale()
    .blur(1.4)
    .threshold(cut)
    .extractChannel(0)
    .raw()
    .toBuffer();
  return sharp({
    create: { width, height, channels: 3, background: '#000000' },
  })
    .joinChannel(alpha, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer();
}

/**
 * Keeps the colour layer only where the mask is opaque, multiplying alphas on raw pixels: a dest-in composite
 * would premultiply the colours and leave dark fringes on light letters.
 */
async function cutTo(mask: Buffer, colour: Sharp) {
  const { data, info } = await colour
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const alpha = await sharp(mask)
    .resize(info.width, info.height, { fit: 'fill' })
    .ensureAlpha()
    .extractChannel(3)
    .raw()
    .toBuffer();
  for (let i = 0, j = 3; i < alpha.length; i++, j += 4)
    data[j] = Math.round((data[j] * alpha[i]) / 255);
  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

const solid = (color: string, width: number, height: number, alpha = 1) =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { ...hexToRgb(color), alpha },
    },
  });

const gradient = (
  fill: { from: string; to: string },
  width: number,
  height: number,
) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${fill.from}"/><stop offset="1" stop-color="${fill.to}"/>
      </linearGradient></defs>
      <rect width="100%" height="100%" fill="url(#g)"/>
    </svg>`,
  );

const hexToRgb = (color: string) => ({
  r: parseInt(color.slice(1, 3), 16),
  g: parseInt(color.slice(3, 5), 16),
  b: parseInt(color.slice(5, 7), 16),
});

const escapeMarkup = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
