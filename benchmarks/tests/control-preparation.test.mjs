import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { treeHash } from '../recovery/fingerprint.mjs';
import { withPreparationLock } from '../recovery/preparation-lock.mjs';

async function fixture(supervised = false, packed = false, maintenanceMode) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-control-preparation-'));
  const write=(relative,text)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);return file;};
  for(const relative of ['negative-controls.mjs','recovery/preparation-lock.mjs','recovery/fingerprint.mjs']) {
    const target=path.join(root,'benchmarks',relative);fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(new URL('../'+relative,import.meta.url),target);
  }
  let task=fs.readFileSync(new URL('../recording-crm/task.toml',import.meta.url),'utf8');
  if (supervised) {
    const mode = maintenanceMode ?? 'supervised-creation';
    task = task.replace('interaction_mode = "unassisted"', `interaction_mode = "${mode}"`)
      .replace('PSV_PLAYWRIGHT_BUDGET_MS = "270000"', `PSV_PLAYWRIGHT_BUDGET_MS = "270000", PSV_INTERACTION_MODE = "${mode}"`);
  }
  const app = maintenanceMode ? fs.readFileSync(new URL('../../packages/demo-app/index.html', import.meta.url)) : 'app';
  const files={taskSha256:write('task/task.toml',task),instructionSha256:write('task/instruction.md','recorded intent'),videoSha256:write('task/environment/payload/input/demo-flow.mp4','recording'),appSha256:write('task/environment/demo/index.html',app),acceptanceContractSha256:write('task/environment/payload/acceptance-contract.json','{}'),consumerLockSha256:write('task/environment/payload/package-lock.json','{}')};
  if(packed)files.tarballSha256=write('task/environment/payload/packages/library.tgz','packed library bytes');
  else write('task/environment/payload/vendor/core/dist/index.js','export {};');
  write('task/tests/verify.mjs','// verifier');
  const provenance={libraryCommit:'a'.repeat(40),...(!packed&&{libraryDistributionSha256:treeHash(path.join(root,'task/environment/payload/vendor/core/dist'))}),verifierInputsSha256:treeHash(path.join(root,'task/tests'))};
  for(const [key,file] of Object.entries(files))provenance[key]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  write('task/environment/payload/provenance.json',JSON.stringify(provenance));
  write('trial/artifacts/provenance.json',JSON.stringify(provenance));write('trial/artifacts/consumer-package-lock.json','{}');write('trial/result.json',JSON.stringify({id:'frozen-trial'}));
  const source=write('trial/artifacts/submission/tests/flow.mjs','choose phone; assert phone;');
  const {prepareControl}=await import(pathToFileURL(path.join(root,'benchmarks/negative-controls.mjs')).href);
  const control={id:'wrong-choice',requirementId:'contact',description:'Choose email, retain expected phone',errorIncludes:['expected phone'],patches:[{file:'tests/flow.mjs',before:'choose phone',after:'choose email'}]};
  return {root,source,prepare:()=>prepareControl(path.join(root,'task'),path.join(root,'trial'),path.join(root,'diagnostic'),control)};
}

for(const [supervised,packed] of [[false,false],[true,false],[true,true]])test(`prepared ${supervised?'supervised':'standard'} ${packed?'tarball':'directory'} controls have matching diagnostic modes and preserve input`,async()=>{
  const f=await fixture(supervised,packed);
  try {
    const before=treeHash(path.join(f.root,'trial/artifacts/submission'));f.prepare();
    const parsed=spawnSync('python3',['-c','import json,tomllib,sys; print(json.dumps(tomllib.load(open(sys.argv[1],"rb"))))',path.join(f.root,'diagnostic/task.toml')],{encoding:'utf8'});
    assert.equal(parsed.status,0,parsed.stderr);const task=JSON.parse(parsed.stdout);
    assert.equal(task.verifier.env.PSV_INTERACTION_MODE,'diagnostic-replay');assert.equal(task.verifier.env.PSV_PLAYWRIGHT_BUDGET_MS,'270000');assert.equal(task.metadata.interaction_mode,'diagnostic-replay');
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.root,'diagnostic/environment/payload/provenance.json'))).interactionMode,'diagnostic-replay');
    assert.equal(fs.readFileSync(path.join(f.root,'diagnostic/environment/payload/submission/tests/flow.mjs'),'utf8'),'choose email; assert phone;');
    assert.equal(treeHash(path.join(f.root,'trial/artifacts/submission')),before);
  } finally {fs.rmSync(f.root,{recursive:true,force:true});}
});

test('control preparation refuses an active writer and releases its own lock after failure',async()=>{
  const f=await fixture();
  try {
    withPreparationLock(f.root,()=>assert.throws(f.prepare,/Another preparation owns/));
    assert.equal(fs.existsSync(path.join(f.root,'diagnostic')),false);assert.equal(fs.readFileSync(f.source,'utf8'),'choose phone; assert phone;');
    f.prepare();assert.equal(fs.existsSync(path.join(f.root,'benchmarks/.prepared/preparation.lock')),false);
  } finally {fs.rmSync(f.root,{recursive:true,force:true});}
});

test('a symlinked submission root is rejected before any frozen source can be patched',async()=>{
  const f=await fixture();
  try {
    const submission=path.join(f.root,'trial/artifacts/submission'),original=path.join(f.root,'trial/artifacts/original-submission');
    fs.renameSync(submission,original);fs.symlinkSync(original,submission);
    assert.throws(f.prepare,/root must not be a symlink/);
    assert.equal(fs.readFileSync(path.join(original,'tests/flow.mjs'),'utf8'),'choose phone; assert phone;');
    assert.equal(fs.existsSync(path.join(f.root,'diagnostic')),false);assert.equal(fs.existsSync(path.join(f.root,'benchmarks/.prepared/preparation.lock')),false);
  } finally {fs.rmSync(f.root,{recursive:true,force:true});}
});


test('changed tarball bytes reject preparation before frozen output is copied',async()=>{
  const f=await fixture(true,true);
  try {
    fs.writeFileSync(path.join(f.root,'task/environment/payload/packages/library.tgz'),'different package');
    assert.throws(f.prepare,/Prepared input bytes changed: tarballSha256/);
    assert.equal(fs.existsSync(path.join(f.root,'diagnostic')),false);
    assert.equal(fs.readFileSync(f.source,'utf8'),'choose phone; assert phone;');
  } finally {fs.rmSync(f.root,{recursive:true,force:true});}
});

for (const mode of ['supervised-creation', 'supervised-installed-guidance']) {
  test(`CRM maintenance matches the staged seed and labels ${mode} replays`, async () => {
    const { root } = await fixture(true, true, mode);
    try {
      for (const file of ['prepare-maintenance.mjs', 'recording/transition-submission.mjs', 'recording/crm-control.mjs']) {
        const target = path.join(root, 'benchmarks', file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(new URL('../' + file, import.meta.url), target);
      }
      const trial = path.join(root, 'trial');
      const source = path.join(trial, 'artifacts/submission');
      const expected = treeHash(source);
      for (const dir of ['playwright-report', 'test-results']) {
        fs.mkdirSync(path.join(source, dir));
        fs.writeFileSync(path.join(source, dir, 'log'), 'generated output');
      }
      fs.mkdirSync(path.join(trial, 'verifier'));
      fs.writeFileSync(path.join(trial, 'verifier/evaluation.json'), JSON.stringify({
        automatedChecksPassed: true, acceptance: { claimsComplete: true },
      }));
      const destination = path.join(fs.realpathSync(root), 'benchmarks/.prepared/baseline');
      const run = spawnSync(process.execPath, ['benchmarks/prepare-maintenance.mjs', 'task', 'trial', destination, 'baseline'],
        { cwd: root, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      const payload = path.join(destination, 'environment/payload');
      assert.equal(treeHash(path.join(payload, 'submission')), expected);
      assert.equal(JSON.parse(fs.readFileSync(path.join(payload, 'provenance.json'))).seedSubmissionSha256, expected);
      const task = fs.readFileSync(path.join(destination, 'task.toml'), 'utf8');
      assert.match(task, /interaction_mode = "crm-maintenance"/);
      assert.match(task, /PSV_INTERACTION_MODE = "crm-maintenance"/);
      assert.ok(fs.existsSync(path.join(source, 'test-results/log')));
      const missing = path.join(path.dirname(destination), 'missing');
      const control = spawnSync(process.execPath, ['benchmarks/prepare-maintenance.mjs', 'task', 'trial', missing, 'missing'],
        { cwd: root, encoding: 'utf8' });
      assert.equal(control.status, 0, control.stderr);
      const html = fs.readFileSync(path.join(missing, 'environment/demo/index.html'), 'utf8');
      assert.match(html, /\+ Add Customer/);
      assert.match(html, /email: 'john@example\.com'/);
      assert.doesNotMatch(html, /if \(isSaving\) \{\s*\/\/ Loading state/);
      assert.equal(treeHash(path.join(missing, 'environment/payload/submission')), expected);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
}
