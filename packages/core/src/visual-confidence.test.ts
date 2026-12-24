import { expect, test } from 'vitest';
import { competingScore, decideVariant, VISIBLE_CONFIDENCE } from './visual-confidence.js';

test('a winning score must be strong even when there is no competing state', () => {
  expect(decideVariant(new Map([['loading', 0.756]]))).toMatchObject({ variantRejection: expect.stringMatching(/Weak/) });
  expect(decideVariant(new Map([['ready', 0.8]]))).toEqual({ variant: 'ready' });
  expect(decideVariant(new Map([['invalid', NaN]])).variant).toBeUndefined();
});

test('close, credible states are ambiguous in either declaration order', () => {
  for (const flip of [false, true]) {
    const entries: [string, number][] = [['locked', 0.94], ['disabled', 0.98], ['loading', 0.82]];
    const result = decideVariant(new Map(flip ? entries.reverse() : entries));
    expect(result.variantCandidates).toEqual(['disabled', 'locked']);
    expect(result.variant).toBeUndefined();
  }
  expect(decideVariant(new Map([['ready', 1], ['loading', 0.95]])).variantCandidates)
    .toEqual(['ready', 'loading']);
  expect(decideVariant(new Map([['ready', 0.99], ['loading', 0.91]]))).toEqual({ variant: 'ready' });
});

test('only a unique pixel match supporting the winner can settle close scores', () => {
  const scores = new Map([['disabled', 1], ['enabled', 0.96]]);
  expect(decideVariant(scores, new Set(['disabled']))).toEqual({ variant: 'disabled' });
  for (const evidence of [[], ['enabled'], ['disabled', 'enabled']]) {
    expect(decideVariant(scores, new Set(evidence)).variantCandidates).toEqual(['disabled', 'enabled']);
  }
});

test('placement competition distinguishes similar labels but protects weak ties', () => {
  // First Name and Last Name in the desktop CRM have similar input borders.
  expect(competingScore(0.956, 0.793, VISIBLE_CONFIDENCE)).toBe(false);
  expect(competingScore(0.96, 0.91, VISIBLE_CONFIDENCE)).toBe(true);
  expect(competingScore(0.74, 0.70, VISIBLE_CONFIDENCE)).toBe(true);
  expect(competingScore(0.74, 0.69, VISIBLE_CONFIDENCE)).toBe(false);
  expect(competingScore(0.74, 0.74)).toBe(false);
});
