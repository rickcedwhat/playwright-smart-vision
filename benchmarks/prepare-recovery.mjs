import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { treeHash } from './recovery/fingerprint.mjs';
import { withPreparationLock, reserveDestination } from './recovery/preparation-lock.mjs';
import { prepareTask } from './prepare.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.argv[2]) throw new Error('Usage: node benchmarks/prepare-recovery.mjs <frozen-trial> [new-task-directory] [feedback-file]');
const baseline = fs.realpathSync(path.resolve(process.argv[2]));
function canonicalNewPath(input) {
  let existing = path.resolve(input);const suffix = [];
  while (!fs.existsSync(existing)) { suffix.unshift(path.basename(existing));existing = path.dirname(existing); }
  return path.join(fs.realpathSync(existing), ...suffix);
}
const destination = canonicalNewPath(process.argv[3] || path.join(repo, 'benchmarks/.prepared/guided-recovery-001'));
const feedback = path.resolve(process.argv[4] || path.join(repo, 'benchmarks/recovery/save-state-feedback.md'));
const relativeDestination = path.relative(baseline, destination);
if (!relativeDestination || (!relativeDestination.startsWith('..'+path.sep) && relativeDestination !== '..' && !path.isAbsolute(relativeDestination))) throw new Error('Recovery destination must be outside the frozen baseline.');
if (fs.existsSync(destination)) throw new Error('Recovery destination must not already exist; preserve earlier attempts.');
const submission = path.join(baseline, 'artifacts/submission');
const result = JSON.parse(fs.readFileSync(path.join(baseline, 'result.json')));
const original = JSON.parse(fs.readFileSync(path.join(baseline, 'artifacts/provenance.json')));
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const git = args => execFileSync('git', args, { cwd: repo, encoding:'utf8' }).trim();
if (git(['status','--porcelain','--untracked-files=all','--','packages/core','pnpm-lock.yaml'])) throw new Error('Core source or dependency lockfile is dirty; use an isolated clean checkout.');
if (!/^[a-f0-9]{40}$/.test(original.libraryCommit)) throw new Error('Baseline library commit is invalid.');
if (git(['rev-parse', original.libraryCommit+':packages/core']) !== git(['rev-parse','HEAD:packages/core'])) throw new Error('Library source changed; this would not be a controlled guided recovery.');
withPreparationLock(repo, () => {
  reserveDestination(destination);
  execFileSync('pnpm', ['--filter','@rickcedwhat/playwright-smart-vision','build'], { cwd:repo,stdio:'inherit' });
  const before = treeHash(submission);
  prepareTask();
  const template = path.join(repo, 'benchmarks/recording-crm');
  const current = JSON.parse(fs.readFileSync(path.join(template, 'environment/payload/provenance.json')));
  if (current.videoSha256 !== original.videoSha256 || current.appSha256 !== original.appSha256) throw new Error('Recovery must use the same recording and app as the failed baseline.');
  fs.cpSync(template, destination, { recursive: true });
  const payload = path.join(destination, 'environment/payload');
  fs.rmSync(path.join(payload, 'submission'), { recursive: true });
  fs.cpSync(submission, path.join(payload, 'submission'), { recursive: true, filter: file => !['test-results','playwright-report'].includes(path.basename(file)) });
  fs.copyFileSync(path.join(baseline, 'artifacts/consumer-package-lock.json'), path.join(payload, 'package-lock.json'));
  fs.copyFileSync(path.join(repo, 'benchmarks/recovery/ask-user.mjs'), path.join(payload, 'ask-user.mjs'));
  fs.copyFileSync(feedback, path.join(payload, 'USER-FEEDBACK.md'));
  const taskFile = path.join(destination, 'task.toml');
  let task = fs.readFileSync(taskFile, 'utf8').replace('playwright-smart-vision/recording-crm"','playwright-smart-vision/recording-crm-guided-recovery"').replace('starting with an empty template library.', 'repairing a frozen failed submission with logged user guidance.').replace('interaction_mode = "unassisted"','interaction_mode = "assisted"').replace('PSV_PLAYWRIGHT_BUDGET_MS = "270000"','PSV_PLAYWRIGHT_BUDGET_MS = "270000", PSV_INTERACTION_MODE = "assisted"');
  task = task.replace('artifacts = [', 'artifacts = [\n  { source = "/app/USER-FEEDBACK.md", destination = "USER-FEEDBACK.md" },\n  { source = "/app/recovery-contract.json", destination = "recovery-contract.json" },');
  fs.writeFileSync(taskFile, task);
  const instructionFile = path.join(destination, 'instruction.md');
  let instruction = fs.readFileSync(instructionFile, 'utf8').replace('starting with an empty template library','repairing the supplied failed baseline').replace('starting with empty screens/ and tests/','using the supplied failed screens/ and tests/');
  instruction = instruction.replace(/This is an unassisted baseline:[\s\S]*?A human will review the recording against your tests\./, 'This is an assisted recovery. Follow /app/USER-FEEDBACK.md, including its deadline, progressive report and user-question protocol. A human will review the completed recording coverage.');
  fs.writeFileSync(instructionFile, instruction+'\n\n'+fs.readFileSync(feedback,'utf8'));
  const provenance = { ...current, interactionMode:'assisted', contextMode:'fresh-context-from-frozen-artifacts', baselineTrialId:result.id, baselineTrialName:result.trial_name, baselineSubmissionSha256:before, initialFeedbackSha256:hash(feedback), instructionSha256:hash(instructionFile), taskSha256:hash(taskFile), consumerLockSha256:hash(path.join(payload,'package-lock.json')), questionToolSha256:hash(path.join(payload,'ask-user.mjs')), libraryDistributionSha256:treeHash(path.join(payload,'vendor/core/dist')) };
  fs.writeFileSync(path.join(payload,'provenance.json'), JSON.stringify(provenance,null,2)+'\n');
  fs.writeFileSync(path.join(destination,'recovery-contract.json'), JSON.stringify({ baseline, baselineSubmissionSha256:before, baselineResultSha256:hash(path.join(baseline,'result.json')), baselineEvaluationSha256:hash(path.join(baseline,'verifier/evaluation.json')), provenance },null,2)+'\n');
  fs.copyFileSync(path.join(destination, 'recovery-contract.json'), path.join(payload, 'recovery-contract.json'));
  if (treeHash(submission) !== before) throw new Error('Frozen baseline changed during preparation.');
  console.log(JSON.stringify({ destination, baselineUnchanged:true, provenance },null,2));

});
