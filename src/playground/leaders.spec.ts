import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { drawInSlot, leaderSlots, nextSlot, type Bust } from './leaders.js';

const spot = (shape: string, count: number, box: number[]) => ({
  position: 'top right',
  shape,
  count,
  box,
});

describe('leaderSlots', () => {
  it("splits a spot into one place per leader, each with the old leader's face", () => {
    const slots = leaderSlots(
      {
        leader_spots: [
          spot('round photos with saffron ring', 2, [0.6, 0.02, 0.98, 0.16]),
        ],
        people: [],
      },
      [
        { bbox: [0.85, 0.05, 0.9, 0.11] },
        { bbox: [0.66, 0.05, 0.71, 0.11] },
        { bbox: [0.3, 0.4, 0.5, 0.6] }, // the main person, outside the spot
      ],
    );
    expect(slots).toHaveLength(2);
    expect(slots.map((s) => s.shape)).toEqual(['round', 'round']);
    expect(slots[0].face).toEqual([0.66, 0.05, 0.71, 0.11]);
    expect(slots[1].face).toEqual([0.85, 0.05, 0.9, 0.11]);
    expect(slots[0].cell[2]).toBeCloseTo(0.79, 5);
  });

  it('adds supporting leaders shown outside the spots, as cut-outs', () => {
    const slots = leaderSlots(
      {
        leader_spots: [],
        people: [
          {
            role: 'supporting_leader',
            shot: 'head and shoulders cut-out',
            position: 'top left',
            size: '',
            treatment: 'full colour photo',
            attire: '',
            box: [0.02, 0.02, 0.15, 0.15],
          },
        ],
      },
      [{ bbox: [0.06, 0.04, 0.1, 0.09] }],
    );
    expect(slots).toEqual([
      {
        cell: [0.02, 0.02, 0.15, 0.15],
        face: [0.06, 0.04, 0.1, 0.09],
        shape: 'cutout',
      },
    ]);
  });
});

describe('nextSlot', () => {
  it('continues the row with the same spacing, towards the middle', () => {
    const a = {
      cell: [0.8, 0.02, 0.9, 0.1],
      face: null,
      shape: 'round',
    } as const;
    const next = nextSlot([{ ...a, cell: [...a.cell] }]);
    expect(next!.cell[0]).toBeLessThan(0.8);
    const row = nextSlot([
      { cell: [0.1, 0.02, 0.2, 0.1], face: null, shape: 'round' },
      { cell: [0.22, 0.02, 0.32, 0.1], face: null, shape: 'round' },
    ]);
    expect(row!.cell[0]).toBeCloseTo(0.34, 5);
    expect(
      nextSlot([{ cell: [0.9, 0.02, 1, 0.1], face: null, shape: 'round' }])!
        .cell[0],
    ).toBeLessThan(0.9);
  });
});

describe('drawInSlot', () => {
  it('fills the round frame with the old photo background, the new face at the old face, ring untouched', async () => {
    const W = 400;
    // Reference: a saffron ring (r 50) round a pale blue photo, centred at (200, 100).
    const reference = await sharp(
      Buffer.from(
        `<svg width="${W}" height="${W}"><rect width="${W}" height="${W}" fill="#ffffff"/><circle cx="200" cy="100" r="50" fill="#ff9933"/><circle cx="200" cy="100" r="44" fill="#c8dcf0"/></svg>`,
      ),
    )
      .png()
      .toBuffer();
    // New leader: a red "face" block on transparency.
    const bust: Bust = {
      image: await sharp({
        create: {
          width: 100,
          height: 100,
          channels: 4,
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        },
      })
        .composite([
          {
            input: await sharp({
              create: {
                width: 30,
                height: 30,
                channels: 4,
                background: { r: 200, g: 0, b: 0, alpha: 1 },
              },
            })
              .png()
              .toBuffer(),
            left: 35,
            top: 20,
          },
        ])
        .png()
        .toBuffer(),
      face: [0.35, 0.2, 0.65, 0.5],
      source: 'transparent',
    };
    const drawn = await drawInSlot(
      bust,
      {
        cell: [0.375, 0.125, 0.625, 0.375],
        face: [0.47, 0.18, 0.53, 0.24],
        shape: 'round',
      },
      reference,
      { width: W, height: W },
    );
    const placed = await sharp(reference)
      .composite([
        {
          input: drawn.image,
          left: Math.round(drawn.box[0] * W),
          top: Math.round(drawn.box[1] * W),
        },
      ])
      .raw()
      .toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => {
      const i = (y * W + x) * placed.info.channels;
      return [...placed.data.subarray(i, i + 3)];
    };
    // The new face sits on the old face's centre (200, 84).
    expect(px(200, 84)).toEqual([200, 0, 0]);
    // Inside the frame, away from the face: the old photo's own background colour.
    expect(px(170, 70).map((v) => Math.round(v / 8))).toEqual(
      [0xc8, 0xdc, 0xf0].map((v) => Math.round(v / 8)),
    );
    // The ring is untouched.
    expect(px(200, 148)).toEqual([0xff, 0x99, 0x33]);
  });
});
