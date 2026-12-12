import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { treeHash } from '../recovery/fingerprint.mjs';
import { submissionHash } from '../recording/transition-submission.mjs';

const [normal, missing, wrong, duplicate] = process.argv.slice(2);
assert(normal && missing && wrong && duplicate,
  'Usage: grade.mjs <normal-trial> <missing-trial> <wrong-trial> <duplicate-trial>');
const read = (trial, relative) => JSON.parse(fs.readFileSync(path.join(trial, relative), 'utf8'));
const baseline = read(normal, 'artifacts/provenance.json');
const frozen = submissionHash(path.join(normal, 'artifacts/submission'));
const runs = [];
function failures(suiteList) {
  return suiteList.flatMap(suite => [
    ...(suite.specs ?? []).flatMap(spec => spec.tests.flatMap(test => test.results
      .filter(result => result.status !== 'passed')
      .map(result => ({ title: spec.title, status: result.status,
        messages: (result.errors ?? []).map(error => error.message?.replace(/\x1b\[[0-9;]*m/g, '')).filter(Boolean) })))),
    ...failures(suite.suites ?? []),
  ]);
}
for (const [mode, trial] of Object.entries({ normal, missing, wrong, duplicate })) {
  const provenance = read(trial, 'artifacts/provenance.json');
  if (mode !== 'normal') {
    assert.equal(provenance.control, mode);
    assert.equal(provenance.normalAppSha256, baseline.appSha256);
    for (const key of ['videoSha256', 'libraryCommit', 'tarballSha256', 'consumerLockSha256', 'acceptanceContractSha256', 'instructionSha256', 'transitionEvidenceSha256']) {
      assert.equal(provenance[key], baseline[key]);
    }
    assert.equal(provenance.frozenSubmissionSha256, frozen);
    assert.equal(read(trial, 'verifier/submission-identity.json').submissionSha256, frozen);
    assert.equal(treeHash(path.join(trial, 'artifacts/submission')), frozen);
  }
  const evaluation = read(trial, 'verifier/evaluation.json');
  runs.push({ mode, trialId: read(trial, 'result.json').id, appSha256: provenance.appSha256,
    validAssets: !evaluation.errors.length && evaluation.screens.length > 0 &&
      evaluation.screens.every(screen => screen.valid && screen.roundtrip),
    sourceFlags: evaluation.sourceFlags,
    errors: evaluation.errors,
    runs: evaluation.executions.map(run => ({ ...run,
      failures: failures(read(trial, `verifier/run-${run.run}.json`).suites ?? []) })),
  });
}
const author = read(normal, 'result.json');
const modelInfo = author.agent_info?.model_info;
const model = modelInfo?.provider && modelInfo?.name
  ? `${modelInfo.provider}/${modelInfo.name}`
  : author.config?.agent?.model_name;
const cliVersion = author.agent_info?.version;
console.log(JSON.stringify({ model, cliVersion, videoSha256: baseline.videoSha256,
  transitionEvidenceSha256: baseline.transitionEvidenceSha256, libraryCommit: baseline.libraryCommit,
  tarballSha256: baseline.tarballSha256, frozenSubmissionSha256: frozen, runs }, null, 2));
