import assert from 'node:assert/strict';

// Check the scheduler independently of how many short toasts it catches.
// Wrong-message accepts are a recognition result and must remain visible.
export function checkRetry(row, threshold) {
  const { method, frames, observer } = row;
  assert.equal(frames[0]?.reason, 'initial');
  assert.equal(frames[0].duplicate, false);
  for (const [index, frame] of frames.entries()) {
    const skip = frame.duplicate && (method === 'dedup150' || method === 'all150');
    if (skip) assert.equal(frame.confidence, undefined, 'Duplicate miss was searched again');
    else assert(Number.isFinite(frame.confidence), 'Missing screenshot score');
    if (index) {
      const prior = frames[index - 1];
      assert(frame.at >= prior.at + prior.captureMs + prior.matchMs - 0.01, 'Overlapping attempts');
      if (frame.duplicate) assert.equal(frame.exact, prior.exact);
    }
    if (frame.confidence >= threshold) assert.equal(index, frames.length - 1);
  }
  if (method === 'all150') {
    assert.equal(observer.ended, true);
    assert.equal(observer.started, observer.stopped);
    assert.equal(observer.started, row.subscriptions);
    if (frames.some(f => f.reason === 'frame')) assert(observer.callbacks > 0);
  }
  const last = frames.at(-1);
  assert.equal(row.accepted, last.confidence >= threshold);
  assert.equal(row.caught, row.accepted && last.exact);
  if (['missing', 'duplicate', 'wrong'].includes(row.mode)) {
    assert(!frames.some(f => f.exact), 'Negative control contained the target pixels');
  }
  if (row.mode === 'missing' || row.mode === 'duplicate') assert.equal(row.accepted, false);
}
