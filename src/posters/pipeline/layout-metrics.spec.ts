import { intersectionOverUnion, layoutAdherence } from './layout-metrics.js';
import { findMissingTexts } from './text-match.js';

describe('intersectionOverUnion', () => {
  it('is 1 for identical boxes, 0 for disjoint ones and partial in between', () => {
    expect(intersectionOverUnion([0, 0, 0.5, 0.5], [0, 0, 0.5, 0.5])).toBe(1);
    expect(intersectionOverUnion([0, 0, 0.2, 0.2], [0.5, 0.5, 1, 1])).toBe(0);
    expect(
      intersectionOverUnion([0, 0, 0.5, 0.5], [0.25, 0, 0.75, 0.5]),
    ).toBeCloseTo(1 / 3);
  });
});

describe('layoutAdherence', () => {
  it('scores planned key zones against detected zones of the same role, 0 when missing', () => {
    const planned = [
      { role: 'headline' as const, bbox: [0.1, 0.05, 0.9, 0.2] },
      { role: 'leader_primary' as const, bbox: [0.3, 0.25, 0.9, 0.85] },
      { role: 'slogan' as const, bbox: [0, 0, 1, 0.1] },
    ];
    const detected = [
      { role: 'headline' as const, bbox: [0.1, 0.05, 0.9, 0.2] },
    ];
    expect(layoutAdherence(planned, detected)).toEqual([
      { role: 'headline', iou: 1 },
      { role: 'leader_primary', iou: 0 },
    ]);
  });
});

describe('findMissingTexts', () => {
  it('matches exactly across line breaks and Unicode normalisation', () => {
    const required = ['विशाल जनसभा', 'रामलीला मैदान, 12 मई'];
    expect(
      findMissingTexts(required, ['विशाल', 'जनसभा', 'रामलीला मैदान, 12 मई']),
    ).toEqual([]);
  });

  it('reports strings with a wrong glyph or digit', () => {
    expect(
      findMissingTexts(
        ['12 मई', 'Ramlila Maidan'],
        ['13 मई', 'Ramlila Maidan'],
      ),
    ).toEqual(['12 मई']);
  });
});
