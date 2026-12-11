import { z } from 'zod';

/** A box as fractions of the canvas: [left, top, right, bottom], 0..1 from the top-left corner. */
const box = z
  .array(z.number())
  .describe(
    'approximate box [left, top, right, bottom] as fractions 0..1 of the canvas width and height',
  );

/**
 * What the reference-first flow keeps of a library poster: enough to find it from a user's prompt and to write the
 * image prompt that rebuilds it for someone else. The image itself carries the exact look; this says what each part
 * is, so it can be replaced, kept or removed. Every field is required (nullable where empty) for strict JSON output.
 */
export const referenceSchema = z.strictObject({
  poster_type: z
    .string()
    .describe(
      'one of: birthday, festival_greeting, jayanti_or_punyatithi, election_campaign, event_invite, achievement_congratulations, condolence, public_service_message, other',
    ),
  category: z
    .string()
    .nullable()
    .describe(
      'the category of the poster. Mostly one of: "Festive" (a festival or religious day greeting), "Birthday", "Death Anniversary" (punyatithi, smriti din, shraddhanjali or tribute to someone who has died), "News" (a news update, announcement or headline post), "Generic" (a design tied to no occasion: no festival, birthday, tribute or news content, so it fits any message). When the poster is clearly something else, name it in one or two words in Title Case (e.g. "Jayanti", "Election Campaign", "Congratulations", "Event Invite"). null when it is not clear: do not guess',
    ),
  occasion: z
    .string()
    .describe(
      'the specific occasion in English, e.g. "birthday", "Hanuman Jayanti", "Ganesh Chaturthi", "Independence Day"',
    ),
  languages: z
    .array(z.string())
    .describe('languages of the text, e.g. ["marathi", "english"]'),
  party: z
    .string()
    .nullable()
    .describe(
      'the political party the poster belongs to, as its common short name in English (BJP, INC, NCP, Shiv Sena, AAP, …), only when the poster shows it: its logo or symbol, its flag, its name or wing in the text (e.g. "BJP Yuva Morcha"). null when it does not, even if you could guess from the people',
    ),
  state: z
    .string()
    .nullable()
    .describe(
      'the Indian state or union territory the poster is for, in English (Maharashtra, Uttar Pradesh, Delhi, …), only when the poster shows it: a place, district, city, ward or local body named in it, or a state-only party. null when it does not; the language alone is not enough',
    ),
  mood: z.string().describe('e.g. festive, devotional, celebratory, solemn'),
  style: z.string().describe('one sentence on the visual style'),
  aspect_ratio: z.enum(['1:1', '4:5', '3:4', '9:16', '16:9']),
  keywords: z
    .array(z.string())
    .describe(
      '15-30 lowercase English search words: occasion, festival or deity, poster type, setting and landmarks, objects, colours, style, mood, language, party, how the person appears (walking, close-up)',
    ),
  summary: z
    .string()
    .describe(
      '2-3 sentences a person would write when looking for this poster',
    ),
  colours: z.array(
    z.strictObject({
      hex: z.string(),
      role: z.string().describe('e.g. background, title, accent, strip, name'),
    }),
  ),
  background: z
    .string()
    .describe(
      'the scene behind the people: base, landmarks, textures, light, decoration',
    ),
  layout: z
    .string()
    .describe(
      'one paragraph: what sits where and how big (as share of the canvas), from top to bottom',
    ),
  people: z
    .array(
      z.strictObject({
        role: z.enum([
          'main_subject',
          'deity',
          'supporting_leader',
          'sender',
          'other',
        ]),
        shot: z
          .string()
          .describe(
            'e.g. giant close-up face, head and shoulders, half body, full body walking, seated',
          ),
        position: z.string().describe('where on the canvas, in words'),
        size: z
          .string()
          .describe('how big, e.g. "head is 20% of canvas height"'),
        treatment: z
          .string()
          .describe(
            'e.g. full colour photo, black-and-white duotone, painted illustration, faded into background',
          ),
        attire: z.string(),
        box,
      }),
    )
    .describe(
      'every appearance of a person or deity, the same person counted once per appearance',
    ),
  text_blocks: z
    .array(
      z.strictObject({
        role: z.enum([
          'main_name',
          'title',
          'greeting',
          'slogan',
          'quote',
          'blessing',
          'designation',
          'bio_line',
          'badge',
          'strip',
          'label',
          'date_or_venue',
          'contact',
          'credit',
          'other',
        ]),
        content: z
          .string()
          .describe('the exact text, in its script, lines separated by \\n'),
        position: z.string(),
        style: z
          .string()
          .describe(
            'how it is set: font look (brush, serif, script, bold sans, calligraphy), weight, colour or gradient, size relative to the canvas, outline, shadow, 3D, glow, alignment, and how words inside it differ in size or colour',
          ),
        specific_to_original: z
          .boolean()
          .describe(
            'true when it names or describes the original person, place, date or sender and must be rewritten for someone else',
          ),
        box,
      }),
    )
    .describe('every separate block of text, in reading order'),
  leader_spots: z
    .array(
      z.strictObject({
        position: z.string(),
        shape: z
          .string()
          .describe('e.g. round photos with saffron ring, cutouts in a row'),
        count: z.number(),
        box,
      }),
    )
    .describe(
      'places that show supporting leaders as small photos or cutouts; empty when there are none',
    ),
  logos: z.array(
    z.strictObject({
      description: z.string(),
      owner: z.enum(['party', 'designer_or_company', 'other']),
      position: z.string(),
      box,
    }),
  ),
  remove: z
    .array(z.string())
    .describe(
      'everything belonging to the original poster that must not appear in a new one: names, phone numbers, social handles, designer credits, company logos and names, ages and dates',
    ),
});

/**
 * A stored analysis. References extracted before party, state and category were added have none of them: they read
 * as unknown until filled in by hand.
 */
export type ReferenceAnalysis = Omit<
  z.infer<typeof referenceSchema>,
  'party' | 'state' | 'category'
> & { party?: string | null; state?: string | null; category?: string | null };

export const REFERENCE_INSTRUCTIONS = `You are a senior Indian political and festival poster designer cataloguing a reference poster for a design library.
Describe it so that (1) someone can find it from a short request such as "Hanuman Jayanti poster in Marathi" and
(2) another designer can rebuild it for a different person, keeping its layout, figure sizes and text styles exactly.
Read every piece of text exactly, in its own script. Describe text styles precisely enough to reproduce them.
Count each appearance of a person separately. Boxes are approximate fractions of the canvas.
Party and state: fill them only from what the poster itself shows; leave them null rather than guess.
Category: Festive, Birthday or Death Anniversary for most posters; name another only when it is clearly something else; null when unsure.`;
