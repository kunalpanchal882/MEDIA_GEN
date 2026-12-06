import type { Frac, LayeredTemplate } from './templates.js';

const isFigure = (kind: string) =>
  kind === 'person' ||
  kind === 'closeup' ||
  kind === 'portrait' ||
  kind === 'pose';

/** A box as the painter reads it: percentages of the width and height from the top-left corner. */
const where = ([x1, y1, x2, y2]: Frac) => {
  const pct = (value: number) => `${Math.round(value * 100)}%`;
  return `${pct(x1)}-${pct(x2)} across, ${pct(y1)}-${pct(y2)} down`;
};

/**
 * The template's layout for the background painter, in words: where people and text will be composited, so it keeps
 * those areas calm. Words, not a guide image: a sketch of many boxes gets painted into the plate as a mock-up.
 */
export function layoutInWords(template: LayeredTemplate): string {
  const figures = template.elements.filter((element) => isFigure(element.kind));
  const texts = template.elements.filter(
    (element) =>
      element.kind === 'text' ||
      element.kind === 'leaders' ||
      element.kind === 'logo',
  );
  const strips = template.elements.filter((element) => element.kind === 'band');
  return [
    `Paint one full-bleed background that fills the whole canvas edge to edge: no frame, border, margin, panels,`,
    `boxes, guide lines, labels or mock-up elements.`,
    figures.length
      ? `People will be placed later at (${figures.map((element) => where(element.box)).join('; ')}): keep the background there soft and calm, with no objects or dark shapes crossing it.`
      : '',
    texts.length
      ? `Text and photos will be set at (${texts.map((element) => where(element.box)).join('; ')}): keep those areas even and uncluttered, but still part of the same continuous scene.`
      : '',
    strips.length
      ? `A strip will cover ${strips.map((element) => where(element.box)).join('; ')}: keep it plain there.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * The darkest level (0..255) the plate keeps so its median lightness reaches the reference's, never below the
 * template's own floor. Plates are only ever lifted, never darkened.
 */
export function plateFloorFor(
  plateMedian: number,
  referenceMedian: number,
  templateFloor = 0,
): number {
  const [m, r] = [plateMedian * 2.55, referenceMedian * 2.55];
  if (r <= m || m >= 255) return templateFloor;
  // Mapping 0..255 onto f..255 moves a level m to m + f(1 - m/255); solve for f that lands m on r.
  const floor = (r - m) / (1 - m / 255);
  return Math.round(Math.max(templateFloor, Math.min(200, floor)));
}
