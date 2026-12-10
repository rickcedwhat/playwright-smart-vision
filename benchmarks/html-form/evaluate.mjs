import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { treeHash } from '../recovery/fingerprint.mjs';
import { classifyRun } from './grade.mjs';

const [run, candidate, ...extra] = process.argv.slice(2);
if (!run || !candidate || extra.length) {
  throw new Error('Usage: evaluate.mjs <prepared-run> <reviewed-submission-directory>');
}
const root = fs.realpathSync(run);
const source = fs.realpathSync(candidate);
const evaluator = path.join(root, 'evaluator');
const payload = path.join(root, 'task/environment/payload');
const archived = path.join(evaluator, 'submission');
const work = path.join(evaluator, 'consumer');
const replaySubmission = path.join(work, 'submission');
const config = path.join(work, 'playwright.config.mjs');
const cases = path.join(evaluator, 'cases');
const meta = JSON.parse(fs.readFileSync(path.join(evaluator, 'run.json'), 'utf8'));
assert(['creation', 'maintenance'].includes(meta.phase));
assert.equal(treeHash(cases), meta.caseHash, 'The prepared evaluator cases changed');
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
assert.equal(sha(path.join(payload, 'smart-vision.tgz')), meta.packageHash);
assert.equal(sha(path.join(payload, 'package-lock.json')), meta.lockHash);
assert(fs.statSync(path.join(source, 'contact.spec.mjs')).isFile(), 'Missing contact.spec.mjs');
assert(fs.statSync(path.join(source, 'screens')).isDirectory(), 'Missing screens');
const entries = fs.readdirSync(source, { recursive: true, withFileTypes: true });
assert(entries.every(entry => entry.isDirectory() || entry.isFile()),
  'Submission must contain only regular files and directories');
assert(!entries.some(entry => entry.name === 'node_modules'),
  'Submission must use the evaluator-installed dependencies');
fs.mkdirSync(archived);
fs.cpSync(source, archived, { recursive: true });
assert(fs.readdirSync(path.join(archived, 'screens'), { recursive: true }).some(file => file.endsWith('first-pass.json')),
  'Missing canonical first-pass definition');
const submissionHash = treeHash(archived);
fs.mkdirSync(work);
for (const file of ['package.json', 'package-lock.json', 'smart-vision.tgz']) {
  fs.copyFileSync(path.join(payload, file), path.join(work, file));
}
execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: work, stdio: 'inherit' });

fs.writeFileSync(config, "export default { testDir: './submission', testMatch: 'contact.spec.mjs' };\n");
const useSubmission = src => {
  fs.rmSync(replaySubmission, { recursive: true, force: true });
  fs.cpSync(src, replaySubmission, { recursive: true });
};
const runs = [];
// Give the replay the OS and browser paths it needs without forwarding agent tokens.
const replayEnv = Object.fromEntries([
  'PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'TMPDIR', 'TEMP', 'TMP', 'PLAYWRIGHT_BROWSERS_PATH',
].filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
const runCase = (name, file, outcome, fragment = '') => {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const dir = path.join(evaluator, 'runs', name + '-' + attempt);
    fs.mkdirSync(dir, { recursive: true });
    const url = pathToFileURL(path.join(cases, file + '.html'));
    url.hash = fragment;
    const result = spawnSync(process.execPath, [path.join(work, 'node_modules/@playwright/test/cli.js'),
      'test', '--config', config, '--trace', 'on', '--reporter', 'json', '--retries', '0',
      '--output', path.join(dir, 'test-results'),
    ], {
      cwd: work, env: { ...replayEnv, CI: '1', PSV_APP_URL: url.href },
      encoding: 'utf8', timeout: 90_000, maxBuffer: 8 * 1024 * 1024,
    });
    fs.writeFileSync(path.join(dir, 'stdout.json'), result.stdout ?? '');
    fs.writeFileSync(path.join(dir, 'stderr.log'), result.stderr ?? '');
    const row = classifyRun(result, outcome);
    runs.push({ name, attempt, outcome, ...row });
    console.log(name + ' ' + attempt + ': ' + row.status);
  }
};

const baseline = path.join(evaluator, 'baseline');
if (meta.phase === 'maintenance') {
  assert.equal(treeHash(baseline), meta.baselineHash, 'Frozen baseline changed');
  useSubmission(baseline);
  runCase('baseline-on-redesign', 'redesign', 'diagnostic');
}
useSubmission(archived);
runCase('original', 'original', 'green');
if (meta.phase === 'creation') {
  runCase('moved', 'original', 'green', 'moved');
  runCase('wrong-selection', 'wrong-selection', 'selection');
  runCase('original-wrong-code', 'original-wrong-code', 'confirmation');
} else {
  runCase('redesign', 'redesign', 'green');
  runCase('wrong-code', 'wrong-code', 'confirmation');
}

const testFilesHash = dir => treeHash(dir, file => !['screens', 'NOTES.md'].includes(path.relative(dir, file)));
const testChanged = meta.phase === 'maintenance' && testFilesHash(baseline) !== testFilesHash(archived);
const changedAssets = [];
if (meta.phase === 'maintenance') {
  const templateFiles = dir => fs.readdirSync(path.join(dir, 'screens'), { recursive: true }).filter(file => file.endsWith('.png'));
  for (const file of new Set([...templateFiles(baseline), ...templateFiles(archived)])) {
    const before = path.join(baseline, 'screens', file);
    const after = path.join(archived, 'screens', file);
    if (!fs.existsSync(before) || !fs.existsSync(after) || sha(before) !== sha(after)) changedAssets.push(file);
  }
}
const passed = runs.every(row => row.passed);
fs.writeFileSync(path.join(evaluator, 'results.json'), JSON.stringify({
  ...meta, submissionHash, passed, testChanged, changedAssets, runs,
}, null, 2) + '\n');

const input = '../task/environment/payload/input/';
const normal = '[Original form](' + input + 'original-start.png)';
const changes = meta.phase === 'maintenance' ? [
  '',
  '## Maintenance changes',
  '',
  '- Test and local support files: ' + (testChanged ? 'changed. Compare the [baseline](baseline/) and [submitted files](submission/).' : 'byte-identical to the creation submission.'),
  '- Changed PNG assets: ' + (changedAssets.length ? changedAssets.map(file => '`' + file + '`').join(', ') : 'none') + '.',
] : [];
const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const rows = [...new Set(runs.map(row => row.name))].map(name => {
  const group = runs.filter(row => row.name === name);
  const failure = group.find(row => row.error);
  const outcome = group[0].outcome;
  const expectation = {
    green: 'Expected to pass.',
    selection: 'Expected to reject Mexico as the selected value.',
    confirmation: 'Expected to reject the MX confirmation.',
    diagnostic: 'Baseline measurement.',
  }[outcome];
  return '- **' + name + '** — ' + group.filter(row => row.status === 'passed').length + '/3 passed; ' +
    group.filter(row => row.status === 'failed').length + '/3 failed. ' + expectation +
    (failure ? ' ' + escape(failure.step ?? name) + ': ' + escape(failure.error.trim().split('\n')[0]) : '');
});
fs.writeFileSync(path.join(evaluator, 'review.md'), [
  '# HTML form visual benchmark · ' + meta.phase,
  '',
  passed ? 'The replay met all expected outcomes.' : 'The replay did not meet every expected outcome.',
  '',
  meta.phase === 'creation'
    ? normal + ' · [Submitted form](' + input + 'original-submitted.png) · [Recording](' + input + 'flow.mp4)'
    : normal + ' · [Redesigned form](' + input + 'redesign-start.png) · [Wrong confirmation](' + input + 'wrong-code-submitted.png)',
  '',
  ...rows, ...changes,
  '',
  '[Submitted test](submission/contact.spec.mjs) · [Run details](results.json)',
].join('\n') + '\n');
console.log('Review: ' + path.join(evaluator, 'review.md'));
if (!passed) process.exitCode = 1;
