import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { treeHash } from '../recovery/fingerprint.mjs';
import { serve } from './serve.mjs';

const scenarios = new Map([
  ['crm-before', ['crm', 'alternate']],
  ['lab-before', ['lab']],
  ['crm-create', ['baseline', 'missing']],
  ['crm-maintain', ['crm', 'alternate', 'missingUpdated']],
  ['lab-create', ['baseline', 'red', 'partial', 'noLoading']],
  ['lab-maintain', ['lab', 'redUpdated', 'partialUpdated', 'noLoadingUpdated']],
]);

function specs(suite) {
  return [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(specs)];
}

// A failure is only evidence after a reviewer confirms the intended assertion failed.
export function observations(report, code) {
  if (report.errors?.length) throw new Error('Playwright reported a runner error');
  const rows = specs(report).flatMap(spec => spec.tests.map(test => {
    const [result] = test.results;
    if (test.expectedStatus !== 'passed' || test.results.length !== 1 || !['passed', 'failed'].includes(result.status)) {
      throw new Error('Expected one non-skipped outcome without retries or timeouts');
    }
    const error = result.error?.message?.trim();
    if (result.status === 'failed' && !error) throw new Error('Missing failure evidence');
    return { title: spec.title, status: result.status, error };
  }));
  const failed = rows.some(row => row.status === 'failed');
  if (!rows.length || code !== (failed ? 1 : 0)) throw new Error('Invalid Playwright result or exit code');
  return rows;
}

export function replayEnvironment(url, env = process.env) {
  const keys = ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'USERPROFILE', 'LOCALAPPDATA', 'PLAYWRIGHT_BROWSERS_PATH', 'LANG'];
  const inherited = keys.filter(key => env[key] !== undefined).map(key => [key, env[key]]);
  return { ...Object.fromEntries(inherited), DEMO_URL: url };
}

async function replay(cwd, deployment) {
  const server = serve(0, deployment);
  try {
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port;
    const cli = path.join(cwd, 'node_modules/@playwright/test/cli.js');
    const result = await promisify(execFile)(process.execPath, [cli, 'test', '--reporter=json'], {
      cwd, timeout: 150000, maxBuffer: 8 * 1024 * 1024, env: replayEnvironment(url),
    }).catch(error => {
      if (error.code !== 1) throw error;
      return error;
    });
    return observations(JSON.parse(result.stdout), result.code ?? 0);
  } finally {
    server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [directory, scenario] = process.argv.slice(2);
  if (!directory || !scenarios.has(scenario)) throw new Error('Pass a consumer directory and a scenario from ' + [...scenarios.keys()].join(', '));
  const cwd = path.resolve(directory);
  const fingerprint = () => treeHash(cwd, file => !['node_modules', 'test-results', 'playwright-report', 'eng.traineddata'].includes(path.relative(cwd, file)));
  const before = fingerprint();
  for (const deployment of scenarios.get(scenario)) {
    for (let run = 1; run <= 3; run++) {
      const results = await replay(cwd, deployment);
      if (fingerprint() !== before) throw new Error('The consumer changed during replay');
      console.log(JSON.stringify({ scenario, deployment, run, fingerprint: before, results }));
    }
  }
}
