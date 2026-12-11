import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fallbackChoiceSchema } from './fallback-prompts.js';
import { alignmentSchema } from './template-alignment.js';

/** OpenAI structured output rejects any object schema without additionalProperties: false. */
function objectsAllowExtra(node: unknown): string[] {
  if (!node || typeof node !== 'object') return [];
  const n = node as Record<string, unknown>;
  const own =
    n.type === 'object' && n.additionalProperties !== false ? ['object'] : [];
  return [...own, ...Object.values(n).flatMap(objectsAllowExtra)];
}

describe('model answer schemas', () => {
  it.each([
    ['alignment', alignmentSchema],
    ['fallback choice', fallbackChoiceSchema],
  ])('%s closes every object for OpenAI', (_, schema) => {
    expect(objectsAllowExtra(z.toJSONSchema(schema))).toEqual([]);
  });
});
