import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  figureTargets,
  fitLogo,
  logoSpot,
  pasteBlended,
  photoFacts,
  placementInWords,
  prepareLogo,
} from './placement.js';

const canvas = { width: 1000, height: 1000 };

describe('fitLogo', () => {
  it('keeps the logo aspect inside its spot and aligns a left spot to the left', () => {
    const [x1, y1, x2, y2] = fitLogo([0.03, 0.03, 0.33, 0.13], 2, canvas);
    expect(x1).toBeCloseTo(0.03);
    expect((x2 - x1) / (y2 - y1)).toBeCloseTo(2, 1);
    expect(y2 - y1).toBeCloseTo(0.1, 2);
  });

  it('aligns a right spot to the right', () => {
    const box = fitLogo([0.6, 0.05, 0.97, 0.2], 1, canvas);
    expect(box[2]).toBeCloseTo(0.97);
  });

  it('grows a tiny spot to a readable size and keeps it inside the margins', () => {
    const [x1, y1, x2, y2] = fitLogo([0, 0, 0.03, 0.03], 1, canvas);
    expect(x2 - x1).toBeCloseTo(0.09);
    expect(x1).toBeGreaterThanOrEqual(0.02);
    expect(y1).toBeGreaterThanOrEqual(0.02);
    expect(y2).toBeLessThanOrEqual(1);
  });
});

describe('logoSpot', () => {
  it("uses the party's spot first, then a removed company logo's spot", () => {
    const company = {
      description: '',
      owner: 'designer_or_company' as const,
      position: 'top left',
      box: [0.02, 0.02, 0.4, 0.1],
    };
    const party = {
      description: '',
      owner: 'party' as const,
      position: 'bottom',
      box: [0.4, 0.9, 0.6, 0.98],
    };
    expect(logoSpot({ logos: [company, party] }).box).toEqual(party.box);
    expect(logoSpot({ logos: [company] }).box).toEqual(company.box);
    expect(logoSpot({ logos: [] }).spot).toMatch(/top-left/);
  });
});

describe('figureTargets', () => {
  it('gives each appearance of the main person the reference face inside it', () => {
    const person = (box: number[]) => ({
      role: 'main_subject' as const,
      shot: 'close-up',
      position: '',
      size: '',
      treatment: '',
      attire: '',
      box,
    });
    const targets = figureTargets(
      {
        people: [
          person([0.3, 0, 0.6, 0.4]),
          person([0.1, 0.2, 0.4, 0.95]),
          { ...person([0, 0, 1, 1]), role: 'deity' as const },
        ],
      },
      [
        { bbox: [0.38, 0.1, 0.52, 0.28], score: 0.9 },
        { bbox: [0.22, 0.22, 0.3, 0.3], score: 0.9 },
      ],
    );
    expect(targets).toHaveLength(2);
    expect(targets[0].face).toEqual([0.38, 0.1, 0.52, 0.28]);
    expect(targets[0].faceHeightShare).toBeCloseTo(0.18);
    expect(targets[1].face).toEqual([0.22, 0.22, 0.3, 0.3]);
  });
});

describe('placementInWords', () => {
  it('states face position and size, and how to complete a body the photo lacks', () => {
    const text = placementInWords(
      {
        logo: { box: [0.03, 0.03, 0.15, 0.1], spot: 'top-left corner' },
        leaders: [],
        figures: [
          {
            shot: 'full body walking',
            position: 'left',
            box: [0.1, 0.2, 0.4, 0.95],
            face: [0.2, 0.22, 0.28, 0.3],
            faceHeightShare: 0.08,
          },
        ],
      },
      photoFacts(800, 1000, [{ bbox: [0.4, 0.1, 0.6, 0.35], score: 0.9 }]),
    );
    expect(text).toContain('20%–28% across, 22%–30% down');
    expect(text).toContain('8% of the canvas height');
    expect(text).toContain('head and upper body');
    expect(text).toContain('party logo is already placed');
  });
});

describe('prepareLogo', () => {
  it('keys out a plain white background but keeps white inside the logo, then trims', async () => {
    // White canvas, a red square with a white centre.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#fff"/>
      <rect x="50" y="20" width="100" height="60" fill="#d00"/><rect x="90" y="40" width="20" height="20" fill="#fff"/></svg>`;
    const { image, facts } = await prepareLogo(
      await sharp(Buffer.from(svg)).png().toBuffer(),
    );
    expect(facts.background).toBe('removed');
    expect(facts.width).toBe(100);
    expect(facts.height).toBe(60);
    const { data, info } = await sharp(image)
      .raw()
      .toBuffer({ resolveWithObject: true });
    const alpha = (x: number, y: number) =>
      data[(y * info.width + x) * info.channels + 3];
    expect(alpha(50, 30)).toBe(255); // the white centre stays
    expect(alpha(5, 5)).toBe(255); // red
  });

  it('leaves a transparent logo as it is', async () => {
    const png = await sharp({
      create: {
        width: 40,
        height: 20,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite([
        {
          input: {
            create: { width: 20, height: 10, channels: 4, background: '#0a0' },
          },
          left: 10,
          top: 5,
        },
      ])
      .png()
      .toBuffer();
    expect((await prepareLogo(png)).facts.background).toBe('transparent');
  });
});

describe('pasteBlended', () => {
  it('pastes the logo exactly at its box and keeps the canvas size', async () => {
    const poster = await sharp({
      create: { width: 400, height: 400, channels: 3, background: '#ffffff' },
    })
      .png()
      .toBuffer();
    const logo = await sharp({
      create: { width: 100, height: 50, channels: 4, background: '#0000ff' },
    })
      .png()
      .toBuffer();
    const out = await pasteBlended(
      poster,
      {
        logo: { box: [0.1, 0.1, 0.35, 0.225], spot: '' },
        leaders: [],
        figures: [],
      },
      { logo, leaders: [] },
    );
    const { data, info } = await sharp(out)
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([400, 400]);
    const at = (x: number, y: number) => [
      ...data.subarray(
        (y * 400 + x) * info.channels,
        (y * 400 + x) * info.channels + 3,
      ),
    ];
    expect(at(80, 65)).toEqual([0, 0, 255]); // inside the logo box
    expect(at(300, 300)).toEqual([255, 255, 255]); // far away, untouched
    const shadow = at(90, 92); // just below the logo: a soft shadow on white
    expect(shadow[0]).toBeLessThan(255);
  });
});

describe('maskOriginal', () => {
  it('keeps the original pixels and takes only the transparency, lined up by the faces', async () => {
    const { maskOriginal } = await import('./leaders.js');
    const original = await sharp({
      create: { width: 100, height: 100, channels: 3, background: '#c03020' },
    })
      .png()
      .toBuffer();
    // A cut-out at twice the size: opaque in its left half only.
    const cutout = await sharp({
      create: {
        width: 200,
        height: 200,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite([
        {
          input: await sharp({
            create: {
              width: 100,
              height: 200,
              channels: 4,
              background: { r: 9, g: 9, b: 9, alpha: 1 },
            },
          })
            .png()
            .toBuffer(),
          left: 0,
          top: 0,
        },
      ])
      .png()
      .toBuffer();
    const face = [0.3, 0.2, 0.5, 0.4];
    const masked = await maskOriginal(original, face, cutout, face);
    const { data, info } = await sharp(masked!)
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(4);
    const at = (x: number, y: number) => [
      ...data.subarray((y * 100 + x) * 4, (y * 100 + x) * 4 + 4),
    ];
    expect(at(20, 50)).toEqual([0xc0, 0x30, 0x20, 255]);
    expect(at(80, 50)[3]).toBe(0);
  });
});
