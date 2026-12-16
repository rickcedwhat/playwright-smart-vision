import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packWithRetry } from './pack-with-retry.mjs';

const published = { registry: '0.5.0-next.ae000de', packageSpec: 'example@0.5.0-next.ae000de' };

test('a version can appear after the previous 24-attempt limit', async t => {
  t.mock.method(console, 'error', () => {});
  let elapsed = 0;
  const output = await packWithRetry(() => elapsed >= 240000
    ? { status: 0, stdout: 'archive' }
    : { status: 1, stderr: elapsed < 60000 ? 'E404' : 'ETARGET' },
  published, ms => { elapsed += ms; });
  assert.equal(elapsed, 240000);
  assert.equal(output, 'archive');
});

test('an absent version stops after ten minutes of scheduled waits', async t => {
  t.mock.method(console, 'error', () => {});
  const waits = [];
  await assert.rejects(packWithRetry(() => ({ status: 1, stderr: 'ETARGET' }),
    published, ms => waits.push(ms)), /ETARGET/);
  assert.deepEqual(waits, [...Array(12).fill(5000), ...Array(36).fill(15000)]);
});

test('local, integrity, auth and spawn failures never enter the registry retry loop', async () => {
  for (const stderr of ['E404', 'EINTEGRITY', 'E401']) {
    const target = stderr === 'E404' ? { packageSpec: './local' } : published;
    await assert.rejects(packWithRetry(() => ({ status: 1, stderr }), target, assert.fail), new RegExp(stderr));
  }
  const error = new Error('cannot spawn npm');
  await assert.rejects(packWithRetry(() => ({ error }), published, assert.fail), error);
});
