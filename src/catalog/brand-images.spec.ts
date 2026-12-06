import sharp, { type Color } from 'sharp';
import {
  clearEdgeShare,
  LEADER_FRAME,
  LOGO_FILL,
  mainColours,
  opaqueBounds,
  removePlainBackground,
  squareLeader,
  squareLogo,
} from './brand-images.js';

const clear = { r: 0, g: 0, b: 0, alpha: 0 };

/** A canvas with one solid rectangle on it. */
async function rect(
  width: number,
  height: number,
  background: Color,
  box: { left: number; top: number; width: number; height: number },
  fill = { r: 220, g: 60, b: 20, alpha: 1 },
) {
  const block = await sharp({
    create: {
      width: box.width,
      height: box.height,
      channels: 4,
      background: fill,
    },
  })
    .png()
    .toBuffer();
  return sharp({ create: { width, height, channels: 4, background } })
    .composite([{ input: block, left: box.left, top: box.top }])
    .png()
    .toBuffer();
}

describe('clearEdgeShare', () => {
  it('tells a cut-out from a photo', async () => {
    expect(
      await clearEdgeShare(
        await rect(200, 200, clear, {
          left: 50,
          top: 50,
          width: 100,
          height: 100,
        }),
      ),
    ).toBe(1);
    expect(
      await clearEdgeShare(
        await rect(200, 200, '#ffffff', {
          left: 50,
          top: 50,
          width: 100,
          height: 100,
        }),
      ),
    ).toBe(0);
  });
});

describe('removePlainBackground', () => {
  it('clears a plain background joined to the edge and keeps the logo', async () => {
    const logo = await rect(200, 100, '#ffffff', {
      left: 40,
      top: 20,
      width: 120,
      height: 60,
    });
    const keyed = await removePlainBackground(logo);
    expect(keyed).not.toBeNull();
    expect(await opaqueBounds(keyed!, 128)).toEqual({
      left: 40,
      top: 20,
      width: 120,
      height: 60,
    });
  });

  it('keeps background-coloured pixels inside the logo', async () => {
    // A white hole inside a red ring stays: it cannot be reached from the edge.
    const ring = await rect(200, 200, '#ffffff', {
      left: 40,
      top: 40,
      width: 120,
      height: 120,
    });
    const hole = await sharp({
      create: { width: 40, height: 40, channels: 4, background: '#ffffff' },
    })
      .png()
      .toBuffer();
    const logo = await sharp(ring)
      .composite([{ input: hole, left: 80, top: 80 }])
      .png()
      .toBuffer();
    const { data, info } = await sharp((await removePlainBackground(logo))!)
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data[(100 * info.width + 100) * 4 + 3]).toBe(255);
    expect(data[(5 * info.width + 5) * 4 + 3]).toBe(0);
  });

  it('gives up on a busy background', async () => {
    const noise = Buffer.alloc(100 * 100 * 3);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 7919) % 256;
    const photo = await sharp(noise, {
      raw: { width: 100, height: 100, channels: 3 },
    })
      .png()
      .toBuffer();
    expect(await removePlainBackground(photo)).toBeNull();
  });
});

describe('squareLogo', () => {
  it('trims, keeps the shape and centres the logo with the same padding', async () => {
    const wide = await rect(600, 400, clear, {
      left: 100,
      top: 150,
      width: 400,
      height: 100,
    });
    const { image, aspect, contentBox } = await squareLogo(wide, 512);
    expect(await sharp(image).metadata()).toMatchObject({
      width: 512,
      height: 512,
      hasAlpha: true,
    });
    expect(aspect).toBe(4);
    const [l, t, r, b] = contentBox;
    expect(r - l).toBeCloseTo(LOGO_FILL, 2);
    expect((r - l) / (b - t)).toBeCloseTo(4, 1);
    expect(l + r).toBeCloseTo(1, 2);
    expect(t + b).toBeCloseTo(1, 2);
  });
});

describe('squareLeader', () => {
  it('frames head and shoulders with the face at a fixed size and place', async () => {
    // A 400×600 cut-out whose "face" is 80 px tall at (160..240, 100..180).
    const leader = await rect(400, 600, clear, {
      left: 120,
      top: 60,
      width: 160,
      height: 500,
    });
    const face = [160 / 400, 100 / 600, 240 / 400, 180 / 600];
    const { image, faceBox } = await squareLeader(leader, face, 320);
    expect(await sharp(image).metadata()).toMatchObject({
      width: 320,
      height: 320,
    });
    const [l, t, r, b] = faceBox;
    expect(b - t).toBeCloseTo(1 / LEADER_FRAME.wide, 3);
    expect(t).toBeCloseTo(LEADER_FRAME.above / LEADER_FRAME.wide, 3);
    expect((l + r) / 2).toBeCloseTo(0.5, 3);
  });

  it('leaves the frame clear where it runs past the photo', async () => {
    // Face near the top edge: the frame starts above the photo.
    const leader = await rect(300, 300, '#808080', {
      left: 0,
      top: 0,
      width: 300,
      height: 300,
    });
    const { image } = await squareLeader(leader, [0.4, 0.02, 0.6, 0.22], 256);
    const { data } = await sharp(image)
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data[3]).toBe(0);
  });
});

describe('mainColours', () => {
  it('lists the visible colours, most used first', async () => {
    const two = await sharp(
      await rect(
        200,
        100,
        clear,
        { left: 0, top: 0, width: 150, height: 100 },
        { r: 255, g: 153, b: 51, alpha: 1 },
      ),
    )
      .composite([
        {
          input: await rect(
            50,
            100,
            { r: 19, g: 136, b: 8, alpha: 1 },
            { left: 0, top: 0, width: 1, height: 1 },
            { r: 19, g: 136, b: 8, alpha: 1 },
          ),
          left: 150,
          top: 0,
        },
      ])
      .png()
      .toBuffer();
    const colours = await mainColours(two);
    expect(colours.length).toBe(2);
    expect(colours[0]).toBe('#ff9933');
  });
});
