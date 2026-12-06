/**
 * Party and state of a poster: one spelling for each, whatever script or form it was written in, so "भाजप",
 * "Bharatiya Janata Party" and "bjp" are the same party. A name not in these lists is kept as it was typed.
 */

/** Canonical short name, then every other way it is written (English, Hindi, Marathi, and other scripts). */
export const PARTIES: [string, ...string[]][] = [
  [
    'BJP',
    'bharatiya janata party',
    'bhartiya janta party',
    'bjp yuva morcha',
    'भाजप',
    'भाजपा',
    'भारतीय जनता पक्ष',
    'भारतीय जनता पार्टी',
  ],
  [
    'INC',
    'congress',
    'indian national congress',
    'काँग्रेस',
    'कांग्रेस',
    'भारतीय राष्ट्रीय काँग्रेस',
    'भारतीय राष्ट्रीय कांग्रेस',
  ],
  [
    'NCP',
    'nationalist congress party',
    'राष्ट्रवादी',
    'राष्ट्रवादी काँग्रेस',
    'राष्ट्रवादी काँग्रेस पक्ष',
  ],
  ['NCP (SP)', 'ncp sharadchandra pawar', 'राष्ट्रवादी काँग्रेस शरदचंद्र पवार'],
  ['Shiv Sena', 'shivsena', 'शिवसेना'],
  ['Shiv Sena (UBT)', 'shiv sena ubt', 'शिवसेना उद्धव बाळासाहेब ठाकरे'],
  ['MNS', 'maharashtra navnirman sena', 'मनसे', 'महाराष्ट्र नवनिर्माण सेना'],
  ['AAP', 'aam aadmi party', 'आम आदमी पार्टी', 'आप'],
  ['SP', 'samajwadi party', 'समाजवादी पार्टी'],
  ['BSP', 'bahujan samaj party', 'बहुजन समाज पार्टी'],
  ['TMC', 'aitc', 'trinamool', 'all india trinamool congress', 'তৃণমূল'],
  ['DMK', 'dravida munnetra kazhagam', 'திமுக'],
  ['AIADMK', 'அதிமுக'],
  ['JD(U)', 'jdu', 'janata dal united', 'जदयू'],
  ['RJD', 'rashtriya janata dal', 'राजद'],
  ['BRS', 'bharat rashtra samithi', 'trs'],
  ['TDP', 'telugu desam party', 'తెలుగుదేశం'],
  ['YSRCP', 'ysr congress', 'ysrcp'],
  ['BJD', 'biju janata dal'],
  ['CPI(M)', 'cpim', 'cpm', 'communist party of india marxist'],
  ['JMM', 'jharkhand mukti morcha'],
  ['Akali Dal', 'shiromani akali dal'],
];

/** States and union territories, each with its other spellings. */
export const STATES: [string, ...string[]][] = [
  ['Andhra Pradesh', 'आंध्र प्रदेश'],
  ['Arunachal Pradesh'],
  ['Assam', 'असम', 'আসাম'],
  ['Bihar', 'बिहार'],
  ['Chhattisgarh', 'छत्तीसगढ़'],
  ['Goa', 'गोवा'],
  ['Gujarat', 'गुजरात', 'ગુજરાત'],
  ['Haryana', 'हरियाणा'],
  ['Himachal Pradesh', 'हिमाचल प्रदेश'],
  ['Jharkhand', 'झारखंड'],
  ['Karnataka', 'कर्नाटक', 'ಕರ್ನಾಟಕ'],
  ['Kerala', 'केरल', 'കേരളം'],
  ['Madhya Pradesh', 'मध्य प्रदेश', 'mp'],
  ['Maharashtra', 'महाराष्ट्र'],
  ['Manipur'],
  ['Meghalaya'],
  ['Mizoram'],
  ['Nagaland'],
  ['Odisha', 'orissa', 'ओडिशा', 'ଓଡ଼ିଶା'],
  ['Punjab', 'पंजाब', 'ਪੰਜਾਬ'],
  ['Rajasthan', 'राजस्थान'],
  ['Sikkim'],
  ['Tamil Nadu', 'तमिलनाडु', 'தமிழ்நாடு'],
  ['Telangana', 'तेलंगाना', 'తెలంగాణ'],
  ['Tripura'],
  ['Uttar Pradesh', 'उत्तर प्रदेश', 'up'],
  ['Uttarakhand', 'उत्तराखंड'],
  ['West Bengal', 'पश्चिम बंगाल', 'পশ্চিমবঙ্গ', 'bengal'],
  ['Delhi', 'दिल्ली', 'new delhi', 'nct of delhi'],
  ['Jammu and Kashmir', 'jammu & kashmir', 'j&k', 'जम्मू कश्मीर'],
  ['Ladakh'],
  ['Puducherry', 'pondicherry'],
  ['Chandigarh'],
  ['Andaman and Nicobar Islands'],
  ['Dadra and Nagar Haveli and Daman and Diu'],
  ['Lakshadweep'],
];

/** Lowercase, punctuation to spaces, single spaces: how names are compared. */
const fold = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}&]+/gu, ' ')
    .trim();

function canonical(
  list: [string, ...string[]][],
  value: string | null | undefined,
) {
  if (!value?.trim()) return null;
  const folded = fold(value);
  for (const [name, ...aliases] of list)
    if ([name, ...aliases].some((alias) => fold(alias) === folded)) return name;
  return value.trim();
}

/** The party's one spelling ("भाजप" → "BJP"); an unknown party as typed; null when empty. */
export const canonicalParty = (value: string | null | undefined) =>
  canonical(PARTIES, value);
/** The state's one spelling ("महाराष्ट्र" → "Maharashtra"); an unknown one as typed; null when empty. */
export const canonicalState = (value: string | null | undefined) =>
  canonical(STATES, value);

/**
 * The party or state named in free text (a user's prompt), whole words only, longest names first so "nationalist
 * congress party" is NCP, not Congress. Forms under three letters ("up", "mp", "आप") are left out: they are ordinary
 * words too often.
 */
function findIn(list: [string, ...string[]][], text: string): string | null {
  const padded = ` ${fold(text)} `;
  const forms = list
    .flatMap(([name, ...aliases]) =>
      [name, ...aliases].map((alias) => ({ name, alias: fold(alias) })),
    )
    .filter(({ alias }) => [...alias].length >= 3)
    .sort((a, b) => b.alias.length - a.alias.length);
  return forms.find(({ alias }) => padded.includes(` ${alias} `))?.name ?? null;
}

export const partyIn = (text: string) => findIn(PARTIES, text);
export const stateIn = (text: string) => findIn(STATES, text);

/** Whether two parties are the same; null when either is unknown. */
export function sameParty(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean | null {
  const [x, y] = [canonicalParty(a), canonicalParty(b)];
  return x && y ? fold(x) === fold(y) : null;
}

/** Whether two states are the same; null when either is unknown. */
export function sameState(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean | null {
  const [x, y] = [canonicalState(a), canonicalState(b)];
  return x && y ? fold(x) === fold(y) : null;
}
