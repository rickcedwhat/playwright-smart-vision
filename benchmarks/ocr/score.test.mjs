import test from 'node:test';
import assert from 'node:assert/strict';
import { hits, lookup, supplement, readRegion, fieldScore } from './score.mjs';

test('a repeated box cannot fill two distinct targets', () => {
  const a = { x: 1, y: 1, width: 10, height: 10 };
  assert.deepEqual(hits([a,a], [[0,0,20,20],[40,0,20,20]]), { found:1, expected:2, extra:1 });
});
test('a phrase box cannot supply a word location, even with an exact transcription', () => {
  const frame = { text: [['Warehouse Inventory',0,0,200,30]] };
  assert.equal(lookup(frame, 'Warehouse Inventory').length, 1);
  assert.equal(lookup(frame, 'Inventory').length, 0);
});
test('PSV sparse hits take priority over automatic segmentation, including duplicates', () => {
  const row = ['Save',0,0,50,20];
  const auto = [row,['Save',70,0,120,20]];
  assert.equal(lookup({ text:[], auto }, 'Save').length, 2);
  assert.equal(lookup({ text:[row], auto }, 'Save').length, 1);
});
test('a competing read never rescues a wrong value by matching the expectation', () => {
  const r = { id:'stock', full:'O units', expected:'0 units' };
  const result = supplement([r], [{ ...r, full:'0 units' }]);
  assert.equal(result.exact, 0);
  assert.deepEqual(result.disagreements, ['stock']);
  assert.equal(lookup({ text:[['O units',0,0,10,10]] }, '0 units').length, 0);
});

test('a wide Detect control already supplies a value for its left-aligned text', () => {
  const box = ['Email', 142, 294, 424, 332];
  const frame = { text:[box], boxes:[box] };
  assert.equal(readRegion(frame, [142,294,110,36]), 'Email');
  assert.equal(readRegion(frame, [142,294,282,38]), 'Email');
  assert.equal(readRegion(frame, [460,294,110,36]), '');
});

test('score the first warm read even if a later attempt corrects a false pass', () => {
  const frames = { 'stock0-units': [[3,{value:'0 units'}],[2,{value:'24 units\n'}],[1,{value:'0 units'}]] };
  const result = fieldScore({ frames }, [{ id:'stock0-units', expected:'0 units' }]);
  assert.equal(result.falsePass, true);
  assert.equal(result.normalized, 0);
  assert.equal(result.reads[0].stable, false);
});
