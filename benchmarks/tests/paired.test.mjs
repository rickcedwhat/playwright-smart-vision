import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cases, frames, assets } from '../paired/cases.mjs';
import { applicable, score, within } from '../paired/score.mjs';

test('a click must land inside the requested target, including on repeated labels', () => {
  const row = { box: [10, 20, 30, 40] };
  assert.ok(within([10, 20], row.box));
  assert.equal(score(row, { click: [40, 20] }).outcome, 'wrong-location');
  assert.equal(score(row, { click: [10, 60] }).outcome, 'wrong-location');
  assert.equal(score(row, {}).outcome, 'miss');
  assert.equal(score({ box: null }, {}).outcome, 'rejected');
  assert.equal(score({ box: null }, { click: [10, 20] }).outcome, 'false-pass');
});

test('rejecting a wrong value does not imply a correct read or correct location', () => {
  const row = cases.find(r => r.id === 'wrong-stock');
  assert.deepEqual(score(row, { accepted: false, read: '' }), {
    regionCorrect: false, readCorrect: false, assertionCorrect: true,
  });
});

test('fixture inputs and independent annotations fit their frames', () => {
  assert.equal(new Set(cases.map(r => r.id)).size, cases.length);
  function check(frame, [x, y, width, height]) {
    const image = readFileSync(new URL('../paired/' + frames[frame], import.meta.url));
    assert.ok(width > 0 && height > 0 && x >= 0 && y >= 0);
    assert.ok(x + width <= image.readUInt32BE(16) && y + height <= image.readUInt32BE(20), frame);
  }
  for (const [frame, ...rect] of Object.values(assets)) check(frame, rect);
  for (const row of cases) {
    if (row.box) check(row.frame, row.box);
    if (row.valueBox) check(row.frame, row.valueBox);
    for (const [, key] of row.scope ?? []) assert.ok(assets[key]);
  }
});

test('published evidence covers every applicable pair and can be rescored', () => {
  for (const method of ['full', 'scoped', 'template', 'field']) {
    const file = new URL('../results/paired-ocr-001/' + method + '.json', import.meta.url);
    const { results } = JSON.parse(readFileSync(file));
    const rows = cases.filter(row => applicable(row, method));
    assert.deepEqual(results.map(r => r.id), rows.map(r => r.id));
    for (const [index, result] of results.entries()) {
      assert.equal(result.ms.length, 3);
      assert.ok(result.captures >= 1);
      if (method === 'field') assert.equal(typeof result.accepted, 'boolean');
      for (const [key, value] of Object.entries(score(rows[index], result))) {
        assert.equal(result[key], value, result.id);
      }
    }
  }
});

test('a missing landmark cannot verify absence', () => {
  const observation = { miss: 'Text scope anchor "title" is not visible for screen.below("title").' };
  assert.equal(score({ box: null }, observation).outcome, 'unavailable');
  assert.equal(score({ box: [0, 0, 10, 10] }, observation).outcome, 'miss');
});
