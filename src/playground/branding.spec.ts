import { describe, expect, it } from 'vitest';
import {
  coversPerson,
  decideLogo,
  gradeTowards,
  haloColour,
  paletteOf,
  planCorners,
  referencePartyLogo,
  ringColour,
  wantsOwnLogo,
} from './branding.js';

const partyLogo = {
  description: 'BJP lotus',
  owner: 'party' as const,
  position: 'top left',
  box: [0.05, 0.03, 0.17, 0.13],
};
const pin = {
  description: 'lotus pin',
  owner: 'party' as const,
  position: 'on the jacket',
  box: [0.46, 0.53, 0.49, 0.55],
};
const designer = {
  description: 'studio mark',
  owner: 'designer_or_company' as const,
  position: 'top left',
  box: [0.03, 0.01, 0.43, 0.1],
};

describe('referencePartyLogo', () => {
  it('takes the largest party logo and ignores pins', () => {
    expect(referencePartyLogo({ logos: [pin, partyLogo] })?.box).toEqual(
      partyLogo.box,
    );
    expect(referencePartyLogo({ logos: [pin, designer] })).toBeNull();
  });
});

describe('wantsOwnLogo', () => {
  it.each([
    'Birthday poster for Kunal. Use our logo.',
    'replace the logo with the one I uploaded',
    'put my party logo on it',
    'लोगो बदलो',
    'आमचा लोगो वापरा',
  ])('yes: %s', (prompt) => expect(wantsOwnLogo(prompt)).toBe(true));
  it.each([
    'Birthday poster for Kunal Panchal from Pune',
    "don't change the logo",
    'Diwali wishes in Marathi',
  ])('no: %s', (prompt) => expect(wantsOwnLogo(prompt)).toBe(false));
});

describe('decideLogo', () => {
  it("keeps the reference's party logo even when one is uploaded", () => {
    expect(
      decideLogo({ logos: [partyLogo] }, true, 'Birthday poster').mode,
    ).toBe('keep');
  });
  it('replaces it in the same spot when the prompt asks', () => {
    const decision = decideLogo(
      { logos: [partyLogo] },
      true,
      'Birthday poster, use our logo',
    );
    expect(decision.mode).toBe('replace');
    expect(decision.referenceBox).toEqual(partyLogo.box);
  });
  it('adds the uploaded logo when the reference has none of the party', () => {
    expect(decideLogo({ logos: [designer] }, true, 'poster').mode).toBe('add');
    expect(decideLogo({ logos: [] }, false, 'poster').mode).toBe('none');
    expect(decideLogo({ logos: [partyLogo] }, false, 'use our logo').mode).toBe(
      'keep',
    );
  });
});

describe('decideLogo for another party', () => {
  it("replaces another party's logo with the uploaded one, without being asked", () => {
    const decision = decideLogo({ logos: [partyLogo] }, true, 'poster', true);
    expect(decision.mode).toBe('replace');
    expect(decision.referenceBox).toEqual(partyLogo.box);
  });
  it('removes it when no logo was uploaded', () => {
    expect(decideLogo({ logos: [partyLogo] }, false, 'poster', true).mode).toBe(
      'remove',
    );
  });
});

describe('planCorners', () => {
  const canvas = { width: 1024, height: 1280 };
  const empty = { text_blocks: [], people: [], leader_spots: [] };

  it('puts the logo top-left and leaders top-right by default, small', () => {
    const plan = planCorners(empty, canvas, {
      logo: true,
      leaders: ['round', 'round'],
      spotCells: [],
    });
    expect(plan.logo!.box[0]).toBeLessThan(0.1);
    expect(plan.leaderSide).toBe('right');
    expect(plan.leaders).toHaveLength(2);
    for (const cell of plan.leaders) {
      expect(cell[1]).toBeLessThan(0.05);
      expect((cell[2] - cell[0]) * 1024).toBeCloseTo(0.12 * 1024, 0);
    }
    expect(plan.leaders[1][2]).toBeGreaterThan(0.95);
  });

  it('puts the logo top-right when text takes the top-left', () => {
    const plan = planCorners(
      { ...empty, text_blocks: [{ box: [0, 0, 0.45, 0.2] }] as never },
      canvas,
      { logo: true, leaders: [], spotCells: [] },
    );
    expect(plan.logo!.box[2]).toBeGreaterThan(0.9);
  });

  it('puts logo and leaders in one row on the left when the right holds the person', () => {
    const plan = planCorners(
      { ...empty, people: [{ box: [0.55, 0, 1, 1] }] as never },
      canvas,
      { logo: true, leaders: ['cutout', 'cutout'], spotCells: [] },
    );
    expect(plan.leaderSide).toBe('left');
    expect(plan.logo!.box[0]).toBeLessThan(0.05);
    expect(plan.leaders[0][0]).toBeGreaterThan(plan.logo!.box[2]);
    expect(plan.leaders[1][2]).toBeLessThan(0.55);
  });

  it('never puts leaders over a person, and sits them tight in the corner', () => {
    // The person fills the whole top band except a narrow strip down the left edge.
    const analysis = { ...empty, people: [{ box: [0.2, 0, 1, 1] }] as never };
    const plan = planCorners(analysis, canvas, {
      logo: false,
      leaders: ['round', 'round', 'round'],
      spotCells: [],
    });
    expect(plan.leaders).toHaveLength(3);
    for (const cell of plan.leaders) {
      expect(coversPerson(cell, analysis)).toBe(false);
      expect(cell[1]).toBeLessThan(0.5);
    }
    // A column down the left edge, starting right at the top.
    expect(plan.leaders[0][0]).toBeCloseTo(0.015, 2);
    expect(plan.leaders[0][1]).toBeLessThan(0.02);
    expect(plan.leaders[1][1]).toBeGreaterThan(plan.leaders[0][3]);
  });

  it("uses the reference's leader spots when it has them", () => {
    const spot: [number, number, number, number] = [0.7, 0.02, 0.95, 0.15];
    const plan = planCorners(empty, canvas, {
      logo: false,
      leaders: ['round'],
      spotCells: [spot],
    });
    expect(plan.leaders).toEqual([spot]);
    expect(plan.logo).toBeNull();
  });
});

describe('theme colours', () => {
  const palette = paletteOf([
    { hex: '#252422' },
    { hex: '#F1EFE8' },
    { hex: '#D5100A' },
    { hex: 'gold' },
  ]);

  it('reads hex colours and skips the rest', () => {
    expect(palette).toEqual([
      [0x25, 0x24, 0x22],
      [0xf1, 0xef, 0xe8],
      [0xd5, 0x10, 0x0a],
    ]);
  });

  it("rings in the poster's accent, else white on dark", () => {
    expect(ringColour(palette, 0.9)).toEqual([0xd5, 0x10, 0x0a]);
    expect(ringColour([[20, 20, 20]], 0.1)).toEqual([255, 255, 255]);
  });

  it('shadows in the darkest colour, glows in the lightest', () => {
    const shadow = haloColour(palette, true);
    const glow = haloColour(palette, false);
    expect(Math.max(...shadow)).toBeLessThan(40);
    expect(Math.min(...glow)).toBeGreaterThan(230);
  });

  it('grades a photo only part of the way to the ground', () => {
    const [r, g, b] = gradeTowards([128, 128, 128], [200, 100, 50]);
    expect(r).toBeGreaterThan(1);
    expect(b).toBeLessThan(1);
    for (const v of [r, g, b]) {
      expect(v).toBeGreaterThanOrEqual(0.88 * 0.9);
      expect(v).toBeLessThanOrEqual(1.12 * 1.1);
    }
  });
});

describe('decideLogo with a logo preference', () => {
  it('"own" replaces the party logo without the prompt asking', () => {
    expect(
      decideLogo({ logos: [partyLogo] }, true, 'Birthday poster', false, 'own')
        .mode,
    ).toBe('replace');
  });
  it('"template" keeps the template\'s logo and ignores the upload', () => {
    expect(
      decideLogo(
        { logos: [partyLogo] },
        true,
        'use our logo',
        false,
        'template',
      ).mode,
    ).toBe('keep');
    expect(
      decideLogo({ logos: [] }, true, 'poster', false, 'template').mode,
    ).toBe('none');
  });
  it('"template" still removes another party\'s logo', () => {
    expect(
      decideLogo({ logos: [partyLogo] }, true, 'poster', true, 'template').mode,
    ).toBe('remove');
  });
});
