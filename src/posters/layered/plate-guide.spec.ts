import { layoutInWords, plateFloorFor } from './plate-guide.js';
import { DUOTONE_CLOSEUP_WITH_CUTOUT } from './templates.js';

describe('plateFloorFor', () => {
  it('lifts a plate darker than the reference until its median matches', () => {
    const floor = plateFloorFor(40, 80);
    // Level 40% (102) mapped through floor..255 must land on 80% (204).
    expect(102 + floor * (1 - 102 / 255)).toBeCloseTo(204, -1);
  });

  it('never darkens and keeps the template floor as a minimum', () => {
    expect(plateFloorFor(90, 60)).toBe(0);
    expect(plateFloorFor(90, 60, 50)).toBe(50);
    expect(plateFloorFor(79, 80, 50)).toBe(50);
  });
});

describe('layoutInWords', () => {
  it('names where people and text will go, as percentages, and asks for a full-bleed scene', () => {
    const words = layoutInWords(DUOTONE_CLOSEUP_WITH_CUTOUT);
    const person = DUOTONE_CLOSEUP_WITH_CUTOUT.elements.find(
      (element) => element.kind === 'person',
    )!;
    const [x1, y1] = person.box;
    expect(words).toContain(`${Math.round(x1 * 100)}%`);
    expect(words).toContain(`${Math.round(y1 * 100)}%`);
    expect(words).toMatch(/full-bleed/);
    expect(words).toMatch(/no frame/);
  });
});
