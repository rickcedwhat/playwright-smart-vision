import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { includeSubmissionEntry, submissionHash } from './transition-submission.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { treeHash } from '../recovery/fingerprint.mjs';
import { validatePreparedInputs } from '../negative-controls.mjs';

const [base, output, evidence, control] = process.argv.slice(2);
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const provenancePath = 'environment/payload/provenance.json';
assert(base && output && evidence, 'Usage: prepare-transition-trial.mjs <base> <new-output> <transition-evidence | collected-trial missing>');

const source = fs.realpathSync(base);
const input = fs.realpathSync(evidence);
const destination = path.join(fs.realpathSync(path.dirname(output)), path.basename(output));
for (const folder of [source, input]) {
  assert(!destination.startsWith(folder + path.sep), 'Output must be outside both inputs.');
  treeHash(folder);
}
const original = readJson(path.join(source, provenancePath));
validatePreparedInputs(source, original);

if (control) {
  assert.equal(control, 'missing');
  const collected = readJson(path.join(input, 'artifacts/provenance.json'));
  for (const key of ['libraryCommit', 'appSha256', 'videoSha256', 'tarballSha256',
    'instructionSha256', 'acceptanceContractSha256', 'consumerLockSha256', 'taskSha256', 'verifierInputsSha256']) {
    assert(original[key], `Missing provenance field ${key}`);
    assert.equal(collected[key], original[key], key);
  }
  const submission = path.join(input, 'artifacts/submission');
  fs.mkdirSync(destination);
  fs.cpSync(source, destination, { recursive: true });
  const target = path.join(destination, 'environment/payload/submission');
  fs.rmSync(target, { recursive: true });
  fs.cpSync(submission, target, { recursive: true,
    filter: includeSubmissionEntry });
  const frozenSubmissionSha256 = submissionHash(submission);
  assert.equal(treeHash(target), frozenSubmissionSha256, 'Staged control must match the collected submission.');
  const tests = path.join(destination, 'tests');
  for (const relative of ['recording/transition-submission.mjs', 'recovery/fingerprint.mjs']) {
    const verifierFile = path.join(tests, relative);
    fs.mkdirSync(path.dirname(verifierFile), { recursive: true });
    fs.copyFileSync(fileURLToPath(new URL('../' + relative, import.meta.url)), verifierFile);
  }
  const testScript = path.join(tests, 'test.sh');
  const originalScript = fs.readFileSync(testScript, 'utf8');
  const verifierStart = 'node /app/.benchmark-verify.mjs';
  assert.equal(originalScript.split(verifierStart).length, 2);
  fs.writeFileSync(testScript, originalScript.replace(verifierStart,
    'node /tests/recording/transition-submission.mjs /app/submission /app/provenance.json /logs/verifier/submission-identity.json\n' + verifierStart));
  const demo = path.join(destination, 'environment/demo/index.html');
  const html = fs.readFileSync(demo, 'utf8');
  const savingPaint = /        if \(isSaving\) \{\r?\n          \/\/ Loading state[\s\S]*?\} else if \(!formIsDirty\) \{/g;
  assert.equal([...html.matchAll(savingPaint)].length, 1, 'Expected one loading appearance branch.');
  // Keep the same save delay and completion. Only the interim button paint differs.
  fs.writeFileSync(demo, html.replace(savingPaint, '        if (!formIsDirty) {'));
  writeJson(path.join(destination, provenancePath), {
    ...original,
    control: 'missing-saving-appearance',
    normalAppSha256: original.appSha256,
    appSha256: hash(demo),
    frozenSubmissionSha256,
  });
} else {
  const timeline = readJson(path.join(input, 'transitions.json'));
  assert.equal(timeline.source.sha256, original.videoSha256, 'Transition evidence must match the supplied recording.');
  fs.mkdirSync(destination);
  const baseline = path.join(destination, 'recording-only');
  const assisted = path.join(destination, 'with-transitions');
  fs.cpSync(source, baseline, { recursive: true });
  const payload = path.join(baseline, 'environment/payload');
  const fullContract = readJson(path.join(payload, 'acceptance-contract.json'));
  const ids = ['open-customers', 'ada-name', 'save-complete'];
  const contract = {
    schemaVersion: 1, id: 'crm-transition-focus-v1', revision: 1,
    intent: 'Verify the recorded new-customer form and save flow.',
    approval: 'supervisor-proposed; pending human review',
    required: fullContract.required.filter(row => ids.includes(row.id)).map(({ id, observation }) => ({ id, observation })),
    optional: [],
    outOfScope: [{ id: 'remaining-crm', reason: 'This focused test ends after the customer form closes.' }],
    evidenceRules: fullContract.evidenceRules.slice(0, 3),
  };
  assert.equal(contract.required.length, ids.length);
  for (const file of [path.join(payload, 'acceptance-contract.json'), path.join(baseline, 'tests/acceptance-contract.json'),
    path.join(baseline, 'tests/expected-behavior.json')]) writeJson(file, contract);
  const instruction = path.join(baseline, 'instruction.md');
  fs.writeFileSync(instruction, `Author a Playwright Smart Vision test for the new-customer form and Save flow in /app/input/demo-flow.mp4. Use the observable contract in /app/acceptance-contract.json. You may inspect any recording evidence available under /app/input. Read the installed PSV guidance listed in /app/AGENTS.md.

Open the canvas CRM at http://demo:3456/. Start with empty test and screen folders. Open the new customer form, enter and verify Ada Lovelace as shown, save, verify observable feedback during and after submission where supported by the evidence, then close the form. The remaining fields and later VIN lookup are outside this focused trial. Document anything you could not observe or verify. Do not infer backend persistence.

Use ordinary user input and visible pixels. Do not inspect app source, DOM internals, or hidden state. Use visual targets for interactions and actual captures with canonical Apply inputs for authoring. Keep test assertions tied to what the recording shows and run the test independently three times. Save your tests and screen assets under /app/submission and write /app/submission/AUTHORING-REPORT.md with the observed sequence, commands used, assertions, and gaps. Write coverage.json as requested in the contract. This is an unassisted trial.
`);
  const task = path.join(baseline, 'task.toml');
  fs.writeFileSync(task, fs.readFileSync(task, 'utf8').replaceAll('supervised-installed-guidance', 'unassisted-crm-transitions'));
  writeJson(path.join(baseline, provenancePath), {
    ...original,
    interactionMode: 'unassisted-crm-transitions',
    instructionSha256: hash(instruction), taskSha256: hash(task),
    acceptanceContractSha256: hash(path.join(payload, 'acceptance-contract.json')),
    verifierInputsSha256: treeHash(path.join(baseline, 'tests')),
  });
  fs.cpSync(baseline, assisted, { recursive: true });
  const target = path.join(assisted, 'environment/payload/input/transitions');
  fs.mkdirSync(target);
  const images = new Set(timeline.events.flatMap(event => ['before', 'start', 'peak', 'after'].map(role => event[role].image)));
  for (const image of images) {
    assert.match(image, /^event-\d+-frame-\d+\.png$/);
    fs.copyFileSync(path.join(input, image), path.join(target, image));
  }
  for (const file of ['transitions.json', 'review.html']) fs.copyFileSync(path.join(input, file), path.join(target, file));
}
