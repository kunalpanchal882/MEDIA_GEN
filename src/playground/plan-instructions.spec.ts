import { describe, expect, it } from 'vitest';
import { planInstructions } from './plan-instructions.js';

describe('planInstructions', () => {
  it('replaces the person with the photo when one is given', () => {
    const text = planInstructions({ v2: true, person: true, adapt: false });
    expect(text).toContain('IMAGE 2 is a PHOTO of the person');
    expect(text).toContain('with the person in IMAGE 2');
    expect(text).toContain('measured placement');
    expect(text).not.toContain('NO main person');
  });
  it('removes the main person and draws no face without a photo', () => {
    const text = planInstructions({ v2: true, person: false, adapt: false });
    expect(text).toContain('NO person photo is given');
    expect(text).toContain('Has NO main person');
    expect(text).toContain('Never draw a new person');
    expect(text).not.toContain('IMAGE 2 (the person');
    expect(text).not.toContain('measured placement');
  });
  it('keeps the layout as it is or adapts it to the occasion', () => {
    const rebuild = planInstructions({ v2: false, person: true, adapt: false });
    const adapt = planInstructions({ v2: false, person: true, adapt: true });
    expect(rebuild).toContain("Keeps the reference's whole layout");
    expect(adapt).toContain('ADAPTS the reference');
    expect(adapt).not.toContain("Keeps the reference's whole layout");
  });
  it('adds the occasion section when given', () => {
    const text = planInstructions({
      v2: false,
      person: false,
      adapt: true,
      occasion: 'NEWS POST: headline first.',
    });
    expect(text).toContain('OCCASION');
    expect(text).toContain('NEWS POST: headline first.');
    expect(text).not.toContain('VERSION 2');
  });
});
