import { describe, expect, it, vi } from 'vitest';
import type { AiService } from '@nestjs/ai';
import type { RankedTemplate } from '../templates/template-ranking.js';
import {
  pickAligned,
  TemplateAlignmentService,
  type AlignmentAnswer,
} from './template-alignment.js';

const template = (id: string, category = 'Birthday'): RankedTemplate =>
  ({
    id,
    sourceName: `${id}.png`,
    category,
    posterType: null,
    occasion: null,
    keywords: [],
    summary: null,
  }) as unknown as RankedTemplate;
const candidates = [template('a', 'Jayanti'), template('b'), template('c')];
const answer = (over: Partial<AlignmentAnswer>): AlignmentAnswer => ({
  verdicts: [
    { index: 1, fits: false, reason: 'a Jayanti' },
    { index: 2, fits: true, reason: 'a birthday' },
    { index: 3, fits: true, reason: 'a birthday' },
  ],
  best: 3,
  ...over,
});

describe('pickAligned', () => {
  it('takes the best one when its verdict agrees', () => {
    expect(pickAligned(answer({}), candidates)?.id).toBe('c');
  });

  it('falls back to the first that fits when "best" does not fit', () => {
    expect(pickAligned(answer({ best: 1 }), candidates)?.id).toBe('b');
  });

  it('returns none when nothing fits', () => {
    expect(
      pickAligned(
        answer({
          best: null,
          verdicts: [{ index: 1, fits: false, reason: 'no' }],
        }),
        candidates,
      ),
    ).toBeNull();
  });

  it('ignores numbers outside the list', () => {
    expect(
      pickAligned(
        answer({ best: 7, verdicts: [{ index: 7, fits: true, reason: '?' }] }),
        candidates,
      ),
    ).toBeNull();
  });
});

describe('TemplateAlignmentService', () => {
  it('keeps the top result unchecked when the model call fails', async () => {
    const ai = {
      generateObject: vi.fn().mockRejectedValue(new Error('down')),
    } as unknown as AiService;
    const result = await new TemplateAlignmentService(ai).check(
      'birthday wish',
      'birthday',
      candidates,
    );
    expect(result).toMatchObject({ unchecked: true, template: { id: 'a' } });
  });

  it('makes no call without results', async () => {
    const generateObject = vi.fn();
    const result = await new TemplateAlignmentService({
      generateObject,
    } as unknown as AiService).check('x', 'news', []);
    expect(result.template).toBeNull();
    expect(generateObject).not.toHaveBeenCalled();
  });
});
