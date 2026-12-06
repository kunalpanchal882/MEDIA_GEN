import { describe, expect, it } from 'vitest';
import { interpretQuery, queryText, termsOf } from './template-query.js';

describe('termsOf', () => {
  it('keeps meaningful words in any script, once each', () => {
    expect(termsOf('Make a Diwali poster for the Diwali rally')).toEqual([
      'diwali',
      'rally',
    ]);
    expect(termsOf('दिवाळी शुभेच्छा')).toEqual(['दिवाळी', 'शुभेच्छा']);
  });
});

describe('interpretQuery', () => {
  it('prefers what the caller gave over the prompt', () => {
    const q = interpretQuery('BJP Diwali wishes', {
      party: 'काँग्रेस',
      category: 'birthday',
    });
    expect(q.party).toBe('INC');
    expect(q.from.party).toBe('given');
    expect(q.category).toBe('Birthday');
    expect(q.from.category).toBe('given');
  });
  it('reads party, state, category and language from the prompt', () => {
    const q = interpretQuery(
      'भाजप Maharashtra Ganesh Chaturthi poster in marathi',
    );
    expect(q).toMatchObject({
      party: 'BJP',
      state: 'Maharashtra',
      category: 'Festive',
      language: 'marathi',
    });
    expect(q.from).toEqual({
      party: 'prompt',
      state: 'prompt',
      category: 'prompt',
      language: 'prompt',
    });
  });
  it('maps tribute words to Death Anniversary and birthday words to Birthday', () => {
    expect(interpretQuery('पुण्यतिथी श्रद्धांजली').category).toBe(
      'Death Anniversary',
    );
    expect(interpretQuery('वाढदिवस हार्दिक शुभेच्छा').category).toBe('Birthday');
  });
  it('uses a category already in the catalog when the prompt names it', () => {
    expect(
      interpretQuery('election campaign poster', {}, ['Election Campaign'])
        .category,
    ).toBe('Election Campaign');
  });
  it('leaves things unknown rather than guessing (no language from the script alone)', () => {
    const q = interpretQuery('नमस्कार');
    expect(q).toMatchObject({
      party: null,
      state: null,
      category: null,
      language: null,
    });
    expect(q.from.language).toBe('none');
  });
});

describe('queryText', () => {
  it('spells out the given fields after the prompt', () => {
    const q = interpretQuery('rally poster', { party: 'BJP', state: 'Goa' });
    expect(queryText(q)).toBe('rally poster\nparty: BJP\nstate: Goa');
  });
});
