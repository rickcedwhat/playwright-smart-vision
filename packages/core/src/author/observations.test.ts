import { labelsAndValuesFromOcr } from './labels.js';
import { expect, it } from 'vitest';
import { observationsFor } from './observations.js';

it('keeps repeated words distinct, separating disagreements, uncertainty and missing text', () => {
  const rect = { x: 0, y: 0, width: 90, height: 20 };
  const word = { ...rect, text: 'LT240', confidence: 95 };
  const rows = observationsFor(
    {
      width: 200,
      height: 160,
      clusters: [],
      boxValues: new Map(),
      boxes: [
        { ...rect, id: 1 },
        { ...rect, y: 20, id: 2, value: 'LTZ40' },
        { ...rect, y: 40, id: 3 },
      ],
      labels: [{ ...rect, id: 1, y: 60, text: 'LT240', confidence: 52 }],
    },
    [word, { ...word, y: 20 }, { ...word, y: 60 }, { ...word, y: 80 }, { ...word, y: 100 }],
  );
  expect(rows.map((r) => [r.id, r.status])).toEqual([
    ['b1', 'read'],
    ['b2', 'conflict'],
    ['b3', 'missing'],
    ['l1', 'uncertain'],
    ['w4', 'read'],
    ['w5', 'read'],
  ]);
  expect(rows[1]).toMatchObject({ detected: 'LTZ40', words: [{ text: 'LT240' }] });
});

it('preserves low confidence even without a second read and compares phrases in spatial order', () => {
  const box = { id: 1, x: 0, y: 0, width: 150, height: 32 };
  const word = { x: 2, y: 3, width: 50, height: 18, text: 'Apply', confidence: 0 };
  const { boxValues } = labelsAndValuesFromOcr([word], [box]);
  const frame = {
    width: 150,
    height: 32,
    boxes: [{ ...box, value: 'Apply' }],
    labels: [],
    clusters: [],
    boxValues,
  };
  expect(observationsFor(frame, [])[0]).toMatchObject({ confidence: 0, status: 'uncertain' });
  const first = { ...word, confidence: 95 };
  const second = { ...first, text: 'status', x: 60, y: 1 };
  const results = observationsFor(
    {
      ...frame,
      boxes: [{ ...box, value: 'Apply status' }],
      boxValues: labelsAndValuesFromOcr([first, { ...second, y: 3 }], [box]).boxValues,
    },
    [second, first],
  );
  expect(results[0]).toMatchObject({ words: [first, second], status: 'read' });
});
