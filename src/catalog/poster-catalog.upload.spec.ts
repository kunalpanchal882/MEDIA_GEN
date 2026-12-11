import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { AiService } from '@nestjs/ai';
import type { Queue } from 'bullmq';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MediaBucketService } from '../supabase/media-bucket.service.js';
import { UPLOAD_CONCURRENCY } from './catalog.constants.js';
import { PosterCatalogService, sameUpload } from './poster-catalog.service.js';
import type { TemplateEmbeddingService } from './template-embedding.service.js';
import type { UploadBatchesService } from './upload-batches.service.js';

const png = (r: number) =>
  sharp({
    create: { width: 8, height: 8, channels: 3, background: { r, g: 0, b: 0 } },
  })
    .png()
    .toBuffer();

function service() {
  let rows = 0;
  let running = 0;
  const seen = { most: 0 };
  const create = vi.fn(async () => ({
    id: `row-${++rows}`,
    mediaPath: null,
    status: 'pending',
  }));
  const prisma = {
    assertConfigured: vi.fn(),
    posterExtraction: {
      findUnique: vi.fn(async () => null),
      create,
      update: vi.fn(async () => ({})),
    },
  };
  const media = {
    configured: true,
    upload: vi.fn(async (path: string) => {
      seen.most = Math.max(seen.most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return { id: path, path };
    }),
  };
  const batches = {
    resolve: vi.fn(async () => ({ id: 'batch-1' })),
    tally: vi.fn(async () => undefined),
  };
  const queue = { add: vi.fn(async () => ({})) };
  const posters = new PosterCatalogService(
    prisma as unknown as PrismaService,
    media as unknown as MediaBucketService,
    {} as AiService,
    batches as unknown as UploadBatchesService,
    {} as TemplateEmbeddingService,
    queue as unknown as Queue,
  );
  return { posters, create, queue, batches, seen };
}

describe('PosterCatalogService.addBatch', () => {
  it('stores the same image once when it is twice in one upload', async () => {
    const { posters, create, queue, batches } = service();
    const [a, b] = await Promise.all([png(10), png(200)]);
    const { results } = await posters.addBatch([
      { buffer: a, originalname: 'a.png' },
      { buffer: a, originalname: 'a-copy.png' },
      { buffer: b, originalname: 'b.png' },
    ]);
    expect(results.map((r) => [r.file, r.result])).toEqual([
      ['a.png', 'queued'],
      ['a-copy.png', 'duplicate'],
      ['b.png', 'queued'],
    ]);
    expect(results[1]).toMatchObject({ id: (results[0] as { id: string }).id });
    expect(create).toHaveBeenCalledTimes(2);
    expect(queue.add).toHaveBeenCalledTimes(2);
    expect(batches.tally).toHaveBeenCalledWith('batch-1', {
      accepted: 2,
      duplicate: 1,
      rejected: 0,
    });
  });

  it(`stores files ${UPLOAD_CONCURRENCY} at a time, results in file order`, async () => {
    const { posters, seen } = service();
    const files = await Promise.all(
      Array.from({ length: 12 }, async (_, i) => ({
        buffer: await png(i * 20),
        originalname: `p${i}.png`,
      })),
    );
    const { results } = await posters.addBatch(files);
    expect(results.map((r) => r.file)).toEqual(
      files.map((f) => f.originalname),
    );
    expect(seen.most).toBeGreaterThan(1);
    expect(seen.most).toBeLessThanOrEqual(UPLOAD_CONCURRENCY);
  });
});

describe('sameUpload', () => {
  it('shares a rejection, and marks a copy of a queued file as a pending duplicate', () => {
    expect(
      sameUpload('x.png', { file: 'a', result: 'rejected', error: 'bad' }),
    ).toEqual({ file: 'x.png', result: 'rejected', error: 'bad' });
    expect(
      sameUpload('x.png', { file: 'a', result: 'queued', id: '1' }),
    ).toEqual({
      file: 'x.png',
      result: 'duplicate',
      id: '1',
      status: 'pending',
    });
  });
});
