import type { StorageDisk } from '@nestjs/storage';
import type { PosterRequest } from '../../database/schema/posters.js';
import type { LayeredPosterService } from '../layered/layered-poster.service.js';
import type { CreatePoster } from '../posters.schemas.js';
import type { PosterRepository } from '../repository/poster.repository.js';
import { PosterPipelineService } from './poster-pipeline.service.js';
import type { QaReport, QaService } from './qa.service.js';

const input: CreatePoster = {
  referenceDesignId: '00000000-0000-4000-8000-000000000001',
  personAssetId: '00000000-0000-4000-8000-000000000002',
  logoAssetId: '00000000-0000-4000-8000-000000000003',
  leaderRowAssetIds: ['00000000-0000-4000-8000-000000000004'],
  texts: { title: 'कुणाल', greeting: 'शुभेच्छा', senderName: 'भाजपा' },
  variants: 2,
  model: 'nano-banana-pro',
};

const rendered = {
  image: Buffer.from('png'),
  plateModel: 'plate-model',
  platePrompt: 'paint a plate',
  costUsd: 0.2,
  record: {
    archetype: 'multi_pose_montage',
    referenceDesignId: input.referenceDesignId,
    analysisVersion: 'v3',
    plateFloor: 60,
    cutout: null,
    poses: [{ pose: 'namaste', faceSimilarity: 0.75 }],
  },
};

const report = (textPassed: boolean): QaReport => ({
  passed: false,
  text: {
    checked: true,
    passed: textPassed,
    missing: textPassed ? [] : ['कुणाल'],
  },
  faces: { checked: false, passed: true, scores: [] },
  layout: { passed: true, zones: [] },
  critic: { passed: true, score: 8, generic: false, issues: [] },
});

function setup(render: () => Promise<typeof rendered>, qa: QaReport[]) {
  const posters = {
    claim: vi.fn().mockResolvedValue({ id: 'r1', input } as PosterRequest),
    insertVariant: vi.fn(),
    finish: vi.fn(),
  };
  const check = vi.fn();
  for (const next of qa) check.mockResolvedValueOnce(next);
  const disk = { put: vi.fn() };
  const pipeline = new PosterPipelineService(
    posters as unknown as PosterRepository,
    { render: vi.fn(render) } as unknown as LayeredPosterService,
    { check } as unknown as QaService,
    disk as unknown as StorageDisk,
  );
  return { pipeline, posters, disk };
}

describe('PosterPipelineService', () => {
  it('stores every variant with its record, accepting only those that pass QA', async () => {
    const { pipeline, posters, disk } = setup(
      async () => rendered,
      [report(true), report(false)],
    );
    await pipeline.run('r1');

    expect(disk.put).toHaveBeenCalledWith('posters/r1/0.png', rendered.image, {
      contentType: 'image/png',
    });
    const [first, second] = posters.insertVariant.mock.calls.map(
      ([variant]) => variant,
    );
    expect(first).toMatchObject({
      index: 0,
      status: 'accepted',
      model: 'plate-model',
      artDirection: rendered.record,
      referenceDesignIds: [input.referenceDesignId],
      assetIds: [
        input.personAssetId,
        input.logoAssetId,
        ...input.leaderRowAssetIds,
      ],
      costUsd: 0.2,
    });
    // The pose's face check is carried into the QA report.
    expect(first.qa.faces).toEqual({
      checked: true,
      passed: true,
      scores: [{ assetId: input.personAssetId, similarity: 0.75 }],
    });
    expect(second).toMatchObject({ index: 1, status: 'rejected' });
    expect(posters.finish).toHaveBeenCalledWith('r1', 'completed');
  });

  it('fails the request when no variant could be rendered', async () => {
    const { pipeline, posters } = setup(async () => {
      throw new Error('pose changed the face');
    }, []);
    await expect(pipeline.run('r1')).rejects.toThrow('pose changed the face');
    expect(posters.insertVariant).not.toHaveBeenCalled();
    expect(posters.finish).not.toHaveBeenCalled();
  });
});
