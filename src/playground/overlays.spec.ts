import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  leaderCells,
  logoBox,
  pasteOverlays,
  portraitSquare,
  roundPhoto,
} from './overlays.js';

describe('leaderCells', () => {
  it("splits the reference's leader spots into one cell per leader", () => {
    const cells = leaderCells(
      {
        leader_spots: [
          { position: '', shape: '', count: 2, box: [0, 0, 0.4, 0.1] },
        ],
      },
      2,
    );
    expect(cells).toEqual([
      [0, 0, 0.2, 0.1],
      [0.2, 0, 0.4, 0.1],
    ]);
  });

  it('puts leaders without a spot in a row at the top right', () => {
    const cells = leaderCells({ leader_spots: [] }, 2);
    expect(cells).toHaveLength(2);
    expect(cells[0][0]).toBeGreaterThanOrEqual(0.6);
  });
});

describe('logoBox', () => {
  it("prefers the party's logo spot and ignores broken boxes", () => {
    expect(
      logoBox({
        logos: [
          {
            description: '',
            owner: 'designer_or_company',
            position: '',
            box: [0.8, 0.9, 0.95, 0.98],
          },
          {
            description: '',
            owner: 'party',
            position: '',
            box: [0.4, 0.4, 0.3, 0.5],
          },
          {
            description: '',
            owner: 'party',
            position: '',
            box: [0.05, 0.05, 0.2, 0.15],
          },
        ],
      }),
    ).toEqual([0.05, 0.05, 0.2, 0.15]);
  });
});

describe('pasteOverlays', () => {
  it('pastes a round leader photo into its spot', async () => {
    const poster = await sharp({
      create: { width: 200, height: 200, channels: 3, background: '#ffffff' },
    })
      .png()
      .toBuffer();
    const leader = await sharp({
      create: { width: 50, height: 50, channels: 3, background: '#0000ff' },
    })
      .png()
      .toBuffer();
    const out = await pasteOverlays(
      poster,
      {
        leader_spots: [
          { position: '', shape: '', count: 1, box: [0, 0, 0.5, 0.5] },
        ],
        logos: [],
      },
      { leaders: [{ data: leader, mediaType: 'image/png' }] },
    );
    const { data, info } = await sharp(out)
      .raw()
      .toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => {
      const start = (y * info.width + x) * info.channels;
      return [...data.subarray(start, start + 3)];
    };
    expect(at(50, 50)).toEqual([0, 0, 255]); // centre of the spot: the photo
    expect(at(150, 150)).toEqual([255, 255, 255]); // elsewhere untouched
  });
});

describe('portraitSquare', () => {
  it('frames head and shoulders around the face, inside the photo', () => {
    // 1000×1500 photo, face 200px tall near the top.
    const square = portraitSquare(1000, 1500, [0.4, 0.1, 0.6, 0.2333]);
    expect(square).toEqual({ left: 250, top: 60, width: 500, height: 500 });
  });

  it('stays inside the photo when the face is at an edge, and is null without a face', () => {
    const square = portraitSquare(400, 400, [0, 0, 0.5, 0.5])!;
    expect(square.left).toBe(0);
    expect(square.top).toBe(0);
    expect(square.width).toBe(400);
    expect(portraitSquare(400, 400, null)).toBeNull();
  });
});

describe('roundPhoto without a ring', () => {
  it('has no outline: the photo itself reaches the edge and fades out there', async () => {
    const photo = await sharp({
      create: { width: 200, height: 200, channels: 3, background: '#2050c0' },
    })
      .png()
      .toBuffer();
    const { data, info } = await sharp(await roundPhoto(photo, 100, null, null))
      .raw()
      .toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => {
      const i = (y * info.width + x) * info.channels;
      return [...data.subarray(i, i + 4)];
    };
    expect(info.width).toBe(100);
    expect(px(50, 50)).toEqual([0x20, 0x50, 0xc0, 255]);
    // Just inside the edge: still the photo's colour (no ring), partly transparent.
    const edge = px(50, 2);
    expect(edge.slice(0, 3)).toEqual([0x20, 0x50, 0xc0]);
    expect(edge[3]).toBeLessThan(200);
    expect(px(0, 0)[3]).toBe(0);
  });
});
