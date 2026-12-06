import { describe, expect, it } from 'vitest';
import {
  canonicalParty,
  canonicalState,
  partyIn,
  sameParty,
  sameState,
  stateIn,
} from './affiliation.js';

describe('canonical names', () => {
  it.each([
    ['भाजप', 'BJP'],
    ['Bharatiya Janata Party', 'BJP'],
    ['bjp', 'BJP'],
    ['काँग्रेस', 'INC'],
    ['शिवसेना', 'Shiv Sena'],
    ['Some Local Front', 'Some Local Front'],
  ])('party %s → %s', (input, name) =>
    expect(canonicalParty(input)).toBe(name),
  );
  it('state names in any script', () => {
    expect(canonicalState('महाराष्ट्र')).toBe('Maharashtra');
    expect(canonicalState('orissa')).toBe('Odisha');
    expect(canonicalState('  ')).toBeNull();
    expect(canonicalParty(null)).toBeNull();
  });
});

describe('found in a prompt', () => {
  it('reads the party and state a prompt names', () => {
    expect(
      partyIn('Birthday poster for Kunal, BJP Yuva Morcha karyakarta, Pune'),
    ).toBe('BJP');
    expect(partyIn('नवीन वर्ष शुभेच्छा, भाजप पुणे')).toBe('BJP');
    expect(stateIn('Zilla Parishad poster in Maharashtra')).toBe('Maharashtra');
  });
  it('prefers the longest name: Nationalist Congress Party is NCP', () => {
    expect(partyIn('poster for the Nationalist Congress Party')).toBe('NCP');
  });
  it('ignores short ordinary words', () => {
    expect(partyIn('आप सभी को शुभकामनाएं')).toBeNull();
    expect(stateIn('level up your sad day')).toBeNull();
    expect(partyIn('Diwali greetings')).toBeNull();
  });
});

describe('comparing', () => {
  it('is null when either side is unknown', () => {
    expect(sameParty('BJP', 'भाजपा')).toBe(true);
    expect(sameParty('BJP', 'INC')).toBe(false);
    expect(sameParty('BJP', null)).toBeNull();
    expect(sameState('Maharashtra', 'महाराष्ट्र')).toBe(true);
  });
});
