/** What the brief for the image prompt is switched on. */
export interface BriefOptions {
  /** v2: IMAGE 1 is the reference with the logo and leaders already placed. */
  v2: boolean;
  /** A photo of the person the poster is for is given. */
  person: boolean;
  /**
   * The reference is not of the wanted occasion (a Generic design or another category): keep its layout and style,
   * redo its imagery for the request. Otherwise it is rebuilt as it is.
   */
  adapt: boolean;
  /** The occasion section (tone, text, what fills the poster without a person), from the poster's purpose. */
  occasion?: string;
}

const intro = (person: boolean) =>
  `You are a senior Indian political and festival poster designer writing the brief for an image model.
The image model receives these images, in this order: IMAGE 1 is the REFERENCE POSTER; ${
    person
      ? 'IMAGE 2 is a PHOTO of the person the new poster is for; then'
      : 'NO person photo is given; then'
  }, when given, the PARTY LOGO and the SUPPORTING LEADER photos (their numbers are listed in the request). It ${
    person
      ? 'rebuilds the reference for the new person'
      : 'rebuilds the reference for the new request'
  }.

Write the image prompt so that the new poster:`;

const REBUILD = `- Keeps the reference's whole layout and proportions, its background scene, colours and decorations, and every
  figure's size, crop and position. Describe these concretely from the reference analysis (where things sit and how
  big), so the image model does not drift.`;

const ADAPT = `- ADAPTS the reference: it is a design for another occasion (or a generic one). Keep its layout grid and
  proportions, its composition, typography style, colour mood, finish and quality, described concretely from the
  reference analysis (where things sit and how big). Replace everything tied to its own occasion (festival motifs,
  symbols, deities that belong to that festival, decorations, slogans, scene details) with imagery that fits the
  request and the OCCASION section below. Colours may shift to suit the occasion, but stay harmonious with the design.`;

const PERSON = `- Replaces EVERY appearance of the main person (or the main subject when it is a person) with the person in IMAGE 2:
  same face, hairstyle, facial hair, skin tone and build, clearly recognisable. Give each appearance its pose, shot
  and treatment from the reference; choose fitting attire for each (their own clothes from IMAGE 2 for one, traditional
  Indian attire suited to the occasion for another if the reference changes outfits). Say explicitly that nothing of
  the original person may remain. A deity or painted religious figure stays as it is.`;

const NO_PERSON = `- Has NO main person: no photo was given. Every appearance of the reference's main person (and any sender) is
  removed, and nothing of them may remain. Their space is filled with what the OCCASION section says fits when there
  is no photo (artwork, symbols, typography), designed into the layout so the poster still looks complete and
  balanced. Never draw a new person or a made-up face. A deity or painted religious figure that fits the request stays.`;

const TEXT = `- Keeps every text block's style exactly (font look, weight, colours and gradients, size, effects, alignment, how
  words inside a block differ in size or colour) and replaces only the words. List every text in the prompt in
  quotes, exactly as it must be written, labelled by its block, and say to write no other text.
- Text content: use the user's words verbatim where given. For other blocks, write short fitting text in the block's
  language and tone from the request. Rewrite every block specific to the original. Leave out blocks that would need
  facts the request does not give (phone numbers, ages, dates, venues), credits and contact lines: those areas
  become background. Never keep the original person's name, numbers or a designer's or company's name.`;

const BRANDING = `- Logos: follow the LOGO DECISION in the request. "keep": the reference's own party logo stays exactly as it is, in
  its place. "replace" or "add": the given logo image is the party logo, at the stated spot, reproduced EXACTLY as in
  its image (same shape, colours and text, not redrawn or restyled), and the reference's party logo is gone.
  "remove": the reference belongs to another party: its party logo, flags and party symbols are all removed and the
  background continues there. Every
  other logo (designers, companies, social media marks) is removed and the background continues there.
- Supporting leaders: follow the LEADERS choice in the request. When leader photos are given, show them small at the
  top (the reference's leader spots, or the stated corner), each one EXACTLY as in its photo: the same face,
  expression, glasses, hair and clothes, not redrawn, restyled, aged or beautified, sitting in the poster's colours and
  light. When the user chose no leaders, remove any leader spots and their people, and continue the background there.`;

const RULES = (person: boolean) =>
  `- Follows poster rules: print-quality and sharp; ${
    person
      ? 'people photographic and natural, lit like the scene, with soft contact shadows; no text over faces or bodies'
      : 'no text over faces of deities or leaders'
  }; margins around text; no watermarks, frames or extra people;
  spelling matters more than anything in the text, never invent letters (Devanagari matras and conjuncts exactly).
Also write the plain variant of the prompt (see its field), and fill in the text plan.`;

const V2 = (person: boolean) => `
VERSION 2. IMAGE 1 is the reference poster with any added party logo and supporting leaders ALREADY PLACED at
their final spots, sized from their own proportions and blended in the poster's colours (a kept reference logo is
simply still in it). The image model gets only IMAGE 1${person ? " and IMAGE 2 (the person's photo)" : ' (no person photo)'}. Write the prompt so that:
- The logo and leader photos in IMAGE 1 stay exactly where they are, the same size, not redrawn: the poster is
  designed around them (background flows behind them; a soft shadow or glow is fine, but no ring, outline,
  circle frame or box around the leaders) and no text, person or figure covers them or touches them. They are pasted again from the originals afterwards.${
    person
      ? `
- Each appearance of the person follows the measured placement given below: the face box, face size and body box
  are exact, taken from the reference's own face there, so the person replaces the original at the same scale.
- The person is lit like the scene (use the scene's light direction and colour, not the photo's), with natural
  edges, contact shadows and colour grading that match the poster, so they look painted into it, not pasted.`
      : ''
  }
- The plain variant of the prompt is not used in this version: repeat the main prompt there.`;

/**
 * The "system prompt" for writing the image prompt, switched on whether a person photo is given, whether the
 * reference is rebuilt or adapted, and on the poster's occasion.
 */
export function planInstructions(options: BriefOptions): string {
  const parts = [
    intro(options.person),
    options.adapt ? ADAPT : REBUILD,
    options.person ? PERSON : NO_PERSON,
    TEXT,
    BRANDING,
    RULES(options.person),
  ];
  let text = parts.join('\n');
  if (options.occasion)
    text += `\n\nOCCASION (follow it over the reference where they differ):\n${options.occasion}`;
  if (options.v2) text += V2(options.person);
  return text;
}
