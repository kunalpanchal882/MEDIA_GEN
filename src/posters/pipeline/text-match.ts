/** Unicode-normalised, whitespace-collapsed form, so OCR line breaks and spacing don't count as errors. */
export const normalizeText = (value: string): string =>
  value.normalize('NFC').replace(/\s+/g, ' ').trim();

/** The required strings that do not appear, character for character, in the transcribed text. */
export function findMissingTexts(
  required: string[],
  transcribed: string[],
): string[] {
  const haystack = normalizeText(transcribed.join(' '));
  return required.filter((text) => !haystack.includes(normalizeText(text)));
}
