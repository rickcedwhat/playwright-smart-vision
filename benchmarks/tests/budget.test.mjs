import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSuiteRunner } from '../recording-crm/tests/budget.mjs';

test('three 90-second invocations fit the documented shared budget without a 70-second cap', () => {
  let clock = 0;const timeouts = [];
  const run = createSuiteRunner(270000, { now: () => clock, spawn: (_cmd, _args, options) => {
    timeouts.push(options.timeout);clock += 90000;return { status: 0 };
  } });
  for (let i = 0; i < 3; i++) assert.equal(run('playwright', [], {}).status, 0);
  assert.deepEqual(timeouts, [270000, 180000, 90000]);
  const exhausted = run('playwright', [], {});
  assert.equal(exhausted.status, null);assert.match(exhausted.error.message, /budget exhausted/);
  assert.equal(timeouts.length, 3);
});

test('elapsed time between invocations also consumes the shared budget', () => {
  let clock = 0;let timeout;
  const run = createSuiteRunner(1000, { now: () => clock, spawn: (_cmd, _args, opts) => {timeout = opts.timeout;return {status:0};} });
  clock = 400;run('playwright', [], {timeout:70000});assert.equal(timeout, 600);
});
