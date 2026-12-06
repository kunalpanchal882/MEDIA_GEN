import { Prisma } from '../generated/prisma/client.js';
import { UploadBatchesService } from './upload-batches.service.js';

const batch = (over: object = {}) => ({
  id: 'b1',
  kind: 'posters',
  label: 'Diwali',
  imageCount: 3,
  acceptedCount: 3,
  duplicateCount: 0,
  rejectedCount: 0,
  totalCostUsd: new Prisma.Decimal('0.0612'),
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

function setup(found: object | null, groups: object[] = []) {
  const prisma = {
    assertConfigured: vi.fn(),
    uploadBatch: {
      findUnique: vi.fn().mockResolvedValue(found),
      create: vi
        .fn()
        .mockImplementation(({ data }) => Promise.resolve(batch(data))),
      update: vi.fn(),
    },
    posterExtraction: { groupBy: vi.fn().mockResolvedValue(groups) },
    partyLeader: { groupBy: vi.fn().mockResolvedValue([]) },
    partyLogo: { groupBy: vi.fn().mockResolvedValue([]) },
  };
  const withTx = Object.assign(prisma, {
    $transaction: vi.fn((fn: (tx: typeof prisma) => unknown) => fn(prisma)),
  });
  return { prisma: withTx, service: new UploadBatchesService(withTx as never) };
}

describe('UploadBatchesService', () => {
  it('opens a batch when the upload did not', async () => {
    const { prisma, service } = setup(null);
    await service.resolve('leaders', undefined, {
      label: 'BJP: 2 leaders',
      imageCount: 2,
    });
    expect(prisma.uploadBatch.create).toHaveBeenCalledWith({
      data: { kind: 'leaders', label: 'BJP: 2 leaders', imageCount: 2 },
    });
  });

  it('refuses a batch of another kind', async () => {
    const { service } = setup(batch({ kind: 'logos' }));
    await expect(
      service.resolve('posters', 'b1', { label: '', imageCount: 1 }),
    ).rejects.toThrow(/for logos/);
  });

  it('adds to the running total rather than overwriting it', () => {
    const { prisma, service } = setup(null);
    void service.addCost('b1', 0.02);
    expect(prisma.uploadBatch.update).toHaveBeenCalledWith({
      where: { id: 'b1' },
      data: { totalCostUsd: { increment: 0.02 } },
    });
  });

  it('reads progress from the items and is finished when none are waiting', async () => {
    const { service } = setup(batch(), [
      { batchId: 'b1', status: 'done', _count: { _all: 2 } },
      { batchId: 'b1', status: 'processing', _count: { _all: 1 } },
    ]);
    const view = await service.get('b1');
    expect(view.totalCostUsd).toBe(0.0612);
    expect(view.progress).toEqual({
      pending: 0,
      processing: 1,
      done: 2,
      failed: 0,
    });
    expect(view.finished).toBe(false);
  });
});
