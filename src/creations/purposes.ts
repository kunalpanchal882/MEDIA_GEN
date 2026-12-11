/**
 * What a poster is for. Each module of the content studio sends its own purpose; "auto" (the auto-generate pipeline)
 * reads it from the request. The purpose decides which templates are searched and how the image prompt is written.
 */
export const PURPOSES = [
  'auto',
  'news',
  'festive',
  'birthday',
  'death_anniversary',
  'custom',
] as const;
export type Purpose = (typeof PURPOSES)[number];
export type ResolvedPurpose = Exclude<Purpose, 'auto'>;

/**
 * The four main poster types (the API's `type`). Each has its own brief, and its own fallback prompts for when no
 * catalog template fits the request.
 */
export const POSTER_TYPES = [
  'festive',
  'birthday',
  'death_anniversary',
  'news',
] as const;
export type PosterType = (typeof POSTER_TYPES)[number];

export const isPosterType = (value: string): value is PosterType =>
  (POSTER_TYPES as readonly string[]).includes(value);

export interface PurposeProfile {
  /** The catalog category searched first; null searches by the request alone. */
  category: string | null;
  /** The occasion section of the image-prompt brief: tone, text and what fills the poster without a person photo. */
  brief: string;
}

export const PURPOSE_PROFILES: Record<ResolvedPurpose, PurposeProfile> = {
  news: {
    category: 'News',
    brief: `NEWS POST: a news or update graphic, serious and clean.
- The headline is the main text: large, bold, high contrast, at most about 12 words, with a short line under it when the
  request gives one. Use the request's facts only: never invent numbers, dates, quotes, names or places.
- No festive decoration (diyas, rangoli, fireworks, flowers) unless the news is about a festival. A small label strip
  ("News", "Update", "बातमी", "समाचार" in the poster's language) is fine.
- Without a person photo: a calm topical graphic or illustration fitting the news (a building, a road, a symbol, an
  icon, an abstract pattern), never a made-up photo of real people or a real event.`,
  },
  festive: {
    category: 'Festive',
    brief: `FESTIVAL GREETING: a warm greeting for the festival the request names.
- The greeting names the festival correctly, in the poster's language and script.
- Motifs true to that festival only (for example diyas and rangoli for Diwali, Ganesha and modak for Ganesh
  Chaturthi, colours for Holi, a crescent for Eid): never mix in another festival's motifs. Deities stay respectful and
  as they are.
- Without a person photo: the festival artwork and greeting fill the poster; a sender line (name, party) sits small at
  the bottom when the request gives one.`,
  },
  birthday: {
    category: 'Birthday',
    brief: `BIRTHDAY WISH: a celebratory wish for the person whose birthday it is.
- The person's name is the hero text, with a birthday greeting in the poster's language (for example "Happy Birthday",
  "वाढदिवसाच्या हार्दिक शुभेच्छा", "जन्मदिन की हार्दिक शुभकामनाएं"). Use the name exactly as the request writes it.
- Warm and festive within the template's style: flowers, light, sparkles, balloons or cake where the template allows.
- Without a person photo: the name and greeting are the focus, in a decorative frame or badge; never a made-up face.`,
  },
  death_anniversary: {
    category: 'Death Anniversary',
    brief: `DEATH ANNIVERSARY / TRIBUTE: respectful, calm and dignified.
- Nothing celebratory: no balloons, fireworks, confetti, party colours bursting, smiling cartoon elements or "happy".
- Sober palette (the template's own when it is a tribute; otherwise muted, white, saffron or grey), marigold garland,
  a lit diya, incense, flowers.
- The person appears composed and dignified; when the reference shows a garlanded framed photo, keep that treatment.
- Text: a tribute line in the poster's language (for example "भावपूर्ण श्रद्धांजली", "विनम्र अभिवादन",
  "Shraddhanjali"), the name exactly as the request writes it, and dates only when the request gives them.
- Without a person photo: a lit diya, flowers and the name in a dignified frame; never a made-up face.`,
  },
  custom: {
    category: null,
    brief: `GENERAL POSTER: the request decides the occasion, tone and text; follow it literally.
- Use only facts the request gives. Do not add political symbols or slogans beyond what the request or the logo and
  leader rules ask for.
- Without a person photo: artwork, symbols or typography fitting the request fill the poster; never a made-up face.`,
  },
};

const BY_CATEGORY: Record<string, ResolvedPurpose> = {
  News: 'news',
  Festive: 'festive',
  Birthday: 'birthday',
  'Death Anniversary': 'death_anniversary',
};

/** The purpose to use: the one sent, or for "auto" the one the request's category points at (custom otherwise). */
export function resolvePurpose(
  purpose: Purpose,
  category: string | null | undefined,
): ResolvedPurpose {
  if (purpose !== 'auto') return purpose;
  return (category && BY_CATEGORY[category]) || 'custom';
}

/**
 * Whether the template is rebuilt as it is or adapted: a template of the wanted category keeps its imagery; any other
 * (a Generic design, another occasion, one with no category, or any template when no category is wanted) keeps only
 * its layout and style, and its imagery is redone for the request.
 */
export function adaptsTemplate(
  wanted: string | null | undefined,
  templateCategory: string | null | undefined,
): boolean {
  return (
    !wanted ||
    !templateCategory ||
    wanted.toLowerCase() !== templateCategory.toLowerCase()
  );
}
