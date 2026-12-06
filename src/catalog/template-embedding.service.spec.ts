import { describe, expect, it, vi } from 'vitest';
import {
  EMBEDDING_CONCURRENCY,
  TemplateEmbeddingService,
} from './template-embedding.service.js';

function setup(count: number, failing = new Set<string>()) {
  const posters = Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    sourceName: `p${i}.png`,
  }));
  const prisma = {
    assertConfigured: vi.fn(),
    posterExtraction: {
      findMany: vi.fn().mockResolvedValue(posters),
      count: vi.fn().mockResolvedValue(0),
    },
  };
  const config = { get: vi.fn().mockReturnValue('gemini-embedding-2') };
  const service = new TemplateEmbeddingService(
    prisma as never,
    {} as never,
    {} as never,
    config as never,
  );
  let active = 0;
  let peak = 0;
  const done: string[] = [];
  vi.spyOn(service, 'embed').mockImplementation(async (id: string) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
    if (failing.has(id)) throw new Error('quota');
    done.push(id);
  });
  return { service, done, peak: () => peak };
}

const finished = async (service: TemplateEmbeddingService) =>
  vi.waitFor(async () =>
    expect((await service.status()).run?.running).toBe(false),
  );

describe('TemplateEmbeddingService.startMissing', () => {
  it('embeds every missing poster, several at a time', async () => {
    const { service, done, peak } = setup(30);
    expect(service.startMissing().running).toBe(true);
    await finished(service);
    expect(done).toHaveLength(30);
    expect(peak()).toBe(EMBEDDING_CONCURRENCY);
    expect((await service.status()).run).toMatchObject({
      total: 30,
      embedded: 30,
      failed: 0,
    });
  });

  it('counts failures with the file name and carries on', async () => {
    const { service, done } = setup(5, new Set(['p2']));
    service.startMissing();
    await finished(service);
    expect(done).toHaveLength(4);
    expect((await service.status()).run).toMatchObject({
      embedded: 4,
      failed: 1,
      errors: ['p2.png: quota'],
    });
  });

  it('does not start a second run while one is going', async () => {
    const { service, done } = setup(10);
    service.startMissing();
    service.startMissing();
    await finished(service);
    expect(done).toHaveLength(10);
  });
});
