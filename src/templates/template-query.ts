import { CATEGORIES, canonicalCategory } from '../catalog/category.js';
import {
  canonicalParty,
  canonicalState,
  partyIn,
  stateIn,
} from '../playground/affiliation.js';

export type Source = 'given' | 'prompt' | 'none';

/** What a request is looking for, read from what the caller gave and, where they gave nothing, from the prompt. */
export interface TemplateQuery {
  prompt: string;
  party: string | null;
  state: string | null;
  category: string | null;
  language: string | null;
  from: { party: Source; state: Source; category: Source; language: Source };
  /** The prompt's words used for keyword matching (lowercase, without filler words). */
  terms: string[];
}

export interface GivenQuery {
  party?: string | null;
  state?: string | null;
  category?: string | null;
  language?: string | null;
}

/**
 * Words that name a category without saying it: festivals and religious days are Festive; tributes are Death
 * Anniversary. Matched as whole words, in English and Marathi/Hindi.
 */
const CATEGORY_HINTS: [string, string[]][] = [
  [
    'Festive',
    [
      'diwali',
      'deepavali',
      'dipawali',
      'holi',
      'ganesh',
      'ganpati',
      'ganeshotsav',
      'chaturthi',
      'navratri',
      'navaratri',
      'dussehra',
      'dasara',
      'durga',
      'eid',
      'ramzan',
      'ramadan',
      'christmas',
      'sankranti',
      'makar',
      'padwa',
      'gudi',
      'rakhi',
      'raksha',
      'bandhan',
      'janmashtami',
      'shivratri',
      'onam',
      'pongal',
      'baisakhi',
      'lohri',
      'ugadi',
      'bhaubeej',
      'bhai',
      'dooj',
      'akshaya',
      'tritiya',
      'ashadhi',
      'ekadashi',
      'festival',
      'greetings',
      'दिवाळी',
      'दिवाली',
      'होळी',
      'होली',
      'गणेश',
      'गणपती',
      'नवरात्री',
      'नवरात्रि',
      'दसरा',
      'दशहरा',
      'संक्रांत',
      'संक्रांति',
      'पाडवा',
      'रक्षाबंधन',
      'ईद',
      'शुभेच्छा',
    ],
  ],
  [
    'Birthday',
    [
      'birthday',
      'bday',
      'janmadin',
      'vadhdivas',
      'वाढदिवस',
      'जन्मदिन',
      'जन्मदिवस',
      'अभिष्टचिंतन',
    ],
  ],
  [
    'Death Anniversary',
    [
      'punyatithi',
      'shraddhanjali',
      'tribute',
      'remembrance',
      'smriti',
      'smruti',
      'पुण्यतिथी',
      'पुण्यतिथि',
      'श्रद्धांजली',
      'श्रद्धांजलि',
      'स्मृतिदिन',
    ],
  ],
];

const LANGUAGES: [string, string[]][] = [
  ['marathi', ['marathi', 'मराठी']],
  ['hindi', ['hindi', 'हिंदी', 'हिन्दी']],
  ['english', ['english', 'इंग्रजी', 'अंग्रेजी']],
  ['gujarati', ['gujarati', 'ગુજરાતી']],
  ['kannada', ['kannada', 'ಕನ್ನಡ']],
  ['telugu', ['telugu', 'తెలుగు']],
  ['tamil', ['tamil', 'தமிழ்']],
  ['bengali', ['bengali', 'bangla', 'বাংলা']],
  ['punjabi', ['punjabi', 'ਪੰਜਾਬੀ']],
  ['urdu', ['urdu', 'اردو']],
];

/** Words too common in requests to tell posters apart. */
const FILLER = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'for',
  'of',
  'to',
  'in',
  'on',
  'with',
  'my',
  'me',
  'our',
  'your',
  'make',
  'create',
  'design',
  'poster',
  'posters',
  'banner',
  'image',
  'please',
  'want',
  'need',
  'like',
  'some',
  'new',
  'from',
  'this',
  'that',
  'his',
  'her',
  'their',
  'ji',
  'shri',
  'shree',
  'sir',
  'happy',
  'wish',
  'wishes',
  'के',
  'की',
  'का',
  'और',
  'आणि',
  'च्या',
  'ची',
  'चा',
  'साठी',
  'लिए',
]);

/** Lowercase words of any script (letters with their combining marks), without filler words or one-letter bits. */
export function termsOf(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return [
    ...new Set(words.filter((word) => word.length >= 3 && !FILLER.has(word))),
  ];
}

function findCategory(terms: string[], known: string[]): string | null {
  const text = ` ${terms.join(' ')} `;
  // A category already used in the catalog, named in the prompt ("jayanti", "election campaign").
  for (const name of [...known].sort((a, b) => b.length - a.length))
    if (text.includes(` ${name.toLowerCase()} `))
      return canonicalCategory(name);
  for (const [name, ...aliases] of CATEGORIES)
    if (
      [name, ...aliases].some((alias) =>
        text.includes(` ${alias.toLowerCase()} `),
      )
    )
      return name;
  for (const [name, hints] of CATEGORY_HINTS)
    if (hints.some((hint) => terms.includes(hint))) return name;
  return null;
}

function findLanguage(terms: string[]): string | null {
  for (const [name, aliases] of LANGUAGES)
    if (aliases.some((alias) => terms.includes(alias))) return name;
  return null;
}

/**
 * The request as a query: party, state, category and language as given, else as named in the prompt, else none.
 * Nothing is guessed from the script alone (Devanagari is Marathi or Hindi).
 */
export function interpretQuery(
  prompt: string,
  given: GivenQuery = {},
  knownCategories: string[] = [],
): TemplateQuery {
  const terms = termsOf(prompt);
  const pick = <T>(
    value: T | null,
    found: () => T | null,
  ): [T | null, Source] => {
    if (value) return [value, 'given'];
    const fromPrompt = found();
    return fromPrompt ? [fromPrompt, 'prompt'] : [null, 'none'];
  };
  const [party, partyFrom] = pick(canonicalParty(given.party), () =>
    partyIn(prompt),
  );
  const [state, stateFrom] = pick(canonicalState(given.state), () =>
    stateIn(prompt),
  );
  const [category, categoryFrom] = pick(canonicalCategory(given.category), () =>
    findCategory(terms, knownCategories),
  );
  const [language, languageFrom] = pick(
    given.language?.trim().toLowerCase() || null,
    () => findLanguage(terms),
  );
  return {
    prompt,
    party,
    state,
    category,
    language,
    from: {
      party: partyFrom,
      state: stateFrom,
      category: categoryFrom,
      language: languageFrom,
    },
    terms,
  };
}

/** The text embedded for the query: the prompt, with what was given spelled out so it counts even if not in it. */
export function queryText(query: TemplateQuery): string {
  const given = [
    query.category && `category: ${query.category}`,
    query.party && `party: ${query.party}`,
    query.state && `state: ${query.state}`,
    query.language && `language: ${query.language}`,
  ].filter(Boolean);
  return [query.prompt, ...given].join('\n');
}
