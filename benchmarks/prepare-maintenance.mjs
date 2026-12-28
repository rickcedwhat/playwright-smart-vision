import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validatePreparedInputs } from './negative-controls.mjs';
import { checkReplayGuidance, requireReview } from './creation-gate.mjs';
import { crmControl } from './recording/crm-control.mjs';
import { includeSubmissionEntry, submissionHash } from './recording/transition-submission.mjs';
import { treeHash } from './recovery/fingerprint.mjs';

const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const [prepared, trial, output, mode, baseline, reviewFile] = process.argv.slice(2);
if (!prepared || !trial || !output || !['baseline', 'maintenance', 'standard', 'alternate', 'regression', 'missing'].includes(mode)) {
  throw new Error('Usage: prepare-maintenance.mjs <creation-task> <creation-or-maintenance-trial> <new-task> <mode> [baseline-trial review.json]');
}
const repo = fs.realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const root = path.join(repo, 'benchmarks/.prepared');
fs.mkdirSync(root, { recursive: true });
const destination = path.resolve(output);
if (fs.realpathSync(root) !== root || path.dirname(destination) !== root) {
  throw new Error('Output must be a new task directly under benchmarks/.prepared.');
}
const preparedRoot = fs.realpathSync(prepared);
if (destination.startsWith(preparedRoot + path.sep) || destination.startsWith(fs.realpathSync(trial) + path.sep)) {
  throw new Error('Output must be outside the frozen inputs.');
}
treeHash(preparedRoot); // Reject symlinks before copying and rewriting any files.
const preparedProvenance = JSON.parse(fs.readFileSync(path.join(preparedRoot, 'environment/payload/provenance.json')));
const trialProvenance = JSON.parse(fs.readFileSync(path.join(trial, 'artifacts/provenance.json')));
validatePreparedInputs(preparedRoot, preparedProvenance);
// These modes start from the original frozen task. Later controls replay a
// maintenance trial whose task, instructions and app have deliberately changed.
if (mode === 'baseline' || mode === 'maintenance') {
  if (!isDeepStrictEqual(preparedProvenance, trialProvenance)) {
    throw new Error('Use the exact creation task recorded by the seed trial, including its instructions and guidance.');
  }
  const guidance = path.join(preparedRoot, 'environment/payload/AGENTS.md');
  if ((preparedProvenance.guidanceSha256 || fs.existsSync(guidance)) &&
      sha(guidance) !== preparedProvenance.guidanceSha256) {
    throw new Error('Prepared input bytes changed: guidanceSha256');
  }
} else if (trialProvenance.creationGate) {
  const gate = trialProvenance.creationGate;
  checkReplayGuidance(trialProvenance, path.join(trial, 'artifacts'), gate);
  checkReplayGuidance(preparedProvenance, path.join(preparedRoot, 'environment/payload'), gate);
  if (preparedProvenance.taskSha256 !== gate.creationTaskSha256) {
    throw new Error('Replay must use the reviewed creation task configuration.');
  }
}
if (mode === 'maintenance') {
  const agentContract = fs.readFileSync(path.join(preparedRoot, 'environment/payload/acceptance-contract.json'));
  const verifierContract = fs.readFileSync(path.join(preparedRoot, 'tests/acceptance-contract.json'));
  if (!agentContract.equals(verifierContract)) {
    throw new Error('Maintenance agent and verifier must use the same acceptance contract.');
  }
}
const identityKeys = ['libraryCommit', preparedProvenance.tarballSha256 ? 'tarballSha256' : 'libraryDistributionSha256',
  'videoSha256', 'acceptanceContractSha256', 'verifierInputsSha256', 'consumerLockSha256'];
if (mode === 'baseline' || mode === 'maintenance') identityKeys.push('appSha256');
for (const key of identityKeys) {
  if (!preparedProvenance[key] || trialProvenance[key] !== preparedProvenance[key]) {
    throw new Error(`Seed and prepared task disagree on ${key}.`);
  }
}
const evaluation = JSON.parse(fs.readFileSync(path.join(trial, 'verifier/evaluation.json')));
if (['baseline', 'maintenance'].includes(mode) && (!evaluation.automatedChecksPassed || !evaluation.acceptance.claimsComplete)) {
  throw new Error('The seed must have passing independent executions and complete coverage claims.');
}
const submission = path.join(trial, 'artifacts/submission');
const seedHash = submissionHash(submission);
const creationGate = mode === 'maintenance' ? requireReview(trial, baseline, reviewFile, seedHash, preparedRoot)
  : trialProvenance.creationGate;
if (mode === 'maintenance' && destination.startsWith(fs.realpathSync(baseline) + path.sep)) {
  throw new Error('Output must be outside the frozen baseline.');
}
fs.mkdirSync(destination);
fs.cpSync(preparedRoot, destination, { recursive: true });
const payload = path.join(destination, 'environment/payload');
fs.rmSync(path.join(payload, 'submission'), { recursive: true, force: true });
fs.cpSync(submission, path.join(payload, 'submission'), {
  recursive: true,
  filter: includeSubmissionEntry,
});
if (treeHash(path.join(payload, 'submission')) !== seedHash) throw new Error('Staged submission differs from the seed.');
const demo = path.join(destination, 'environment/demo/index.html');
let html = fs.readFileSync(demo, 'utf8');
function replaceOnce(before, after) {
  if (html.split(before).length !== 2) throw new Error(`Expected one demo occurrence: ${before}`);
  html = html.replace(before, () => after);
}
if (mode !== 'baseline') {
  // The alternate theme is also accessible to the maintenance agent as a
  // second supported URL so it can acquire real pixels for the variant.
  replaceOnce("'+ New Customer'", "'+ Add Customer'");
  replaceOnce("buttonText = 'Saving...';", "buttonText = (new URLSearchParams(location.search).has('alternate') || " +
    String(mode === 'alternate') + ") ? 'Saving now' : 'Saving...';");
  if (mode === 'maintenance' || mode === 'regression') {
    replaceOnce("email: 'john@example.com'", "email: 'john@example.test'");
  }
  if (mode === 'missing') html = crmControl(html, 'missing').html;
  fs.writeFileSync(demo, html);
}
const instruction = path.join(destination, 'instruction.md');
if (mode === 'maintenance') {
  for (const filename of ['AUTHORING-REPORT.md', 'coverage.json', 'questions']) {
    const previous = path.join(payload, 'submission', filename);
    if (filename === 'coverage.json' && fs.existsSync(previous)) {
      fs.copyFileSync(previous, path.join(payload, 'baseline-coverage.json'));
    }
    fs.rmSync(previous, { recursive: true, force: true });
  }
  const contract = JSON.parse(fs.readFileSync(path.join(destination, 'tests/acceptance-contract.json')));
  const manifest = {
    schemaVersion: 1,
    contractId: contract.id,
    revision: contract.revision,
    requirements: contract.required.map(({ id }) => ({ id, status: 'unresolved', evidence: [] })),
  };
  fs.writeFileSync(path.join(payload, 'submission/coverage.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.copyFileSync(path.join(destination, 'tests/coverage.mjs'), path.join(payload, 'coverage.mjs'));
  fs.copyFileSync(path.join(repo, 'benchmarks/recovery/check-coverage.mjs'), path.join(payload, 'check-coverage.mjs'));
  fs.writeFileSync(instruction, `Maintain the supplied full CRM visual suite and canonical screen assets against http://demo:3456/. Run the suite to inspect current failures. The supplied acceptance contract remains authoritative.
 
Product context: the New Customer button was permanently renamed to Add Customer. The alternate deployment at http://demo:3456/?alternate=1 legitimately shows Saving now while the standard deployment shows Saving.... Both must satisfy the same loading assertion. Use actual canvas captures and keep canonical definitions regenerable through Apply.
 
Investigate any other failure and ask for product context if expected behavior is uncertain. Run node /app/ask-user.mjs with a JSON question on stdin and record the response. Preserve assertions and expected business values. Use the public package and screenshot evidence only. Use named visual actions or scoped text locators. Do not click coordinates, including positions calculated from a live match. Do not inspect the DOM, including canvas boundaries. Do not inspect demo source or use app internals. Leave reproducible failures visible and explain them.
 
Save submission/AUTHORING-REPORT.md with observed failures, questions, asset decisions and run results. Update the starter submission/coverage.json in place. Use claimed only for observations verified in this maintenance run, unmet for observed failures, and unresolved for checks that could not run. Evidence paths are relative to submission and each reference needs a positive source line and a note. Use /app/baseline-coverage.json only as historical context. Run node /app/check-coverage.mjs before submission and fix any reported schema or reference errors. A valid manifest can include unmet or unresolved observations. Preserve working checks and keep screenshots or traces for review.
`);
}
const toml = path.join(destination, 'task.toml');
let task = fs.readFileSync(toml, 'utf8').replaceAll(/supervised-(?:creation|installed-guidance)/g, 'crm-maintenance');
if (mode === 'alternate') {
  task = task.replace('PSV_INTERACTION_MODE = "crm-maintenance"', 'PSV_INTERACTION_MODE = "crm-maintenance", CRM_DEPLOYMENT = "alternate"');
}
fs.writeFileSync(toml, task);
const provenance = path.join(payload, 'provenance.json');
fs.writeFileSync(provenance, JSON.stringify({
  ...JSON.parse(fs.readFileSync(provenance, 'utf8')),
  interactionMode: 'crm-maintenance', maintenanceMode: mode, creationGate,
  creationTaskSha256: preparedProvenance.taskSha256,
  seedSubmissionSha256: seedHash, appSha256: sha(demo),
  taskSha256: sha(toml), instructionSha256: sha(instruction),
}, null, 2) + '\n');
