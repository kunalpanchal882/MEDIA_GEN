import { canonicalCategory } from './category.js';

describe('canonicalCategory', () => {
  it('spells the usual three one way', () => {
    expect(canonicalCategory('festival')).toBe('Festive');
    expect(canonicalCategory('Festival Greeting')).toBe('Festive');
    expect(canonicalCategory('happy birthday')).toBe('Birthday');
    expect(canonicalCategory('वाढदिवस')).toBe('Birthday');
    expect(canonicalCategory('punyatithi')).toBe('Death Anniversary');
    expect(canonicalCategory('पुण्यतिथी')).toBe('Death Anniversary');
    expect(canonicalCategory('death-anniversary')).toBe('Death Anniversary');
  });

  it('keeps another category as named, in Title Case', () => {
    expect(canonicalCategory('election campaign')).toBe('Election Campaign');
    expect(canonicalCategory('Jayanti')).toBe('Jayanti');
  });

  it('is empty when nothing was given', () => {
    expect(canonicalCategory(null)).toBeNull();
    expect(canonicalCategory('  ')).toBeNull();
  });
});
