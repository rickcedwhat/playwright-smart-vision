import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { treeHash } from '../recovery/fingerprint.mjs';

const dirs = process.argv.slice(2);
assert.equal(dirs.length, 4, 'Usage: grade-transition-trial.mjs <recording-only trial> <its control> <with-transitions trial> <its control>');
const read = (directory, relative) => JSON.parse(fs.readFileSync(path.join(directory, relative), 'utf8'));
const keys = ['libraryCommit', 'videoSha256', 'tarballSha256', 'instructionSha256',
  'acceptanceContractSha256', 'consumerLockSha256', 'taskSha256', 'verifierInputsSha256'];
const provenance = dirs.map(dir => read(dir, 'artifacts/provenance.json'));
for (const key of keys) {
  assert(provenance[0][key], `Missing ${key}`);
  assert(provenance.every(entry => entry[key] === provenance[0][key]), `Different ${key} across trials`);
}
assert.equal(provenance[0].appSha256, provenance[2].appSha256);
assert.equal(provenance[1].appSha256, provenance[3].appSha256);
assert.notEqual(provenance[0].appSha256, provenance[1].appSha256);

function failures(report) {
  const result = [];
  function visit(suite) {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        for (const run of test.results) {
          if (run.status !== 'passed') result.push({
            title: spec.title, status: run.status,
            messages: (run.errors ?? []).map(error => error.message?.replace(/\x1b\[[0-9;]*m/g, '')).filter(Boolean),
          });
        }
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  }
  for (const suite of report.suites) visit(suite);
  return result;
}

function summarize(directory) {
  const evaluation = read(directory, 'verifier/evaluation.json');
  const validAssets = evaluation.screens.length > 0 && !evaluation.errors.length &&
    evaluation.screens.every(screen => screen.valid && screen.roundtrip);
  const runs = evaluation.executions.map(run => ({
    ...run, failures: failures(read(directory, `verifier/run-${run.run}.json`)),
  }));
  return {
    trialId: read(directory, 'result.json').id, validAssets, runs,
    coverageClaimsComplete: evaluation.acceptance?.claimsComplete ?? false,
    sourceFlags: evaluation.sourceFlags,
  };
}

const arms = ['recording-only', 'with-transitions'].map((arm, index) => {
  const normal = index * 2;
  const control = normal + 1;
  assert.equal(provenance[control].normalAppSha256, provenance[normal].appSha256);
  assert.equal(provenance[control].control, 'missing-saving-appearance');
  assert.equal(provenance[control].frozenSubmissionSha256, treeHash(path.join(dirs[normal], 'artifacts/submission')));
  return { arm, normal: summarize(dirs[normal]), missingSaving: summarize(dirs[control]) };
});
console.log(JSON.stringify({
  schemaVersion: 1,
  provenance: Object.fromEntries(keys.map(key => [key, provenance[0][key]])),
  normalAppSha256: provenance[0].appSha256,
  controlAppSha256: provenance[1].appSha256,
  arms,
  note: 'Attribute failures to the expected visual assertion by reviewing the source and error, independently of the exit code.',
}, null, 2));
