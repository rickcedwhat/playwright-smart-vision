import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { assessControl } from '../negative-controls.mjs';

const dirs = process.argv.slice(2);
const modes = ['baseline', 'baseline', 'moved', 'appearance', 'regression'];
assert.equal(dirs.length, modes.length,
  'Usage: grade-maintenance.mjs <seed baseline> <maintained baseline> <moved> <appearance> <regression>');
const read = (dir, file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
const trials = dirs.map((dir, index) => {
  const provenance = read(dir, 'artifacts/provenance.json');
  assert.equal(provenance.maintenanceMode, modes[index]);
  assert.equal(provenance.appSha256, provenance.scenarioSha256[modes[index]]);
  return { provenance, evaluation: read(dir, 'verifier/evaluation.json') };
});
const seed = trials[0].provenance;
assert.equal(seed.replaySubmissionSha256, null, 'The first baseline must use the frozen submission.');
for (const { provenance } of trials.slice(1)) {
  for (const key of ['libraryCommit', 'seedSubmissionSha256', 'tarballSha256',
    'consumerLockSha256', 'acceptanceContractSha256', 'scenarioSha256']) {
    assert(seed[key], `Missing ${key}`);
    assert.deepEqual(provenance[key], seed[key], key);
  }
  assert(trials[1].provenance.replaySubmissionSha256);
  assert.equal(provenance.replaySubmissionSha256, trials[1].provenance.replaySubmissionSha256);
}
const regression = assessControl(trials[4].evaluation,
  [1, 2, 3].map(run => read(dirs[4], `verifier/run-${run}.json`)), {
    id: 'inventory-stock-regression',
    requirementId: 'item-details',
    description: 'The same LT240 item shows 0 units instead of 24 units.',
    testTitle: 'opens the filtered Label Tape details',
    errorIncludes: ['Element "units"', '24 units', 'Actual: "0 units"'],
  });
const checks = trials.slice(0, 4).map(({ evaluation }, index) => ({
  deployment: index === 0 ? 'frozen baseline' : modes[index],
  passed: evaluation.automatedChecksPassed && evaluation.executions.length === 3,
  coverageClaimsComplete: evaluation.acceptance.claimsComplete,
  executions: evaluation.executions,
}));
console.log(JSON.stringify({ libraryCommit: seed.libraryCommit, tarballSha256: seed.tarballSha256,
  seedSubmissionSha256: seed.seedSubmissionSha256, checks, regression }, null, 2));
if (!checks.every(check => check.passed && check.coverageClaimsComplete) || !regression.rejectedAsExpected) process.exitCode = 1;
