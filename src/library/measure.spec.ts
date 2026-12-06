import sharp from 'sharp';
import { GRID_COLUMNS, GRID_ROWS, measurePixels } from './measure.js';

describe('measurePixels', () => {
  it('measures tones, detail and colours per cell', async () => {
    // Top half white, bottom half saffron; a black and white checker in the top-left corner.
    const width = 400;
    const height = 500;
    const checker = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50">
        <defs><pattern id="c" width="16" height="16" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill="#000"/><rect x="8" y="8" width="8" height="8" fill="#000"/>
        </pattern></defs>
        <rect width="50" height="50" fill="#fff"/><rect width="50" height="50" fill="url(#c)"/>
      </svg>`,
    );
    const image = await sharp({
      create: { width, height, channels: 3, background: '#FFFFFF' },
    })
      .composite([
        {
          input: await sharp({
            create: {
              width,
              height: height / 2,
              channels: 3,
              background: '#FF9933',
            },
          })
            .png()
            .toBuffer(),
          left: 0,
          top: height / 2,
        },
        { input: checker, left: 0, top: 0 },
      ])
      .png()
      .toBuffer();

    const { grid, lightness, palette } = await measurePixels(image);

    expect(grid.cells).toHaveLength(GRID_COLUMNS * GRID_ROWS);
    const cell = (row: number, column: number) =>
      grid.cells[row * GRID_COLUMNS + column];
    expect(cell(0, 7).lightness).toBeGreaterThan(95);
    expect(cell(0, 7).busyness).toBeLessThan(0.05);
    expect(cell(0, 0).busyness).toBeGreaterThan(cell(0, 7).busyness + 0.1);
    expect(cell(9, 3).color).toMatch(/^#F[89A-F]9[0-9A-F]3[0-9A-F]$/);
    expect(lightness.p90).toBeGreaterThan(95);
    expect(palette[0].share + palette[1].share).toBeGreaterThan(0.85);
  });
});
