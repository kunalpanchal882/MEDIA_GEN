import { describe, expect, it } from 'vitest';
import { mapLimit } from './map-limit.js';

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('mapLimit', () => {
  it('keeps the items order whatever finishes first', async () => {
    const out = await mapLimit([30, 5, 15, 1], 4, async (ms, i) => {
      await tick(ms);
      return i;
    });
    expect(out).toEqual([0, 1, 2, 3]);
  });

  it('never runs more than the limit at once', async () => {
    let running = 0;
    let most = 0;
    await mapLimit(
      Array.from({ length: 20 }, (_, i) => i),
      3,
      async () => {
        most = Math.max(most, ++running);
        await tick(2);
        running--;
      },
    );
    expect(most).toBe(3);
  });

  it('handles no items and a limit below one', async () => {
    expect(await mapLimit([], 5, async () => 1)).toEqual([]);
    expect(await mapLimit([1, 2], 0, async (n) => n * 2)).toEqual([2, 4]);
  });
});
