import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validatePreparedInputs } from '../negative-controls.mjs';
import { treeHash } from '../recovery/fingerprint.mjs';
import { includeSubmissionEntry, submissionHash } from '../recording/transition-submission.mjs';
import { notificationControl } from './fixture.mjs';

const [base, output, input, mode] = process.argv.slice(2);
assert(base && output && input, 'Usage: prepare.mjs <plain-task> <new-task> <scanner-output> [recording-only|guided-crops|short-toast]\nOr: prepare.mjs <notification-task> <new-task> <collected-trial> <missing|wrong|duplicate>');
assert(mode === undefined || ['recording-only', 'guided-crops', 'short-toast', 'missing', 'wrong', 'duplicate'].includes(mode), 'Unknown notification trial mode.');
const control = ['missing', 'wrong', 'duplicate'].includes(mode);
const root = fs.realpathSync(base);
const source = fs.realpathSync(input);
const destination = path.join(fs.realpathSync(path.dirname(output)), path.basename(output));
for (const directory of [root, source]) {
  assert(!destination.startsWith(directory + path.sep), 'Destination must be outside the inputs.');
  treeHash(directory);
}
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const provenanceFile = 'environment/payload/provenance.json';
const provenance = readJson(path.join(root, provenanceFile));
validatePreparedInputs(root, provenance);
const preparedEvidence = path.join(root, 'environment/payload/input/transitions');
const presentEvidence = fs.existsSync(preparedEvidence) ? treeHash(preparedEvidence) : undefined;
assert.equal(presentEvidence, control ? provenance.transitionEvidenceSha256 : undefined,
  'Unexpected transition evidence in the input task.');

if (control) {
  const collected = readJson(path.join(source, 'artifacts/provenance.json'));
  assert.deepEqual(collected, provenance, 'Collected trial must match the prepared task.');
}
fs.mkdirSync(destination);
fs.cpSync(root, destination, { recursive: true });
const payload = path.join(destination, 'environment/payload');
const tests = path.join(destination, 'tests');
const submission = path.join(payload, 'submission');
const app = path.join(destination, 'environment/demo/index.html');

if (control) {
  const frozen = path.join(source, 'artifacts/submission');
  fs.rmSync(submission, { recursive: true });
  fs.cpSync(frozen, submission, { recursive: true, filter: includeSubmissionEntry });
  const frozenSubmissionSha256 = submissionHash(frozen);
  assert.equal(treeHash(submission), frozenSubmissionSha256);
  for (const relative of ['recording/transition-submission.mjs', 'recovery/fingerprint.mjs']) {
    const file = path.join(tests, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(fileURLToPath(new URL('../' + relative, import.meta.url)), file);
  }
  const verifier = path.join(tests, 'test.sh');
  const shell = fs.readFileSync(verifier, 'utf8');
  const marker = 'node /app/.benchmark-verify.mjs';
  assert.equal(shell.split(marker).length, 2);
  fs.writeFileSync(verifier, shell.replace(marker,
    'node /tests/recording/transition-submission.mjs /app/submission /app/provenance.json /logs/verifier/submission-identity.json\n' + marker));
  fs.writeFileSync(app, notificationControl(fs.readFileSync(app, 'utf8'), mode));
  const normalAppSha256 = provenance.appSha256;
  Object.assign(provenance, {
    normalAppSha256, appSha256: hash(app), control: mode, frozenSubmissionSha256,
    verifierInputsSha256: treeHash(tests),
  });
} else {
  const recording = path.join(path.dirname(source), 'toast-flow.mp4');
  const timeline = readJson(path.join(source, 'transitions.json'));
  assert.equal(timeline.source.sha256, hash(recording));
  for (const folder of [payload, destination]) {
    fs.copyFileSync(recording, path.join(folder, 'input/demo-flow.mp4'));
  }
  let transitionEvidenceSha256;
  if (mode !== 'recording-only') {
    const evidence = path.join(payload, 'input/transitions');
    fs.mkdirSync(evidence);
    for (const image of new Set(timeline.events.flatMap(event => ['before', 'start', 'peak', 'after'].map(role => event[role].image)))) {
      assert.match(image, /^event-\d+-frame-\d+\.png$/);
      fs.copyFileSync(path.join(source, image), path.join(evidence, image));
    }
    for (const file of ['transitions.json', 'review.html']) fs.copyFileSync(path.join(source, file), path.join(evidence, file));
    transitionEvidenceSha256 = treeHash(evidence);
  }

  const short = mode === 'short-toast';
  const contract = {
    schemaVersion: 1, id: 'canvas-notification-v1', revision: 1, approval: 'pending reviewer assessment',
    intent: 'Verify the visible feedback from the default notification flow in the recording.',
    required: [
      { id: 'open-fixture', observation: 'Open UI Strats and navigate to the Notifications screen.' },
      { id: 'show-feedback', observation: 'Trigger the default notification and verify the exact visible message in the notification area.' },
    ],
    optional: [{ id: 'short-preset', observation: 'Describe or verify the shorter recorded preset if practical.' }],
    outOfScope: [{ id: 'other-components', reason: 'Only the Notifications page is in scope.' }],
  };
  if (short) {
    contract.id = 'canvas-notification-250ms';
    contract.intent = 'Verify the brief notification after selecting the 250 ms preset.';
    contract.required.splice(1, 1,
      { id: 'short-preset', observation: 'Select the 250 ms preset and verify it is active before saving.' },
      { id: 'show-feedback', observation: 'Trigger Save settings and verify the exact message in the notification area at 250 ms.' });
    contract.optional = [];
  }
  for (const folder of [payload, tests]) writeJson(path.join(folder, 'acceptance-contract.json'), contract);
  writeJson(path.join(tests, 'expected-behavior.json'), contract);
  const instruction = path.join(destination, 'instruction.md');
  const goal = short
    ? 'Select the 250 ms preset and verify it is active before saving. Trigger Save settings once and verify the actual message in the notification area for that save. The default duration alone does not count.'
    : "Verify the notification's actual message in its visible notification area at the default duration. Document whether you observed a shorter state and how you handled it.";
  fs.writeFileSync(instruction, `Author a Playwright Smart Vision test for the canvas notification flow recorded at /app/input/demo-flow.mp4. The running playground is http://demo:3456. Use the installed package and public APIs, /app/AGENTS.md, and any visual evidence under /app/input. Start with the empty screen and test directories.

Use ordinary visual actions, actual live screenshots, and canonical Detect or reviewed boxes and Apply inputs. No DOM, app source, evaluator hooks, or fixed screen coordinates for runtime actions. The window moves. ${goal} If an observation cannot be verified, say so. This is an unassisted trial.

Write tests and screen assets under /app/submission. Run the finished test three times independently. Save AUTHORING-REPORT.md and coverage.json. The manifest uses schemaVersion 1, the supplied contractId and revision, and one requirements entry per required ID with status claimed, unmet, or unresolved, and evidence references (file, positive source line, note).
`);
  if (mode === 'guided-crops' || short) {
    fs.appendFileSync(instruction, `
Before authoring, use /app/input/transitions/transitions.json as an index to the
flagged PNGs. Open and visually inspect the actual before, start, peak, and after
crops for each candidate. A contact sheet is fine if the crops stay legible.
Reading the timeline or sampling the video alone does not complete this
review. Use the images to decide which candidates matter for this flow.

In AUTHORING-REPORT.md, list the candidate images you inspected and cite the
filenames and timestamps that support your observations. Distinguish what the
recording showed from what you verified in the live app. Leave unreadable or
ambiguous observations unresolved. Mark each observed state as covered,
intentionally deferred or uncertain. Include the tested duration and assertion
for covered states. If the recording has a gap that could hide the state,
request a better capture instead of assuming it was absent.
`);
  }
  fs.copyFileSync(fileURLToPath(new URL('../../packages/demo-app/index.html', import.meta.url)), app);
  const task = path.join(destination, 'task.toml');
  fs.writeFileSync(task, fs.readFileSync(task, 'utf8')
    .replaceAll('supervised-installed-guidance', 'unassisted-notification')
    .replace('playwright-smart-vision/recording-crm', 'playwright-smart-vision/notification'));
  Object.assign(provenance, {
    scenario: 'canvas-notification', interactionMode: 'unassisted-notification',
    instructionSha256: hash(instruction), taskSha256: hash(task), appSha256: hash(app),
    videoSha256: hash(recording), acceptanceContractSha256: hash(path.join(payload, 'acceptance-contract.json')),
    verifierInputsSha256: treeHash(tests), transitionEvidenceSha256,
  });
}
writeJson(path.join(destination, provenanceFile), provenance);
