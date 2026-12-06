import sharp from 'sharp';
import { join } from 'node:path';
import { keyGreen, opaqueBorder } from './green-screen.js';
import { composeLayered } from './layered-composer.js';
import { MULTI_POSE_MONTAGE, toBox } from './templates.js';

describe('keyGreen', () => {
  it('makes the green backdrop transparent and keeps the subject opaque and unchanged', async () => {
    const image = await sharp({
      create: { width: 40, height: 20, channels: 3, background: '#00FF00' },
    })
      .composite([
        {
          input: await sharp({
            create: {
              width: 20,
              height: 20,
              channels: 3,
              background: '#C08060',
            },
          })
            .png()
            .toBuffer(),
          left: 20,
          top: 0,
        },
      ])
      .png()
      .toBuffer();
    const { data } = await sharp(await keyGreen(image))
      .raw()
      .toBuffer({ resolveWithObject: true });
    const at = (x: number) => [
      ...data.subarray((10 * 40 + x) * 4, (10 * 40 + x) * 4 + 4),
    ];
    expect(at(5)[3]).toBe(0);
    expect(at(30)).toEqual([0xc0, 0x80, 0x60, 255]);
  });

  it('leaves the keyed-out backdrop of a pose transparent on the poster', async () => {
    const solid = (width: number, height: number, background: string) =>
      sharp({ create: { width, height, channels: 3, background } })
        .png()
        .toBuffer();
    // An L-shaped figure, so keyed green remains inside its bounding box after trimming.
    const pose = await keyGreen(
      await sharp(await solid(800, 1000, '#00FF00'))
        .composite([
          { input: await solid(100, 800, '#C08060'), left: 100, top: 100 },
          { input: await solid(600, 100, '#C08060'), left: 100, top: 100 },
        ])
        .png()
        .toBuffer(),
    );
    const template = MULTI_POSE_MONTAGE;
    const poster = await composeLayered(
      {
        plate: await solid(1024, 1280, '#F0F0F0'),
        logo: await solid(100, 100, '#FF9933'),
        poses: [pose, pose, pose, pose],
        texts: { title: 'x', greeting: 'y', senderName: 'z' },
      },
      { ...template, plateFloor: 0 },
      join(import.meta.dirname, '../../../assets/fonts'),
    );
    // The colour hero pose (second): its lower-right inside the L is plate, not black.
    const hero = template.elements.filter(
      (element) => element.kind === 'pose',
    )[1];
    const box = toBox(hero.box, template.width, template.height);
    const { data, info } = await sharp(poster)
      .raw()
      .toBuffer({ resolveWithObject: true });
    const x = box.left + Math.round(box.width * 0.6);
    const y = box.top + Math.round(box.height * 0.3);
    const i = (y * info.width + x) * info.channels;
    expect(data[i]).toBeGreaterThan(200);
  }, 20_000); // A full-size poster: slow when the whole suite runs in parallel.
});

describe('opaqueBorder', () => {
  it('is near zero for a figure keyed off green and high for a backdrop that stayed', async () => {
    const figure = (backdrop: string) =>
      sharp({
        create: { width: 40, height: 50, channels: 3, background: backdrop },
      })
        .composite([
          {
            input: {
              create: {
                width: 20,
                height: 30,
                channels: 3,
                background: '#AA5533',
              },
            },
            left: 10,
            top: 20,
          },
        ])
        .png()
        .toBuffer();
    expect(
      await opaqueBorder(await keyGreen(await figure('#00FF00'))),
    ).toBeLessThan(0.1);
    expect(
      await opaqueBorder(await keyGreen(await figure('#F2F2F2'))),
    ).toBeGreaterThan(0.9);
  });
});
