import { join } from 'node:path';
import sharp from 'sharp';
import { composeLayered } from './layered-composer.js';
import {
  CLEAN_SIDE_PORTRAIT,
  DUOTONE_CLOSEUP_WITH_CUTOUT,
  LEADER_TRIBUTE,
  textBox,
  toBox,
  type Frac,
} from './templates.js';

const fontsDir = join(import.meta.dirname, '../../../assets/fonts');
const solid = (width: number, height: number, color: string, alpha = 1) =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { ...hex(color), alpha },
    },
  })
    .png()
    .toBuffer();
const hex = (color: string) => ({
  r: parseInt(color.slice(1, 3), 16),
  g: parseInt(color.slice(3, 5), 16),
  b: parseInt(color.slice(5, 7), 16),
});

/** A cutout: an opaque 200x600 figure in the middle of a transparent 400x800 canvas. */
const person = async () =>
  sharp(await solid(400, 800, '#000000', 0))
    .composite([
      { input: await solid(200, 600, '#0000FF'), left: 100, top: 100 },
    ])
    .png()
    .toBuffer();

const statsIn = async (image: Buffer, frac: Frac) => {
  const { width, height } = CLEAN_SIDE_PORTRAIT;
  // stats() reads the input, so crop to a new image first.
  const crop = await sharp(image)
    .extract(toBox(frac, width, height))
    .png()
    .toBuffer();
  const { channels } = await sharp(crop).stats();
  return channels.slice(0, 3);
};
const meanIn = async (image: Buffer, frac: Frac) =>
  (await statsIn(image, frac)).map((channel) => channel.mean);

describe('composeLayered', () => {
  it(
    'stacks strip, sender, logo and type on the plate at the template size',
    { timeout: 20_000 },
    async () => {
      const plateColor = '#404040';
      const poster = await composeLayered(
        {
          plate: await solid(1024, 1536, plateColor),
          person: await person(),
          logo: await solid(300, 300, '#FF9933'),
          texts: {
            title: 'हनुमान जन्मोत्सव',
            greeting: 'सर्वांना हार्दिक शुभेच्छा!',
            senderName: 'रोहित देशमुख',
            senderRole: 'भाजपा युवा मोर्चा',
          },
        },
        CLEAN_SIDE_PORTRAIT,
        fontsDir,
      );

      const meta = await sharp(poster).metadata();
      expect([meta.width, meta.height]).toEqual([1080, 1350]);

      // The title is set in its yellow-to-white gradient.
      const [r, g] = await statsIn(
        poster,
        textBox(CLEAN_SIDE_PORTRAIT, 'title'),
      );
      expect(r.max).toBeGreaterThan(240);
      expect(g.max).toBeGreaterThan(230);

      // The sender stands bottom-aligned in their box: blue at its lower middle.
      const [x1, , x2, y2] = CLEAN_SIDE_PORTRAIT.elements.find(
        (element) => element.kind === 'person',
      )!.box;
      const mid = (x1 + x2) / 2;
      const [pr, , pb] = await meanIn(poster, [
        mid - 0.02,
        y2 - 0.04,
        mid + 0.02,
        y2 - 0.01,
      ]);
      expect(pb).toBeGreaterThan(200);
      expect(pr).toBeLessThan(40);

      // No quote was given, so its box keeps the plate.
      const quote = await meanIn(poster, textBox(CLEAN_SIDE_PORTRAIT, 'quote'));
      for (const channel of quote) expect(channel).toBeCloseTo(0x40, -1);
    },
  );

  it(
    'puts leader portraits in the top row and a black-and-white close-up behind the person',
    { timeout: 20_000 },
    async () => {
      const template = DUOTONE_CLOSEUP_WITH_CUTOUT;
      const poster = await composeLayered(
        {
          plate: await solid(1024, 1280, '#F4EFE6'),
          person: await sharp(await solid(400, 800, '#000000', 0))
            .composite([
              { input: await solid(200, 600, '#FF0000'), left: 100, top: 100 },
            ])
            .png()
            .toBuffer(),
          logo: await solid(300, 300, '#FF9933'),
          leaders: [
            await solid(300, 400, '#00FF00'),
            await solid(300, 400, '#00FF00'),
          ],
          texts: {
            title: 'कुणाल',
            designation: 'भाजपा युवा मोर्चा कार्यकर्ता',
            greeting: 'शुभेच्छा!',
            senderName: 'भाजपा',
          },
        },
        template,
        fontsDir,
      );
      const box = (kind: string) =>
        template.elements.find((element) => element.kind === kind)!.box;

      // Leader photos (green) fill the first slot of the row.
      const [lx1, ly1, , ly2] = box('leaders');
      const rowHeight = ly2 - ly1;
      const [, lg] = await meanIn(poster, [
        lx1 + rowHeight * 0.3,
        ly1 + rowHeight * 0.3,
        lx1 + rowHeight * 0.5,
        ly1 + rowHeight * 0.6,
      ]);
      expect(lg).toBeGreaterThan(200);

      // The close-up's top centre is the red figure turned grey: channels equal, not red.
      const [cx1, cy1, cx2] = box('closeup');
      const mid = (cx1 + cx2) / 2;
      const [r, g, b] = await meanIn(poster, [
        mid - 0.02,
        cy1 + 0.02,
        mid + 0.02,
        cy1 + 0.05,
      ]);
      expect(Math.abs(r - g)).toBeLessThan(8);
      expect(Math.abs(g - b)).toBeLessThan(8);

      // The designation is set in dark type under the name.
      const [dr] = await meanIn(poster, textBox(template, 'designation'));
      expect(dr).toBeLessThan(225);
    },
  );

  it(
    'clears the plate behind the close-up head with the paper colour',
    { timeout: 20_000 },
    async () => {
      const template = DUOTONE_CLOSEUP_WITH_CUTOUT;
      const compose = async (paper?: string) =>
        composeLayered(
          {
            // A dark plate: what a map or silhouette behind the head would leave.
            plate: await solid(1024, 1280, '#303030'),
            person: await sharp(await solid(400, 800, '#000000', 0))
              .composite([
                {
                  input: await solid(200, 600, '#FF0000'),
                  left: 100,
                  top: 100,
                },
              ])
              .png()
              .toBuffer(),
            logo: await solid(300, 300, '#FF9933'),
            paper,
            texts: { title: 'कुणाल', greeting: 'शुभेच्छा!', senderName: 'भाजपा' },
          },
          { ...template, plateFloor: 0 },
          fontsDir,
        );
      const [cx1, cy1, cx2, cy2] = template.elements.find(
        (element) => element.kind === 'closeup',
      )!.box;
      const mid = (cx1 + cx2) / 2;
      const head: Frac = [
        mid - 0.02,
        cy1 + (cy2 - cy1) * 0.3,
        mid + 0.02,
        cy1 + (cy2 - cy1) * 0.35,
      ];
      const [dark] = await meanIn(await compose(), head);
      const [cleared] = await meanIn(await compose('#F4EFE6'), head);
      expect(cleared - dark).toBeGreaterThan(30);
    },
  );

  it(
    'prints a leader photo untouched: its white backdrop drops out and the photo fades at the bottom',
    { timeout: 20_000 },
    async () => {
      const template = LEADER_TRIBUTE;
      // A white studio photo with a red figure in the middle.
      const heroPhoto = await sharp(await solid(500, 624, '#FFFFFF'))
        .composite([
          { input: await solid(200, 500, '#FF0000'), left: 150, top: 60 },
        ])
        .png()
        .toBuffer();
      const poster = await composeLayered(
        {
          plate: await solid(1024, 1280, '#E0D0B0'),
          person: await solid(400, 800, '#000000', 0),
          logo: await solid(300, 300, '#FF9933'),
          heroPhoto,
          texts: { title: 'मोदी', greeting: 'शुभेच्छा!', senderName: 'कुणाल' },
        },
        { ...template, plateFloor: 0 },
        fontsDir,
      );
      const [x1, y1, x2, y2] = template.elements.find(
        (element) => element.kind === 'portrait',
      )!.box;
      const mid = (x1 + x2) / 2;
      const at = (y: number, dx = 0): Frac => [
        mid + dx - 0.01,
        y1 + (y2 - y1) * y,
        mid + dx + 0.01,
        y1 + (y2 - y1) * y + 0.01,
      ];
      // The figure keeps its colour (multiplied into the beige plate, so still strongly red).
      const [r, g] = await meanIn(poster, at(0.3));
      expect(r).toBeGreaterThan(180);
      expect(g).toBeLessThan(40);
      // The white backdrop beside it is gone: the plate shows through.
      const [br, bg, bb] = await meanIn(poster, at(0.3, -0.25));
      expect(Math.abs(br - 0xe0)).toBeLessThan(10);
      expect(Math.abs(bb - 0xb0)).toBeLessThan(10);
      expect(bg).toBeGreaterThan(190);
      // Near the bottom edge the photo has faded back into the plate.
      const [, fg] = await meanIn(poster, at(0.97));
      expect(fg).toBeGreaterThan(150);
    },
  );
});
