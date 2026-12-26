import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { deployments } from '../appearances/serve.mjs';
import { observations, replayEnvironment } from '../appearances/replay.mjs';

test('each appearance control applies to the right generation of the demo', () => {
  const html = readFileSync(new URL('../../packages/demo-app/index.html', import.meta.url), 'utf8');
  const apps = deployments(html);
  assert.equal(apps.baseline, html);
  assert.equal(new Set(Object.values(apps)).size, Object.keys(apps).length);
  for (const id of ['crm', 'alternate', 'missingUpdated']) assert.match(apps[id], /\+ Add Customer/);
  assert.match(apps.alternate, /buttonText = 'Saving now'/);
  for (const id of ['missing', 'missingUpdated']) assert.doesNotMatch(apps[id], /buttonText = 'Saving/);
  for (const id of ['red', 'partial', 'noLoading']) {
    assert.equal(apps[id + 'Updated'], apps[id].replace("'Saving now…'", "'Saving changes…'"));
  }
  assert.equal(apps.wrongFill.replace("loading && model.copy === 'Modern' ? '#a62734' : ", ''), html);
  assert.match(apps.stuckClassic, /const title = loading .*'Saving…' : 'Saving…'/);
  assert.match(apps.partial, /const darkField = false;/);
  assert.match(apps.noLoading, /const loading = false;/);
  assert.match(apps.red, /true \? '#bb3333'/);
  assert.throws(() => deployments(html + html));
});

test('preserve assertion evidence and reject empty, skipped, timed-out and invalid runs', () => {
  const result = { status: 'failed', error: { message: 'wrong hue\nstack' } };
  const attempt = { expectedStatus: 'passed', results: [result] };
  const report = { suites: [{ specs: [{ title: 'status', tests: [attempt] }] }] };
  assert.deepEqual(observations(report, 1), [{ title: 'status', status: 'failed', error: result.error.message }]);
  assert.throws(() => observations(report, 0));
  assert.throws(() => observations({}, 0));
  for (const status of ['skipped', 'timedOut', 'interrupted']) {
    result.status = status;
    assert.throws(() => observations(report, 1));
  }
  result.status = 'failed';
  delete result.error;
  assert.throws(() => observations(report, 1));
  result.status = 'passed';
  assert.equal(observations(report, 0)[0].status, 'passed');
  attempt.results.push(result);
  assert.throws(() => observations(report, 0));
});

test('replay inherits browser settings without forwarding arbitrary credentials or URL overrides', () => {
  const env = { PATH: '/bin', PLAYWRIGHT_BROWSERS_PATH: '/cache', DEMO_URL: 'old', GH_TOKEN: 'secret' };
  assert.deepEqual(replayEnvironment('local', env), { PATH: '/bin', PLAYWRIGHT_BROWSERS_PATH: '/cache', DEMO_URL: 'local' });
});
