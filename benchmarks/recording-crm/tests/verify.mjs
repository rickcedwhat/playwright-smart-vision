import fs from 'node:fs';
import path from 'node:path';
import { inspectCoverage } from './coverage.mjs';
import { createSuiteRunner } from './budget.mjs';
import { PNG } from 'pngjs';
import { configure } from '@rickcedwhat/playwright-smart-vision/configure';
import { applyScreen, validateScreenAuthoring } from '@rickcedwhat/playwright-smart-vision/author';
const output = '/logs/verifier';
const screens = '/app/submission/screens';
const result = { schemaVersion: 1, interactionMode: process.env.PSV_INTERACTION_MODE || 'unassisted', coverageReview: 'pending-human-review', screens: [], errors: [], sourceFlags: [], executions: [] };
const walk = dir => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]) : [];
const canonical = value => JSON.stringify(value, (_, v) => v && !Array.isArray(v) && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
const snapshot = dir => Object.fromEntries(walk(dir).sort().filter(f => /\.(png|json)$/.test(f)).map(file => {
  const relative = path.relative(dir, file);
  if (relative === 'index.json') {
    const index = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Apply timestamps track freshness and are expected to change with each regeneration.
    delete index.appliedAt;
    return [relative, canonical(index)];
  }
  return [relative, fs.readFileSync(file).toString('base64')];
}));
try {
  await configure({ storage: { root: screens } });
  const names = fs.readdirSync(screens, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
  if (!names.length) throw new Error('No authored screens');
  for (const name of names) {
    const record = { name, valid: false, roundtrip: false, elements: [] };result.screens.push(record);
    try {
      const dir = path.join(screens, name);
      const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json')));
      const blank = PNG.sync.read(fs.readFileSync(path.join(dir, 'blank.png')));
      if (!index.elements?.length) throw new Error('No runtime elements');
      for (const el of index.elements) {
        record.elements.push({ name: el.name, type: el.type, parts: (el.parts || []).map(p => p.name), variants: Object.keys(el.variants || {}) });
        const filenames = [el.filename, ...Object.values(el.variants || {}).map(v => v.filename)].filter(Boolean);
        if (!filenames.length) throw new Error(`${el.name}: no template image`);
        for (const filename of filenames) {
          const file = path.resolve(dir, 'templates', filename);
          if (!file.startsWith(path.resolve(dir, 'templates') + path.sep)) throw new Error('Template path escapes screen');
          PNG.sync.read(fs.readFileSync(file));
        }
        if (![el.x, el.y, el.width, el.height].every(Number.isFinite) || el.x < 0 || el.y < 0 || el.width <= 0 || el.height <= 0 || el.x + el.width > blank.width || el.y + el.height > blank.height) throw new Error(`${el.name}: invalid reference bounds`);
      }
      const validation = validateScreenAuthoring(name);
      if (!validation.valid) throw new Error(validation.errors.join('; '));
      record.valid = true;
      const before = snapshot(dir);
      applyScreen(name);
      const first = snapshot(dir);
      // Existing runtime behavior and source assets must survive the first regeneration.
      const after = JSON.parse(fs.readFileSync(path.join(dir, 'index.json')));
      const semantics = elements => elements.map(({ authoring, ...el }) => el);
      if (canonical(semantics(index.elements)) !== canonical(semantics(after.elements)) || JSON.stringify(index.ready) !== JSON.stringify(after.ready)) throw new Error('Apply changed runtime element semantics or readiness');
      for (const [file, bytes] of Object.entries(before)) if (file.endsWith('.png') && first[file] !== bytes) throw new Error(`Apply changed or removed image ${file}`);
      applyScreen(name);
      if (JSON.stringify(snapshot(dir)) !== JSON.stringify(first)) throw new Error('Repeated Apply is not stable');
      record.roundtrip = true;
    } catch (e) { result.errors.push(`${name}: ${e.message}`); }
  }
} catch (e) { result.errors.push(e.message); }
const testFiles = walk('/app/submission/tests').filter(f => /\.[cm]?[jt]s$/.test(f));
if (!testFiles.length) result.errors.push('No generated tests');
for (const file of walk('/app/submission').filter(f => /\.[cm]?[jt]s$/.test(f) && !f.includes('test-results') && !f.includes('playwright-report'))) {
  fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (/testFill|testOpen|testGet|page\.evaluate|\.mouse\.(click|dblclick)|test\.(skip|fixme|fail|only)|\.locator\(/.test(line)) result.sourceFlags.push({ file: path.relative('/app/submission', file), line: i+1, text: line.trim() });
  });
}
// Static flags are evidence for review, not a complete policy or coverage proof.
const runSuite = createSuiteRunner(Number(process.env.PSV_PLAYWRIGHT_BUDGET_MS || 270_000));
for (let i = 0; i < 3 && testFiles.length; i++) {
  const run = runSuite('/app/node_modules/.bin/playwright', ['test', '--config=/tests/playwright.config.mjs', '--reporter=json', `--output=${output}/run-${i+1}-artifacts`], { cwd: '/app', encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  fs.writeFileSync(`${output}/run-${i+1}.json`, run.stdout || '');fs.writeFileSync(`${output}/run-${i+1}.stderr.txt`, run.stderr || '');
  let tests = 0, skipped = 0;
  try { const report = JSON.parse(run.stdout); tests = (report.stats?.expected || 0) + (report.stats?.unexpected || 0); skipped = report.stats?.skipped || 0; } catch {}
  result.executions.push({ run: i+1, exitCode: run.status, error: run.error?.message, tests, skipped, passed: run.status === 0 && tests > 0 && skipped === 0 });
}
try {
  const contract=JSON.parse(fs.readFileSync('/tests/acceptance-contract.json'));
  let manifest;try {manifest=JSON.parse(fs.readFileSync('/app/submission/coverage.json'));} catch {}
  result.acceptance=inspectCoverage(contract,manifest,'/app/submission');
} catch (error) { result.acceptance={coverageAccepted:false,humanApproval:'pending',errors:[error.message]}; }
const automated = !result.errors.length && result.executions.length === 3 && result.executions.every(r => r.passed);
result.automatedChecksPassed = automated;
result.overallStatus = !automated ? 'automated-checks-failed' : result.acceptance.claimsComplete ? 'awaiting-human-coverage-review' : 'automated-passed-coverage-incomplete';
fs.writeFileSync(`${output}/evaluation.json`, JSON.stringify(result, null, 2)+'\n');
// Deliberately no successful benchmark reward before independent coverage/policy review.
fs.writeFileSync(`${output}/reward.json`, JSON.stringify({ automated_checks: automated ? 1 : 0, coverage_reviewed: 0 })+'\n');
console.log(JSON.stringify(result, null, 2));
