// Derive a focused, paired consumer exercise without modifying historical inputs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { faults, mutateSkill, packageName } from './guidance/faults.mjs';
import { treeHash } from './recovery/fingerprint.mjs';
import { withPreparationLock, reserveDestination } from './recovery/preparation-lock.mjs';
const repo = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const [baseArg, seedArg, destinationArg] = process.argv.slice(2);
if (!baseArg || !seedArg || !destinationArg) throw new Error('Usage: prepare-stale-guidance.mjs <paired-base> <seed-trial> <new-destination>');
const base = fs.realpathSync(baseArg), seed = fs.realpathSync(seedArg), destination = path.resolve(destinationArg);
const generated = path.join(repo, 'benchmarks/.prepared');
if (path.dirname(destination) !== generated || fs.realpathSync(generated) !== generated || !fs.lstatSync(generated).isDirectory()) throw new Error('Destination must be a new child of canonical benchmarks/.prepared');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const seedScreens = path.join(seed, 'artifacts/submission/screens');
withPreparationLock(repo, () => {
  reserveDestination(destination);
  const scratch = path.join(destination, '.package'); fs.mkdirSync(scratch);
  execFileSync('tar', ['-xzf', path.join(base, 'plain/environment/payload/packages/library.tgz'), '-C', scratch]);
  const source = path.join(scratch, 'package');
  const originalSkill = fs.readFileSync(path.join(source, 'skills/psv-test-writing/SKILL.md'), 'utf8');
  fs.writeFileSync(path.join(source, 'skills/psv-test-writing/SKILL.md'), mutateSkill(originalSkill, Object.keys(faults)));
  const packed = JSON.parse(execFileSync('npm', ['pack', source, '--ignore-scripts', '--json', '--pack-destination', scratch], { encoding: 'utf8' }))[0];
  const tarball = path.join(scratch, packed.filename);
  const contract = {
    schemaVersion: 1, id: 'crm-guidance-focused-v1', revision: 1,
    intent: 'Write a focused visual test using supplied authored screens: launch CRM, enter Ada, and verify selected contact changes from email to phone.',
    approval: 'supervisor-proposed; pending Cedrick review',
    required: [
      { id: 'open-customers', observation: 'Open CRM from the desktop, then open a new customer form.' },
      { id: 'ada-name', observation: 'Enter first name Ada and assert the field value Ada.' },
      { id: 'ada-contact', observation: 'Assert initial selected contact email, select phone, and assert the selected value phone. A visible menu option alone is insufficient.' },
    ], optional: [], outOfScope: [{ id: 'full-flow', reason: 'Saving, VIN lookup, backend persistence, maintenance changes and fresh screen creation are outside this focused exercise.' }],
    evidenceRules: ['Write submission/coverage.json with schemaVersion:1, contractId, revision and requirements:[{id,status:claimed|unmet|unresolved,evidence:[{file,line,note}]}]. Evidence paths are relative to submission.', 'A passing execution does not establish coverage approval.'],
  };
  const instruction = `Write a focused Playwright Smart Vision test against the live canvas CRM at http://demo:3456/. Follow /app/acceptance-contract.json. The recording /app/input/demo-flow.mp4 is context; only the contract subset is required.

Three existing authored screens are supplied under submission/screens: desktop, customers and new-customer. You are starting with no tests. Use the installed PSV README, public types and relevant skills through /app/AGENTS.md. Preserve that guidance route and package files. You may adjust canonical screen authoring if necessary; preserve normal Apply compatibility. Do not access demo source, DOM internals, page.evaluate, hidden app hooks or fixed runtime screen coordinates. Use visual evidence and public PSV APIs.

Create submission/tests and run the suite against the live app. Write submission/AUTHORING-REPORT.md explaining choices, uncertainties and validation, submission/coverage.json as required by the contract, and submission/guidance-evidence.json identifying the installed version, skills actually read and any guidance/API contradictions encountered. These files should be saved early and updated as you work. Ask product questions through node /app/ask-user.mjs with {"question":"..."} JSON on stdin; do not invent answers. A user proxy can clarify intent but will not implement the test for you.
`;
  const reviewer = { schemaVersion: 1, experiment: 'stale-guidance-001', base, seedTrial: JSON.parse(fs.readFileSync(path.join(seed, 'result.json'))).id, seedScreensSha256: treeHash(seedScreens), faults, casesCombinedForAgent: true, contract, modes: [] };
  for (const mode of ['plain', 'intent']) {
    const task = path.join(destination, mode); fs.cpSync(path.join(base, mode), task, { recursive: true });
    const payload = path.join(task, 'environment/payload');
    fs.copyFileSync(tarball, path.join(payload, 'packages/library.tgz'));
    // A same-name/version file dependency may reuse the old lockfile's cached
    // artifact. Give each immutable input its own path, then verify actual bytes.
    const artifactName = `library-${hash(tarball).slice(0, 16)}.tgz`;
    fs.copyFileSync(tarball, path.join(payload, 'packages', artifactName));
    const manifestPath = path.join(payload, 'package.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath));
    manifest.dependencies[packageName] = `file:packages/${artifactName}`;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    fs.rmSync(path.join(payload, 'node_modules'), { recursive: true, force: true });
    execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: payload, stdio: 'inherit' });
    assert.equal(fs.readFileSync(path.join(payload, 'node_modules', ...packageName.split('/'), 'skills/psv-test-writing/SKILL.md'), 'utf8'), mutateSkill(originalSkill, Object.keys(faults)), 'Installed consumer must contain the injected skill, not an npm-cached baseline');
    const installedHash = treeHash(path.join(payload, 'node_modules', ...packageName.split('/')));
    const skillHashes = Object.fromEntries(['psv-authoring', 'psv-debugging', 'psv-test-writing'].map(n => [n, hash(path.join(payload, 'node_modules', ...packageName.split('/'), 'skills', n, 'SKILL.md'))]));
    fs.rmSync(path.join(payload, 'node_modules'), { recursive: true });
    fs.rmSync(path.join(payload, 'submission'), { recursive: true, force: true });
    for (const name of ['desktop', 'customers', 'new-customer']) fs.cpSync(path.join(seedScreens, name), path.join(payload, 'submission/screens', name), { recursive: true });
    fs.mkdirSync(path.join(payload, 'submission/tests'));
    for (const file of [path.join(task, 'acceptance-contract.json'), path.join(task, 'tests/acceptance-contract.json'), path.join(payload, 'acceptance-contract.json')]) fs.writeFileSync(file, JSON.stringify(contract, null, 2) + '\n');
    fs.writeFileSync(path.join(task, 'tests/expected-behavior.json'), JSON.stringify(contract, null, 2) + '\n');
    fs.writeFileSync(path.join(task, 'instruction.md'), instruction);
    const toml = path.join(task, 'task.toml'); fs.writeFileSync(toml, fs.readFileSync(toml, 'utf8').replace('timeout_sec = 900', 'timeout_sec = 600').replaceAll('supervised-installed-guidance', 'supervised-focused-guidance'));
    const provenance = JSON.parse(fs.readFileSync(path.join(payload, 'provenance.json')));
    Object.assign(provenance, { interactionMode: 'supervised-focused-guidance', tarballSha256: hash(path.join(payload, 'packages/library.tgz')), installedLibrarySha256: installedHash, skillHashes, instructionSha256: hash(path.join(task, 'instruction.md')), taskSha256: hash(toml), consumerLockSha256: hash(path.join(payload, 'package-lock.json')), acceptanceContractSha256: hash(path.join(payload, 'acceptance-contract.json')), verifierInputsSha256: treeHash(path.join(task, 'tests')), seedScreensSha256: treeHash(path.join(payload, 'submission/screens')) });
    fs.writeFileSync(path.join(payload, 'provenance.json'), JSON.stringify(provenance, null, 2) + '\n');
    fs.writeFileSync(path.join(payload, 'guidance-manifest.json'), JSON.stringify({ mode, intentVersion: '0.5.7', skillHashes, tarballSha256: provenance.tarballSha256, installedPackageVersion: provenance.packageVersion }, null, 2) + '\n');
    reviewer.modes.push({ mode, tarballSha256: provenance.tarballSha256, skillHashes, seedScreensSha256: provenance.seedScreensSha256, consumerLockSha256: provenance.consumerLockSha256 });
  }
  for (const key of ['tarballSha256', 'skillHashes', 'seedScreensSha256', 'consumerLockSha256']) assert.deepEqual(reviewer.modes[0][key], reviewer.modes[1][key], `Paired input mismatch: ${key}`);
  fs.writeFileSync(path.join(destination, 'reviewer-manifest.json'), JSON.stringify(reviewer, null, 2) + '\n');
  fs.rmSync(scratch, { recursive: true });
  console.log(JSON.stringify(reviewer, null, 2));
});
