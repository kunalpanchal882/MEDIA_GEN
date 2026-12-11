/**
 * Poster categories: most posters are one of the first three. Others are kept as named (by extraction or by hand),
 * in Title Case, so the same category is spelled one way.
 */
export const CATEGORIES: [string, ...string[]][] = [
  [
    'Festive',
    'festival',
    'festivals',
    'festival greeting',
    'festival_greeting',
    'festive greeting',
    'religious',
    'utsav',
    'सण',
    'त्योहार',
    'उत्सव',
  ],
  [
    'Birthday',
    'birthday wishes',
    'birthday greeting',
    'happy birthday',
    'janmadin',
    'vadhdivas',
    'वाढदिवस',
    'जन्मदिन',
    'जन्मदिवस',
  ],
  [
    'Death Anniversary',
    'death anniversary',
    'punyatithi',
    'punya tithi',
    'smriti din',
    'smruti din',
    'shraddhanjali',
    'tribute',
    'remembrance',
    'पुण्यतिथी',
    'पुण्यतिथि',
    'स्मृतिदिन',
    'श्रद्धांजली',
    'श्रद्धांजलि',
  ],
  [
    'News',
    'news update',
    'news post',
    'breaking news',
    'announcement',
    'बातमी',
    'समाचार',
  ],
  /** A design with nothing tied to one occasion: adapted to any request (its layout and style kept). */
  ['Generic', 'general', 'all purpose', 'any occasion', 'universal', 'blank'],
];

const fold = (value: string) =>
  value.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
const titleCase = (value: string) =>
  value
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /(^|\s)(\p{Ll})/gu,
      (_, space: string, letter: string) => space + letter.toUpperCase(),
    );

/** The category's one spelling ("festival" → "Festive", "पुण्यतिथी" → "Death Anniversary"); another as Title Case; null when empty. */
export function canonicalCategory(
  value: string | null | undefined,
): string | null {
  if (!value?.trim()) return null;
  const folded = fold(value);
  for (const [name, ...aliases] of CATEGORIES)
    if (
      fold(name) === folded ||
      aliases.some((alias) => fold(alias) === folded)
    )
      return name;
  return titleCase(value).slice(0, 60);
}
