import type { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import { envSchema } from '../config/env.schema.js';
import { CatalogProcessor } from './catalog.processor.js';
import type { PosterCatalogService } from './poster-catalog.service.js';

const concurrency = (value?: string) =>
  envSchema.shape.CATALOG_CONCURRENCY.safeParse(value);

describe('CATALOG_CONCURRENCY', () => {
  it('defaults to 10 and accepts 1 to 50', () => {
    expect(concurrency(undefined).data).toBe(10);
    expect(concurrency('25').data).toBe(25);
    expect(concurrency('0').success).toBe(false);
    expect(concurrency('51').success).toBe(false);
  });
});

describe('CatalogProcessor', () => {
  it('sets the worker to the configured concurrency at startup', () => {
    const config = { get: () => 10 } as unknown as ConfigService;
    const processor = new CatalogProcessor(
      {} as PosterCatalogService,
      config as never,
    );
    const worker = { concurrency: 1 };
    Object.defineProperty(processor, 'worker', { get: () => worker });
    processor.onApplicationBootstrap();
    expect(worker.concurrency).toBe(10);
  });
});
