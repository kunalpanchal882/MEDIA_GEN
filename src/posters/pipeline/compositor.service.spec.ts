import type { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import type { Env } from '../../config/env.schema.js';
import { CompositorService } from './compositor.service.js';

const settings: Partial<Env> = {
  POSTER_FONT_FAMILY: 'Khand Bold',
  POSTER_FONT_FILE: 'assets/fonts/Khand-Bold.ttf',
  COMPLIANCE_LABEL: 'AI-Generated',
  COMPLIANCE_LABEL_AREA: 0.1,
};
const configWith = (overrides: Partial<Env> = {}) =>
  ({
    get: (key: keyof Env) => ({ ...settings, ...overrides })[key],
  }) as unknown as ConfigService<Env, true>;
const white = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .png()
    .toBuffer();

/** Rows whose mean brightness is below that of the white canvas. */
async function darkRows(image: Buffer): Promise<number[]> {
  const { data, info } = await sharp(image)
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const rows: number[] = [];
  for (let y = 0; y < info.height; y++) {
    let sum = 0;
    for (let x = 0; x < info.width; x++) sum += data[y * info.width + x];
    if (sum / info.width < 200) rows.push(y);
  }
  return rows;
}

describe('CompositorService', () => {
  const compositor = new CompositorService(configWith());

  it('adds a full-width compliance band covering at least 10% of the canvas, at the bottom', async () => {
    const rows = await darkRows(
      await compositor.applyComplianceLabel(await white(400, 500)),
    );
    expect(rows.length).toBeGreaterThanOrEqual(50);
    expect(rows.at(-1)).toBe(499);
  });

  it('in metadata mode leaves the poster untouched and writes the label into its EXIF', async () => {
    const labelled = await new CompositorService(
      configWith({ COMPLIANCE_LABEL_MODE: 'metadata' }),
    ).applyComplianceLabel(await white(400, 500));
    expect(await darkRows(labelled)).toEqual([]);
    const { exif } = await sharp(labelled).metadata();
    expect(exif?.toString('latin1')).toContain('AI-Generated');
  });
});
