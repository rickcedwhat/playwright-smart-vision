// Explicit fault injection, separate from the pristine installed-package smoke.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { faults, mutateSkill, packageName, skillNames } from '../benchmarks/guidance/faults.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'psv-stale-guidance-'));
const output = process.argv[2];
const run = (command, args, cwd = work) => {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  if (r.error || r.signal || r.status === null) throw r.error || new Error(`${command}: ${r.signal}`);
  return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
};
const must = r => { assert.equal(r.exitCode, 0, r.stdout + r.stderr); return r.stdout; };
try {
  const packOutput = JSON.parse(must(run('npm', ['pack', path.join(root, 'packages/core'), '--ignore-scripts', '--json', '--pack-destination', work])));
  const packed = Array.isArray(packOutput) ? packOutput[0] : packOutput[packageName];
  fs.mkdirSync(path.join(work, '.git'));
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ private: true, type: 'module', dependencies: { [packageName]: `file:./${packed.filename}`, '@playwright/test': '1.63.0', '@tanstack/intent': '0.5.7', typescript: '5.8.3' }, intent: { skills: skillNames.map(n => `${packageName}#${n}`) } }));
  must(run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund']));
  const installed = path.join(work, 'node_modules', ...packageName.split('/'));
  const pristine = path.join(work, 'pristine'); fs.cpSync(installed, pristine, { recursive: true });
  const intent = path.join(work, 'node_modules/.bin/intent');
  const results = [];
  for (const id of ['current', ...Object.keys(faults)]) {
    const source = path.join(work, id); fs.cpSync(pristine, source, { recursive: true });
    const skill = path.join(source, 'skills/psv-test-writing/SKILL.md');
    const text = mutateSkill(fs.readFileSync(skill, 'utf8'), id === 'current' ? [] : [id]); fs.writeFileSync(skill, text);
    // Plain reading and Intent loading receive identical bytes for each case.
    fs.writeFileSync(path.join(installed, 'skills/psv-test-writing/SKILL.md'), text);
    const plainRead = fs.readFileSync(path.join(installed, 'skills/psv-test-writing/SKILL.md'), 'utf8');
    assert.equal(plainRead, text);
    const load = run(intent, ['load', `${packageName}#psv-test-writing`]); must(load);
    const validate = run(intent, ['maintainer', 'validate', path.join(source, 'skills'), '--check']);
    const stale = run(intent, ['maintainer', 'stale', source, '--check']);
    const examples = [...text.matchAll(/```ts\n([\s\S]*?)```/g)].map(m => m[1]);
    const typechecks = examples.map((example, index) => {
      const file = path.join(source, `example-${index}.ts`); fs.writeFileSync(file, example);
      return run(path.join(work, 'node_modules/.bin/tsc'), ['--noEmit', '--strict', '--skipLibCheck', '--target', 'ES2022', '--module', 'NodeNext', file]);
    });
    const declaredVersion = text.match(/library_version: "([^"]+)"/)[1];
    const runtimeVersion = JSON.parse(fs.readFileSync(path.join(source, 'package.json'))).version;
    assert.equal(validate.exitCode, id === 'unsupported-api' ? 1 : 0, `${id}: unexpected Intent example validation`);
    assert.equal(stale.exitCode, id === 'version-drift' ? 1 : 0, `${id}: unexpected Intent version check`);
    assert.equal(typechecks.some(r => r.exitCode !== 0), id === 'unsupported-api', `${id}: unexpected standalone TypeScript result`);
    if (id === 'unsupported-api') {
      assert(typechecks.some(r => r.stdout.includes('clearAndTypeLegacy')), 'Type failure must identify the injected API');
      assert((validate.stdout + validate.stderr).includes('clearAndTypeLegacy'), 'Intent failure must identify the injected API');
    }
    if (id === 'version-drift') assert(stale.stdout.includes('version drift (0.3.0'), 'Stale failure must identify the injected version');
    results.push({ id, description: faults[id]?.description || 'Unmodified current guidance.', plainRead: 'loaded', explicitVersionComparison: { declaredVersion, runtimeVersion, mismatch: declaredVersion !== runtimeVersion }, intentLoad: { ...load, faultStillPresent: id !== 'current' && load.stdout.includes(faults[id].after.split('\n')[0]) }, intentValidate: validate, intentStale: stale, sharedTypechecks: typechecks });
  }
  const result = { schemaVersion: 1, intentVersion: '0.5.7', packageVersion: JSON.parse(fs.readFileSync(path.join(installed, 'package.json'))).version, cases: results };
  // Keep diagnostics portable; temporary paths do not identify a reusable fixture.
  const serialized = JSON.stringify(result, null, 2).split(work).join('<consumer>') + '\n';
  if (output) fs.writeFileSync(output, serialized);
  console.log(JSON.stringify({ intentVersion: result.intentVersion, cases: results.map(c => ({ id: c.id, intentLoad: c.intentLoad.exitCode, intentValidate: c.intentValidate.exitCode, intentStale: c.intentStale.exitCode, standaloneTypes: c.sharedTypechecks.map(t => t.exitCode), explicitVersionMismatch: c.explicitVersionComparison.mismatch })) }, null, 2));
} finally { fs.rmSync(work, { recursive: true, force: true }); }
