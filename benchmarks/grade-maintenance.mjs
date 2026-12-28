import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { blockersFor, checkReplayGuidance } from './creation-gate.mjs';
import { submissionHash } from './recording/transition-submission.mjs';
import { assessControl } from './negative-controls.mjs';

const trials = process.argv.slice(2);
if (trials.length !== 3) throw new Error('Usage: grade-maintenance.mjs <standard-trial> <alternate-trial> <regression-trial>');
const read = (trial, relative) => JSON.parse(fs.readFileSync(path.join(trial, relative), 'utf8'));
const modes = ['standard', 'alternate', 'regression'];
const evaluations = trials.map((trial, index) => {
  const provenance = read(trial, 'artifacts/provenance.json');
  if (provenance.maintenanceMode !== modes[index]) throw new Error(`Expected ${modes[index]} provenance.`);
  return { provenance, evaluation: read(trial, 'verifier/evaluation.json') };
});
const first = evaluations[0].provenance;
for (const key of ['seedSubmissionSha256', 'libraryCommit',
  first.tarballSha256 ? 'tarballSha256' : 'libraryDistributionSha256',
  'consumerLockSha256', 'verifierInputsSha256', 'acceptanceContractSha256', 'videoSha256']) {
  if (!first[key] || evaluations.some(item => item.provenance[key] !== first[key])) {
    throw new Error(`Replay inputs disagree on ${key}.`);
  }
}
if (evaluations.some(item => !isDeepStrictEqual(item.provenance.creationGate, first.creationGate))) {
  throw new Error('Replay creation reviews disagree.');
}
// Earlier diagnostics are still replayable. Only new gated trials can carry
// a reviewed creation baseline forward to a maintenance result.
let blockers = [];
if (first.creationGate) {
  for (const [index, trial] of trials.entries()) {
    const { provenance } = evaluations[index];
    checkReplayGuidance(provenance, path.join(trial, 'artifacts'), first.creationGate);
    if (provenance.creationTaskSha256 !== first.creationGate.creationTaskSha256) {
      throw new Error('Replay differs from the reviewed creation task configuration.');
    }
    const submission = path.join(trial, 'artifacts/submission');
    if (submissionHash(submission) !== first.seedSubmissionSha256) throw new Error('Changed maintenance submission.');
  }
  blockers = blockersFor(path.join(trials[0], 'artifacts/submission'));
}
const [standard, alternate, regression] = evaluations;
const diagnostic = assessControl(regression.evaluation, [1, 2, 3].map(run => read(trials[2], `verifier/run-${run}.json`)), {
  id: 'crm-maintenance-email-regression',
  requirementId: 'john-identity',
  description: 'The app displays a different email for the same John Smith record.',
  errorIncludes: ['Element "email"', 'value "john@example.com"', 'Actual: "john@example.test"'],
});
const result = {
  seedSubmissionSha256: standard.provenance.seedSubmissionSha256,
  creationGate: first.creationGate ?? null,
  blockers,
  standardPassed: standard.evaluation.automatedChecksPassed,
  alternatePassed: alternate.evaluation.automatedChecksPassed,
  diagnostic,
  coverageAccepted: false,
};
console.log(JSON.stringify(result, null, 2));
if (blockers.length || !result.standardPassed || !result.alternatePassed || !diagnostic.rejectedAsExpected) process.exitCode = 1;
