import {
  BadGatewayException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import type { ImageModelsService } from '../../ai/image-models.service.js';
import type { AssetsService } from '../../assets/assets.service.js';
import type { Env } from '../../config/env.schema.js';
import type { LibraryService } from '../../library/library.service.js';
import type { CompositorService } from '../pipeline/compositor.service.js';
import type { FaceVerifierService } from '../pipeline/face-verifier.service.js';
import {
  LayeredPosterService,
  paperColour,
  platePrompt,
} from './layered-poster.service.js';
import type { LayoutRefinerService } from './layout-refiner.service.js';
import { CLEAN_SIDE_PORTRAIT } from './templates.js';

const png = (color: string) =>
  sharp({ create: { width: 64, height: 64, channels: 4, background: color } })
    .png()
    .toBuffer();

const recipe = (archetype: string) => ({
  archetype,
  background: {
    base: 'smoke_or_ink',
    tonality: 'warm',
    elements: ['temple', 'smoke'],
    description: 'Dark backdrop with saffron smoke and a temple spire.',
  },
});
const analysis = (archetype = 'clean_side_portrait') => ({
  palette: { dominant: ['#1E1410'], accent: ['#FFEA00'] },
  design: recipe(archetype),
});

const input = {
  referenceDesignId: 'f1a33f41-66ab-45a6-8cc9-8c568107cfc0',
  personAssetId: '11111111-1111-4111-8111-111111111111',
  logoAssetId: '22222222-2222-4222-8222-222222222222',
  hero: 'Lord Hanuman seated in blessing pose',
  texts: { title: 'हनुमान जन्मोत्सव', greeting: 'शुभेच्छा', senderName: 'रोहित' },
  model: 'nano-banana-pro' as const,
  variants: 1,
  leaderRowAssetIds: [],
};

async function setup(archetype: string, similarity: number | null) {
  const image = { data: await png('#808080'), mediaType: 'image/png' };
  const service = new LayeredPosterService(
    {
      findLatestAnalysis: vi
        .fn()
        .mockResolvedValue({ version: 'v3', analysis: analysis(archetype) }),
      findMeasurements: vi.fn().mockResolvedValue({
        lightness: { mean: 80, p10: 40, p50: 85, p90: 95 },
      }),
      findImage: vi.fn().mockResolvedValue(image),
    } as unknown as LibraryService,
    {
      loadMany: vi.fn().mockResolvedValue([
        { id: 'p', kind: 'leader', name: 'x', image, cutout: null },
        { id: 'l', kind: 'logo', name: 'BJP', image, cutout: null },
      ]),
    } as unknown as AssetsService,
    {
      generate: vi
        .fn()
        .mockResolvedValue({ ...image, modelId: 'plate-model', costUsd: null }),
      cutout: vi.fn().mockResolvedValue({
        ...image,
        modelId: 'cutout-model',
        costUsd: null,
      }),
    } as unknown as ImageModelsService,
    {
      similarity: vi.fn().mockResolvedValue(similarity),
    } as unknown as FaceVerifierService,
    {
      applyComplianceLabel: vi.fn(async (b: Buffer) => b),
    } as unknown as CompositorService,
    {
      get: (key: string) =>
        ({ FONTS_DIR: 'assets/fonts', CUTOUT_MIN_FACE_SIMILARITY: 0.6 })[key],
    } as unknown as ConfigService<Env, true>,
    {
      // The refiner composes the start layout once and keeps it.
      refine: vi.fn(
        async (
          _id: string,
          _ref: unknown,
          template: unknown,
          compose: (t: unknown) => Promise<Buffer>,
        ) => ({
          template,
          image: await compose(template),
          score: 8,
          rounds: [],
          fromPattern: false,
        }),
      ),
    } as unknown as LayoutRefinerService,
  );
  return { service };
}

describe('LayeredPosterService', () => {
  it('renders the labelled poster and records the verified cutout', async () => {
    const { service } = await setup('clean_side_portrait', 0.93);
    const result = await service.render(input);
    expect(result.record.analysisVersion).toBe('v3');
    expect(result.image).toBeInstanceOf(Buffer);
    // The grey test plate (lightness ~54) is lifted toward the reference's median of 85.
    expect(result.record.plateFloor).toBeGreaterThan(100);
    expect(result.record.layout).toEqual({
      score: 8,
      rounds: [],
      fromPattern: false,
    });
    expect(result.record.cutout).toEqual({
      source: 'generated',
      model: 'cutout-model',
      faceSimilarity: 0.93,
    });
  });

  it('refuses a cutout whose face no longer matches the photo', async () => {
    const { service } = await setup('clean_side_portrait', 0.3);
    await expect(service.render(input)).rejects.toBeInstanceOf(
      BadGatewayException,
    );
  });

  it('uses the leader tribute layout when a hero photo is given, whatever the archetype', async () => {
    const { service } = await setup('narrative_collage', 0.9);
    const result = await service.render({
      ...input,
      hero: undefined,
      heroPhotoAssetId: '33333333-3333-4333-8333-333333333333',
    });
    expect(result.record.archetype).toBe('leader_tribute');
    expect(result.platePrompt).toContain('No hero and no figures');
  });

  it('refuses archetypes that have no template yet', async () => {
    const { service } = await setup('narrative_collage', 0.9);
    await expect(service.render(input)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
  });
});

describe('platePrompt', () => {
  it('carries the recipe look and bans text and real people', () => {
    const prompt = platePrompt(
      recipe('clean_side_portrait') as never,
      analysis() as never,
      CLEAN_SIDE_PORTRAIT,
      { hero: 'Lord Hanuman seated in blessing pose' },
    );
    expect(prompt).toContain('Lord Hanuman seated in blessing pose');
    expect(prompt).toContain('saffron smoke and a temple spire');
    expect(prompt).toContain('no text, letters, numbers');
    expect(prompt).toContain('No real or modern people');
  });
});

describe('paperColour', () => {
  it('picks the lightest colour that covers at least a tenth of the plate', () => {
    expect(
      paperColour([
        { color: '#404040', share: 0.5 },
        { color: '#F0E8D8', share: 0.3 },
        { color: '#FFFFFF', share: 0.05 },
      ]),
    ).toBe('#F0E8D8');
  });
});
