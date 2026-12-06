import sharp from 'sharp';

export const GRID_COLUMNS = 8;
export const GRID_ROWS = 10;

export interface GridCell {
  /** Mean lightness, 0 (black) to 100 (white). */
  lightness: number;
  /** How much detail the cell holds: mean neighbour contrast, 0 (flat) to 1. */
  busyness: number;
  color: string;
}

export interface Measurements {
  /** Every detected face, largest first, as [x1, y1, x2, y2] fractions of the canvas. */
  faces: { bbox: [number, number, number, number]; score: number }[];
  /** Row-major GRID_ROWS x GRID_COLUMNS cells over the whole canvas. */
  grid: { columns: number; rows: number; cells: GridCell[] };
  lightness: { mean: number; p10: number; p50: number; p90: number };
  /** Colour clusters with the share of the canvas each covers, largest first. */
  palette: { color: string; share: number }[];
}

const SAMPLE_WIDTH = GRID_COLUMNS * 24;
const SAMPLE_HEIGHT = GRID_ROWS * 24;

/** What can be measured from the pixels alone: tones, detail and colours. Faces come from the face service. */
export async function measurePixels(
  image: Buffer,
): Promise<Omit<Measurements, 'faces'>> {
  const { data } = await sharp(image)
    .flatten({ background: '#ffffff' })
    .resize(SAMPLE_WIDTH, SAMPLE_HEIGHT, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixel = (x: number, y: number) => {
    const i = (y * SAMPLE_WIDTH + x) * 3;
    return [data[i], data[i + 1], data[i + 2]] as const;
  };
  const luma = (x: number, y: number) => {
    const [r, g, b] = pixel(x, y);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  };

  const cellWidth = SAMPLE_WIDTH / GRID_COLUMNS;
  const cellHeight = SAMPLE_HEIGHT / GRID_ROWS;
  const cells: GridCell[] = [];
  for (let row = 0; row < GRID_ROWS; row++) {
    for (let column = 0; column < GRID_COLUMNS; column++) {
      let [r, g, b, light, contrast, pairs, count] = [0, 0, 0, 0, 0, 0, 0];
      for (let y = row * cellHeight; y < (row + 1) * cellHeight; y++) {
        for (let x = column * cellWidth; x < (column + 1) * cellWidth; x++) {
          const [pr, pg, pb] = pixel(x, y);
          r += pr;
          g += pg;
          b += pb;
          light += luma(x, y);
          count++;
          if (x + 1 < (column + 1) * cellWidth) {
            contrast += Math.abs(luma(x, y) - luma(x + 1, y));
            pairs++;
          }
          if (y + 1 < (row + 1) * cellHeight) {
            contrast += Math.abs(luma(x, y) - luma(x, y + 1));
            pairs++;
          }
        }
      }
      cells.push({
        lightness: round((light / count) * 100),
        // Neighbour contrast rarely passes 0.25 even in dense detail; scale so that reads as 1.
        busyness: round(Math.min(1, (contrast / pairs) * 4), 3),
        color: hex(r / count, g / count, b / count),
      });
    }
  }

  const lightnesses: number[] = [];
  for (let y = 0; y < SAMPLE_HEIGHT; y++)
    for (let x = 0; x < SAMPLE_WIDTH; x++) lightnesses.push(luma(x, y) * 100);
  lightnesses.sort((a, b) => a - b);
  const at = (q: number) =>
    round(lightnesses[Math.floor(q * (lightnesses.length - 1))]);

  return {
    grid: { columns: GRID_COLUMNS, rows: GRID_ROWS, cells },
    lightness: {
      mean: round(lightnesses.reduce((a, b) => a + b, 0) / lightnesses.length),
      p10: at(0.1),
      p50: at(0.5),
      p90: at(0.9),
    },
    palette: palette(data),
  };
}

/** k-means on the sampled pixels, seeded deterministically across the lightness range. */
function palette(data: Buffer, k = 6): Measurements['palette'] {
  const points: [number, number, number][] = [];
  for (let i = 0; i < data.length; i += 3)
    points.push([data[i], data[i + 1], data[i + 2]]);
  const byLight = [...points].sort(
    (a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]),
  );
  let centres = Array.from({ length: k }, (_, i) => [
    ...byLight[Math.floor(((i + 0.5) / k) * byLight.length)],
  ]);
  let assignment = Array.from({ length: points.length }, () => 0);
  for (let iteration = 0; iteration < 12; iteration++) {
    assignment = points.map((point) => nearest(point, centres));
    centres = centres.map((centre, index) => {
      const members = points.filter((_, i) => assignment[i] === index);
      if (!members.length) return centre;
      return [0, 1, 2].map(
        (channel) =>
          members.reduce((sum, member) => sum + member[channel], 0) /
          members.length,
      );
    });
  }
  return centres
    .map((centre, index) => ({
      color: hex(centre[0], centre[1], centre[2]),
      share: round(
        assignment.filter((a) => a === index).length / points.length,
        3,
      ),
    }))
    .filter((entry) => entry.share > 0)
    .sort((a, b) => b.share - a.share);
}

function nearest(point: readonly number[], centres: number[][]) {
  let best = 0;
  let bestDistance = Infinity;
  centres.forEach((centre, index) => {
    const distance =
      (point[0] - centre[0]) ** 2 +
      (point[1] - centre[1]) ** 2 +
      (point[2] - centre[2]) ** 2;
    if (distance < bestDistance) [best, bestDistance] = [index, distance];
  });
  return best;
}

const round = (value: number, digits = 1) => Number(value.toFixed(digits));
const hex = (r: number, g: number, b: number) =>
  `#${[r, g, b]
    .map((v) => Math.round(v).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
