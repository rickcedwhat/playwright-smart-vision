import { expect, it } from 'vitest';
import { recommendationsFor } from './lookup-recommendations.js';

const bounds = { x: 4, y: 10, width: 125, height: 26 };
const match = (element: string, confidence: number) => ({
  screen: 'inventory', element, template: element + '.png', confidence, bounds,
});
const observation = { id: 'l1', detected: 'Title', bounds, status: 'read' as const, words: [] };
const evidence = { texts: ['Title'], observations: [observation], landmarks: [] };

it('keeps the top three library scores and individual variant identities', () => {
  const matches = [{ ...match('header', .9962), variant: 'gold' }, match('title2', .984),
    match('title3', .971), match('title4', .965)];
  const steps = recommendationsFor('title', matches);
  expect(steps.map(item => item.match)).toEqual(matches.slice(0, 3));
  expect(steps[0]?.title).toContain('inventory.header (gold)');
  expect(steps[0]?.reason).toContain('0.996');
  expect(steps.every(item => !item.requiresUserInput)).toBe(true);
});

it('only suggests investigation when text is repeated or its position is unsupported', () => {
  const duplicate = recommendationsFor('title', [], { ...evidence, status: 'ambiguous',
    observations: [observation, { ...observation, id: 'l2' }] });
  expect(duplicate).toMatchObject([{ action: 'disambiguate', requiresUserInput: false }]);
  expect(recommendationsFor('title', [], { ...evidence, status: 'unconfirmed' }))
    .toMatchObject([{ action: 'verify-layout', requiresUserInput: false }]);
});

it('does not suggest edits for missing or conflicting evidence', () => {
  expect(recommendationsFor('title', [])).toEqual([]);
  expect(recommendationsFor('title', [], { ...evidence, status: 'missing', observations: [] })).toEqual([]);
  expect(recommendationsFor('title', [], { ...evidence, status: 'ambiguous',
    observations: [{ ...observation, status: 'conflict' }] })).toEqual([]);
});
