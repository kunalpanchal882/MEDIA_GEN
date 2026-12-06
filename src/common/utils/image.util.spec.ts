import sharp from 'sharp';
import { differenceHash, inspectImage } from './image.util.js';

const gradient = (width: number, height: number, flip = false) => {
  const pixels = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      pixels[y * width + x] = ((flip ? width - x : x) * 255) / width;
  return sharp(pixels, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer();
};
/** Bits that differ between two '0'/'1' hash strings. */
const distance = (a: string, b: string) =>
  (BigInt(`0b${a}`) ^ BigInt(`0b${b}`)).toString(2).replaceAll('0', '').length;

describe('differenceHash', () => {
  it('gives near-identical hashes for a resized copy and distant ones for a different image', async () => {
    const original = await gradient(640, 800);
    const resized = await sharp(original).resize(320, 400).jpeg().toBuffer();
    const [a, b, c] = await Promise.all(
      [original, resized, await gradient(640, 800, true)].map(differenceHash),
    );
    expect(a).toMatch(/^[01]{64}$/);
    expect(distance(a, b)).toBeLessThanOrEqual(6);
    expect(distance(a, c)).toBeGreaterThan(32);
  });
});

describe('inspectImage', () => {
  it('reads the format from the bytes and rejects non-images', async () => {
    await expect(inspectImage(await gradient(10, 20))).resolves.toMatchObject({
      mediaType: 'image/png',
      width: 10,
      height: 20,
    });
    await expect(inspectImage(Buffer.from('<svg/>'))).rejects.toThrow(
      'JPEG, PNG or WebP',
    );
  });
});
