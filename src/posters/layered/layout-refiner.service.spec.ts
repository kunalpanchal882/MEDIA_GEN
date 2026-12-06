import type { AiService } from '@nestjs/ai';
import type { StorageDisk } from '@nestjs/storage';
import sharp from 'sharp';
import {
  adjust,
  describe as describeElements,
  LayoutRefinerService,
  signatureOf,
} from './layout-refiner.service.js';
import type { LayeredTemplate } from './templates.js';

const template: LayeredTemplate = {
  archetype: 'test',
  width: 100,
  height: 125,
  plateLayout: '',
  elements: [
    {
      kind: 'band',
      box: [0, 0.9, 1, 1],
      color: '#000000',
      opacity: 1,
      fade: 0,
    },
    { kind: 'person', box: [0.6, 0.6, 0.9, 1], crop: 1, fit: 'fill' },
    {
      kind: 'text',
      slot: 'title',
      box: [0.1, 0.1, 0.5, 0.2],
      style: { font: 'sans', fill: '#000000' },
    },
  ],
};

const white = () =>
  sharp({
    create: { width: 40, height: 50, channels: 3, background: '#ffffff' },
  })
    .png()
    .toBuffer();

describe('adjust', () => {
  it('scales an element about its centre, moves it and keeps it on the canvas', () => {
    const adjusted = adjust(template, [
      { id: 'e2', scale: 1.5, dx: 0, dy: 0, reason: 'title too small' },
      { id: 'e1', scale: 1.2, dx: 0.2, dy: 0, reason: 'figure too small' },
      { id: 'e0', scale: 2, dx: 0, dy: 0, reason: 'strips are not resized' },
    ]);
    expect(adjusted.elements[2].box).toEqual([0, 0.075, 0.6, 0.225]);
    // Moved right past the edge: slid back so it ends at the edge, same size.
    const [x1, , x2, y2] = adjusted.elements[1].box;
    expect(x2).toBe(1);
    expect(x2 - x1).toBeCloseTo(0.36, 5);
    expect(y2).toBe(1);
    expect(adjusted.elements[0].box).toEqual([0, 0.9, 1, 1]);
  });

  it('names elements for the critic and signs a template by its elements', () => {
    expect(describeElements(template)).toContain(
      'e2: text "title", box 10-50% across, 10-20% down',
    );
    expect(signatureOf(template)).toBe('band|person|text:title');
  });
});

describe('LayoutRefinerService', () => {
  function setup(
    critiques: { score: number; adjustments: unknown[] }[],
    saved?: object,
  ) {
    const generateObject = vi.fn();
    for (const critique of critiques)
      generateObject.mockResolvedValueOnce({ object: critique });
    const disk = {
      exists: vi.fn().mockResolvedValue(saved !== undefined),
      getBuffer: vi
        .fn()
        .mockResolvedValue(Buffer.from(JSON.stringify(saved ?? {}))),
      put: vi.fn(),
    };
    const refiner = new LayoutRefinerService(
      { generateObject } as unknown as AiService,
      disk as unknown as StorageDisk,
    );
    return { refiner, disk, generateObject };
  }

  it('applies the critique, recomposes, keeps the best round and saves it as the pattern', async () => {
    const { refiner, disk } = setup([
      {
        score: 5,
        adjustments: [
          { id: 'e2', scale: 1.5, dx: 0, dy: 0, reason: 'title too small' },
        ],
      },
      { score: 9, adjustments: [] },
    ]);
    const compose = vi.fn(async () => white());
    const result = await refiner.refine(
      'ref',
      { data: await white(), mediaType: 'image/png' },
      template,
      compose,
    );

    expect(compose).toHaveBeenCalledTimes(2);
    expect(result.score).toBe(9);
    expect(result.template.elements[2].box).toEqual([0, 0.075, 0.6, 0.225]);
    expect(result.rounds.map((round) => round.score)).toEqual([5, 9]);
    const [key, body] = disk.put.mock.calls[0];
    expect(key).toBe('layouts/ref.json');
    expect(JSON.parse(body.toString())).toMatchObject({
      score: 9,
      signature: 'band|person|text:title',
    });
  });

  it('starts from a saved pattern for the same elements and keeps a better one', async () => {
    const saved = {
      referenceDesignId: 'ref',
      signature: 'band|person|text:title',
      boxes: [
        [0, 0.9, 1, 1],
        [0.5, 0.5, 1, 1],
        [0.1, 0.1, 0.6, 0.25],
      ],
      score: 9.5,
      savedAt: '2026-12-05T00:00:00.000Z',
    };
    const { refiner, disk } = setup([{ score: 9, adjustments: [] }], saved);
    const result = await refiner.refine(
      'ref',
      { data: await white(), mediaType: 'image/png' },
      template,
      async () => white(),
    );
    expect(result.fromPattern).toBe(true);
    expect(result.template.elements[1].box).toEqual([0.5, 0.5, 1, 1]);
    // 9 is not better than the saved 9.5.
    expect(disk.put).not.toHaveBeenCalled();
  });

  it('keeps the poster when the critic fails', async () => {
    const { refiner, generateObject } = setup([]);
    generateObject.mockRejectedValue(new Error('timeout'));
    const result = await refiner.refine(
      'ref',
      { data: await white(), mediaType: 'image/png' },
      template,
      async () => white(),
    );
    expect(result.image).toBeInstanceOf(Buffer);
    expect(result.score).toBe(0);
  });
});
