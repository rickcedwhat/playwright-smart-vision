import assert from 'node:assert/strict';
import test from 'node:test';
import { checkRetry } from '../notifications/retry-checks.mjs';

function trial() {
  const frame = { captureMs: 15, matchMs: 20, duplicate: false, exact: false };
  return {
    mode: 'normal', method: 'all150', accepted: true, caught: true, subscriptions: 1,
    observer: { started: 1, stopped: 1, ended: true, callbacks: 1 },
    frames: [
      { ...frame, at: 0, reason: 'initial', confidence: 0.4 },
      { ...frame, at: 185, reason: 'fallback', duplicate: true, matchMs: 0 },
      { ...frame, at: 205, reason: 'frame', confidence: 1, exact: true },
    ],
  };
}

test('only a scored screenshot with the target pixels counts as a catch', () => {
  const row = trial();
  checkRetry(row, 0.7);
  row.mode = 'wrong';
  row.frames.at(-1).exact = false;
  assert.throws(() => checkRetry(row, 0.7));
  row.caught = false;
  checkRetry(row, 0.7);
});

test('a wake cannot replace a fresh match or hide overlapping work or leaked tracks', () => {
  for (const corrupt of [
    row => delete row.frames[2].confidence,
    row => { row.frames[1].duplicate = false; },
    row => { row.frames[2].at = 190; },
    row => { row.observer.stopped = 0; },
    row => { row.observer.callbacks = 0; },
  ]) {
    const row = trial();
    corrupt(row);
    assert.throws(() => checkRetry(row, 0.7));
  }
});
