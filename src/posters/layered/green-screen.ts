import sharp from 'sharp';

/**
 * Keys a flat chroma-green backdrop out of an image: alpha falls as green rises above red and blue, and green
 * spill on the edges is pulled back to the stronger of the two.
 */
export async function keyGreen(image: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(image)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const spill = g - Math.max(r, b);
    out[j] = r;
    out[j + 1] = spill > 0 ? Math.max(r, b) : g;
    out[j + 2] = b;
    out[j + 3] =
      spill <= 30
        ? 255
        : spill >= 90
          ? 0
          : Math.round((255 * (90 - spill)) / 60);
  }
  return sharp(out, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

/**
 * Share (0..1) of the image's border that is still opaque after keying: near 0 when the backdrop was the flat green
 * asked for, high when the model painted another backdrop (which would show as a box around the figure). The bottom
 * edge is left out: a waist-up figure is cut off there.
 */
export async function opaqueBorder(keyed: Buffer): Promise<number> {
  const { data, info } = await sharp(keyed)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const alphaAt = (x: number, y: number) => data[(y * width + x) * 4 + 3];
  let opaque = 0;
  let total = 0;
  for (let x = 0; x < width; x++) {
    total++;
    if (alphaAt(x, 0) > 128) opaque++;
  }
  for (let y = 0; y < height; y++) {
    total += 2;
    if (alphaAt(0, y) > 128) opaque++;
    if (alphaAt(width - 1, y) > 128) opaque++;
  }
  return opaque / total;
}
