import { describe, expect, it } from 'vitest';
import {
  adaptsTemplate,
  PURPOSE_PROFILES,
  PURPOSES,
  resolvePurpose,
} from './purposes.js';

describe('resolvePurpose', () => {
  it('keeps a purpose that was sent', () => {
    expect(resolvePurpose('news', 'Birthday')).toBe('news');
  });
  it('reads auto from the category', () => {
    expect(resolvePurpose('auto', 'Birthday')).toBe('birthday');
    expect(resolvePurpose('auto', 'Death Anniversary')).toBe(
      'death_anniversary',
    );
    expect(resolvePurpose('auto', 'News')).toBe('news');
    expect(resolvePurpose('auto', 'Festive')).toBe('festive');
  });
  it('makes auto custom when no known category is named', () => {
    expect(resolvePurpose('auto', null)).toBe('custom');
    expect(resolvePurpose('auto', 'Event Invite')).toBe('custom');
  });
  it('has a profile for every purpose but auto', () => {
    for (const purpose of PURPOSES.filter((p) => p !== 'auto'))
      expect(PURPOSE_PROFILES[purpose].brief).toBeTruthy();
  });
});

describe('adaptsTemplate', () => {
  it('rebuilds a template of the wanted category as it is', () => {
    expect(adaptsTemplate('Birthday', 'birthday')).toBe(false);
  });
  it('adapts a Generic, another or an uncategorised template', () => {
    expect(adaptsTemplate('Birthday', 'Generic')).toBe(true);
    expect(adaptsTemplate('Birthday', 'Festive')).toBe(true);
    expect(adaptsTemplate('Birthday', null)).toBe(true);
  });
  it('adapts any template when no category is wanted', () => {
    expect(adaptsTemplate(null, 'Festive')).toBe(true);
  });
});
