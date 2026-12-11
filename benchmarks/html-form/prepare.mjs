import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { treeHash } from '../recovery/fingerprint.mjs';
import { captureEvidence, writeCases } from './fixture.mjs';

const [phase, output, input, ...extra] = process.argv.slice(2);
if (!['creation', 'maintenance'].includes(phase) || !output || !input || extra.length) {
  throw new Error('Usage: prepare.mjs creation <new-run> <exact-npm-version-or-tarball> | maintenance <new-run> <graded-creation-run>');
}

const benchmarks = fs.realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const prepared = path.join(benchmarks, '.prepared');
fs.mkdirSync(prepared, { recursive: true });
const parent = fs.realpathSync(path.dirname(path.resolve(output)));
assert(parent === prepared && fs.realpathSync(prepared) === prepared, 'Output must be a new direct child of benchmarks/.prepared');
const root = path.join(parent, path.basename(path.resolve(output)));
const task = path.join(root, 'task');
const payload = path.join(task, 'environment/payload');
const evaluator = path.join(root, 'evaluator');
const submission = path.join(payload, 'submission');
const files = ['package.json', 'package-lock.json', 'smart-vision.tgz'];
const packageName = '@rickcedwhat/playwright-smart-vision';
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
let baseline;
let creationPayload;
let baselineCaseHash;
if (phase === 'maintenance') {
  const creation = fs.realpathSync(input);
  assert(root !== creation && !root.startsWith(creation + path.sep), 'Output must be outside the creation run');
  const grade = json(path.join(creation, 'evaluator/results.json'));
  assert.equal(grade.phase, 'creation');
  assert.equal(grade.passed, true, 'Maintenance needs a passing creation evaluation');
  baselineCaseHash = grade.caseHash;
  assert(baselineCaseHash, 'Missing creation fixture fingerprint');
  baseline = path.join(creation, 'evaluator/submission');
  assert.equal(treeHash(baseline), grade.submissionHash, 'The graded submission changed');
  creationPayload = path.join(creation, 'task/environment/payload');
  assert.equal(sha(path.join(creationPayload, 'smart-vision.tgz')), grade.packageHash, 'The tested package changed');
  assert.equal(sha(path.join(creationPayload, 'package-lock.json')), grade.lockHash, 'The tested lockfile changed');
}

fs.mkdirSync(root);
fs.mkdirSync(submission, { recursive: true });
fs.mkdirSync(path.join(task, 'tests'));
const cases = path.join(evaluator, 'cases');
await writeCases(cases);
const caseHash = treeHash(cases);
if (baseline) assert.equal(caseHash, baselineCaseHash, 'Evaluator cases changed since creation');
await captureEvidence(cases, path.join(payload, 'input'), phase);

if (phase === 'creation') {
  const exactVersion = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(input);
  const spec = exactVersion ? packageName + '@' + input : path.resolve(input);
  const [packed] = JSON.parse(execFileSync('npm', [
    'pack', spec, '--ignore-scripts', '--json', '--pack-destination', evaluator,
  ], { cwd: evaluator, encoding: 'utf8' }));
  assert.equal(packed.name, packageName);
  if (exactVersion) assert.equal(packed.version, input);
  fs.renameSync(path.join(evaluator, packed.filename), path.join(payload, 'smart-vision.tgz'));
  fs.writeFileSync(path.join(payload, 'package.json'), JSON.stringify({
    private: true, type: 'module', dependencies: {
      '@playwright/test': '1.65.2',
      [packageName]: 'file:./smart-vision.tgz',
    },
  }, null, 2) + '\n');
  execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: payload, stdio: 'inherit' });
} else {
  for (const file of files) fs.copyFileSync(path.join(creationPayload, file), path.join(payload, file));
  fs.cpSync(baseline, submission, { recursive: true });
  fs.cpSync(baseline, path.join(evaluator, 'baseline'), { recursive: true });
}

const brief = phase === 'creation'
  ? 'Author a Smart Vision test for the flow shown in input/flow.mp4 and the accompanying screenshots. Verify the selected country and the visible save confirmation.'
  : 'Maintain the supplied passing visual test. The original Country layout and the redesigned Shipping country layout are both supported. The same test and screen library must work on both. Choosing Canada must still save CA. Inspect the screenshot sequences and explain any app defect. Preserve the assertions while updating reviewable visual assets.';
fs.writeFileSync(path.join(task, 'instruction.md'), `${brief}

Work in /app. Use only input screenshots or video and the installed Smart Vision package and skills. You have no live browser or application source. Use no DOM selectors, page evaluation, or fixed runtime click coordinates. Write submission/contact.spec.mjs with process.env.PSV_APP_URL for navigation, a 1000x620 viewport, and deviceScaleFactor 1. Save the canonical screen library under submission/screens. Keep local test helpers under submission and use the installed package dependencies. Use the normal Detect or measured-box authoring and Apply APIs. In submission/NOTES.md, record asset decisions, assumptions, product questions, and checks you could run. The private evaluator will run your unchanged submission.
`);
fs.writeFileSync(path.join(task, 'task.toml'), `schema_version = "1.4"
artifacts = [{ source = "/app/submission", destination = "submission" }]

[task]
name = "playwright-smart-vision/html-form-${phase}"
description = "Screenshot-only HTML form ${phase} exercise"

[agent]
timeout_sec = 900

[verifier]
timeout_sec = 30
environment_mode = "separate"
`);
fs.writeFileSync(path.join(task, 'environment/Dockerfile'), `FROM node:22-bookworm-slim
WORKDIR /app
COPY payload/ /app/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
`);
fs.writeFileSync(path.join(task, 'tests/test.sh'), `#!/bin/sh
# Harbor collects artifacts. The private evaluator supplies the benchmark result.
mkdir -p /logs/verifier
echo 0 > /logs/verifier/reward.txt
`, { mode: 0o755 });
fs.writeFileSync(path.join(evaluator, 'run.json'), JSON.stringify({
  phase,
  caseHash,
  packageHash: sha(path.join(payload, 'smart-vision.tgz')),
  lockHash: sha(path.join(payload, 'package-lock.json')),
  ...(baseline && { baselineHash: treeHash(baseline) }),
}, null, 2) + '\n');
console.log('Harbor task: ' + task);
