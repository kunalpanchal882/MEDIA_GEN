import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  fallbackRules,
  fillFallbackPrompt,
  type FallbackValues,
} from './fallback-prompts.js';
import { POSTER_TYPES } from './purposes.js';

const values = (over: Partial<FallbackValues> = {}): FallbackValues => ({
  occasion: 'Diwali',
  headline: 'शुभ दीपावली',
  name: '',
  subline: '',
  date: '',
  sender: 'Ramesh Patil',
  language: 'Marathi',
  person: '',
  ...over,
});

describe('fillFallbackPrompt', () => {
  it('fills placeholders and drops lines whose value is empty', () => {
    const out = fillFallbackPrompt(
      'Poster for {occasion}.\nTitle: "{headline}"\nSub: "{subline}"\nFrom: "{sender}"',
      values(),
    );
    expect(out).toBe(
      'Poster for Diwali.\nTitle: "शुभ दीपावली"\nFrom: "Ramesh Patil"',
    );
  });

  it('keeps "[if no person]" lines only without a person, and the {person} line only with one', () => {
    const template =
      'A frame.\nInside the frame: {person}\n[if no person] The frame holds a lotus.';
    expect(fillFallbackPrompt(template, values())).toBe(
      'A frame.\nThe frame holds a lotus.',
    );
    expect(
      fillFallbackPrompt(
        template,
        values({ person: 'the person from the photo' }),
      ),
    ).toBe('A frame.\nInside the frame: the person from the photo');
  });

  it('drops lines with unknown placeholders and keeps quotes from breaking the text', () => {
    expect(
      fillFallbackPrompt(
        'X {nope}\nT: "{headline}"',
        values({ headline: 'A "big" day' }),
      ),
    ).toBe('T: "A \'big\' day"');
  });
});

describe('fallbackRules', () => {
  it('numbers the images in the order they are sent', () => {
    const rules = fallbackRules(
      { person: true, logo: true, leaders: 2 },
      'Hindi',
    );
    expect(rules).toContain('IMAGE 1: photo of the person');
    expect(rules).toContain('IMAGE 2: the party logo');
    expect(rules).toContain('IMAGES 3, 4: supporting leaders');
    expect(rules).toContain('(Hindi)');
  });

  it('forbids people and logos when none are given', () => {
    const rules = fallbackRules({ person: false, logo: false, leaders: 0 }, '');
    expect(rules).toContain('Draw no people at all');
    expect(rules).toContain('No logo');
    expect(rules).not.toContain('IMAGE 1');
  });
});

describe('fallback prompt seed', () => {
  const sql = readFileSync(
    join(
      import.meta.dirname,
      '../../prisma/migrations/20261210010000_fallback_prompts/migration.sql',
    ),
    'utf8',
  );
  const rows = [
    ...sql.matchAll(
      /^\('(\w+)', '((?:[^']|'')+)', '(?:[^']|'')+', \$\$([\s\S]*?)\$\$, \d+\)/gm,
    ),
  ].map((m) => ({ type: m[1], name: m[2], prompt: m[3] }));
  const known = new Set(Object.keys(values()));

  it('has five designs for each of the four types', () => {
    expect(rows).toHaveLength(20);
    for (const type of POSTER_TYPES)
      expect(rows.filter((r) => r.type === type)).toHaveLength(5);
  });

  it('uses only known placeholders, and every design shows the headline and the person', () => {
    for (const row of rows) {
      const names = [...row.prompt.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      expect(
        names.filter((n) => !known.has(n)),
        row.name,
      ).toEqual([]);
      expect(names, row.name).toContain('headline');
      expect(names, row.name).toContain('person');
    }
  });

  it('fills to a prompt with no placeholders left', () => {
    for (const row of rows)
      expect(fillFallbackPrompt(row.prompt, values())).not.toMatch(/[{}]/);
  });
});
