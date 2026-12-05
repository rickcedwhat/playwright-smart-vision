import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { treeHash } from '../recovery/fingerprint.mjs';

test('baseline fingerprint detects changed output without modifying it',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-fingerprint-'));
  try {fs.writeFileSync(path.join(root,'test.js'),'original');const before=treeHash(root);assert.equal(fs.readFileSync(path.join(root,'test.js'),'utf8'),'original');fs.writeFileSync(path.join(root,'test.js'),'changed');assert.notEqual(treeHash(root),before);}
  finally {fs.rmSync(root,{recursive:true,force:true});}
});
test('recovery destination cannot be placed inside the frozen baseline',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-recovery-'));
  try {fs.writeFileSync(path.join(root,'sentinel'),'unchanged');const dest=path.join(root,'recovery');const script=fileURLToPath(new URL('../prepare-recovery.mjs',import.meta.url));const result=spawnSync(process.execPath,[script,root,dest],{encoding:'utf8'});assert.notEqual(result.status,0);assert.match(result.stderr,/outside the frozen baseline/);assert.equal(fs.existsSync(dest),false);assert.equal(fs.readFileSync(path.join(root,'sentinel'),'utf8'),'unchanged');}
  finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('a symlink alias cannot put recovery output inside the frozen baseline',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-recovery-alias-'));
  try {
    const baseline=path.join(root,'baseline');fs.mkdirSync(baseline);fs.writeFileSync(path.join(baseline,'sentinel'),'unchanged');
    const alias=path.join(root,'alias');fs.symlinkSync(baseline,alias,'dir');
    const script=fileURLToPath(new URL('../prepare-recovery.mjs',import.meta.url));
    const result=spawnSync(process.execPath,[script,baseline,path.join(alias,'recovery')],{encoding:'utf8'});
    assert.notEqual(result.status,0);assert.match(result.stderr,/outside the frozen baseline/);assert.equal(fs.existsSync(path.join(baseline,'recovery')),false);assert.equal(fs.readFileSync(path.join(baseline,'sentinel'),'utf8'),'unchanged');
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('dirty core source is rejected before preparing a recovery',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-recovery-dirty-'));
  try {
    fs.mkdirSync(path.join(root,'benchmarks/recovery'),{recursive:true});fs.mkdirSync(path.join(root,'packages/core'),{recursive:true});
    const script=path.join(root,'benchmarks/prepare-recovery.mjs');
    fs.copyFileSync(fileURLToPath(new URL('../prepare-recovery.mjs',import.meta.url)),script);
    for (const file of ['recovery/fingerprint.mjs','recovery/preparation-lock.mjs','prepare.mjs']) fs.copyFileSync(fileURLToPath(new URL('../'+file,import.meta.url)),path.join(root,'benchmarks',file));
    fs.writeFileSync(path.join(root,'packages/core/index.ts'),'original');
    for(const args of [['init','-q'],['add','packages/core/index.ts'],['-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','fixture']]){
      const git=spawnSync('git',args,{cwd:root,encoding:'utf8'});assert.equal(git.status,0,git.stderr);
    }
    fs.writeFileSync(path.join(root,'packages/core/index.ts'),'dirty source');
    const baseline=path.join(root,'baseline');fs.mkdirSync(path.join(baseline,'artifacts/submission'),{recursive:true});
    fs.writeFileSync(path.join(baseline,'result.json'),'{}');fs.writeFileSync(path.join(baseline,'artifacts/provenance.json'),'{}');
    const dest=path.join(root,'output');const result=spawnSync(process.execPath,[script,baseline,dest],{encoding:'utf8'});
    assert.notEqual(result.status,0);assert.match(result.stderr,/Core source or dependency lockfile is dirty/);assert.equal(fs.existsSync(dest),false);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

import { withPreparationLock } from '../recovery/preparation-lock.mjs';

function runNode(code) {
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--input-type=module','-e',code]);
    let stdout='',stderr='';child.stdout.on('data',c=>stdout+=c);child.stderr.on('data',c=>stderr+=c);
    child.on('error',reject);child.on('close',status=>resolve({status,stdout,stderr}));
  });
}

test('another preparation cannot enter the shared generation phase',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-preparation-lock-'));
  try {
    const module=new URL('../recovery/preparation-lock.mjs',import.meta.url).href;
    withPreparationLock(root,()=>{
      const result=spawnSync(process.execPath,['--input-type=module','-e',`import {withPreparationLock} from ${JSON.stringify(module)};withPreparationLock(${JSON.stringify(root)},()=>{throw Error('entered generation')});`],{encoding:'utf8'});
      assert.notEqual(result.status,0);assert.match(result.stderr,/Another preparation owns/);assert.doesNotMatch(result.stderr,/Error: entered generation/);
    });
    assert.throws(()=>withPreparationLock(root,()=>{throw Error('build failed')}),/build failed/);
    assert.equal(withPreparationLock(root,()=>42),42);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('simultaneous destination claims preserve exactly one owner',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-preparation-claim-'));
  try {
    const module=new URL('../recovery/preparation-lock.mjs',import.meta.url).href;const dest=path.join(root,'nested/output');
    const attempts=await Promise.all(['first','second'].map(owner=>runNode(`import fs from 'node:fs';import {reserveDestination} from ${JSON.stringify(module)};reserveDestination(${JSON.stringify(dest)});fs.writeFileSync(${JSON.stringify(path.join(dest,'owner'))},${JSON.stringify(owner)});console.log(${JSON.stringify(owner)});`)));
    assert.equal(attempts.filter(r=>r.status===0).length,1);const winner=attempts.find(r=>r.status===0).stdout.trim();
    assert.equal(fs.readFileSync(path.join(dest,'owner'),'utf8'),winner);assert.match(attempts.find(r=>r.status!==0).stderr,/EEXIST/);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('a symlink invocation still enters the preparation lock before building',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-preparation-entry-'));
  try {
    fs.mkdirSync(path.join(root,'benchmarks/recovery'),{recursive:true});
    for (const file of ['prepare.mjs','recovery/preparation-lock.mjs','recovery/fingerprint.mjs']) fs.copyFileSync(fileURLToPath(new URL('../'+file,import.meta.url)),path.join(root,'benchmarks',file));
    const alias=path.join(root,'prepare-alias.mjs');fs.symlinkSync(path.join(root,'benchmarks/prepare.mjs'),alias);
    withPreparationLock(root,()=>{
      const result=spawnSync(process.execPath,[alias],{encoding:'utf8'});
      assert.notEqual(result.status,0);assert.match(result.stderr,/Another preparation owns/);
    });
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('acceptance destination aliases cannot nest output in source inputs',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-acceptance-alias-'));
  try {
    fs.mkdirSync(path.join(root,'benchmarks/recovery'),{recursive:true});
    fs.mkdirSync(path.join(root,'benchmarks/recording-crm'),{recursive:true});
    for(const file of ['prepare-acceptance.mjs','prepare.mjs','recovery/preparation-lock.mjs','recovery/fingerprint.mjs']) fs.copyFileSync(fileURLToPath(new URL('../'+file,import.meta.url)),path.join(root,'benchmarks',file));
    for(const source of ['benchmarks/recording-crm','packages/core','packages/tools']) {
      fs.mkdirSync(path.join(root,source),{recursive:true});
      const alias=path.join(root,'source-alias');fs.symlinkSync(path.join(root,source),alias);
      for(const destination of [path.join(root,source,'nested'),path.join(alias,'nested')]) {
        const result=spawnSync(process.execPath,[path.join(root,'benchmarks/prepare-acceptance.mjs'),destination],{encoding:'utf8'});
        assert.notEqual(result.status,0);assert.match(result.stderr,/outside source inputs/);
        assert.equal(fs.existsSync(path.join(root,source,'nested')),false);
      }
      fs.unlinkSync(alias);
    }
    withPreparationLock(root,()=>{
      const result=spawnSync(process.execPath,[path.join(root,'benchmarks/prepare-acceptance.mjs')],{encoding:'utf8'});
      assert.match(result.stderr,/Another preparation owns/); // Default destination passed the source guard.
    });
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});


test('guidance preparation rejects generated-root aliases before taking a writer lock',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-guidance-alias-'));
  try {
    fs.mkdirSync(path.join(root,'benchmarks/recovery'),{recursive:true});
    for(const file of ['prepare-guidance.mjs','prepare.mjs','recovery/preparation-lock.mjs','recovery/fingerprint.mjs'])fs.copyFileSync(fileURLToPath(new URL('../'+file,import.meta.url)),path.join(root,'benchmarks',file));
    const generated=path.join(root,'benchmarks/.prepared');
    for(const target of ['packages/tools','packages/core/skills']) {
      const source=path.join(root,target);fs.mkdirSync(source,{recursive:true});fs.symlinkSync(source,generated);
      const result=spawnSync(process.execPath,[path.join(root,'benchmarks/prepare-guidance.mjs')],{encoding:'utf8'});
      assert.notEqual(result.status,0);assert.match(result.stderr,/generated root must be a real directory/);
      assert.deepEqual(fs.readdirSync(source),[]);fs.unlinkSync(generated);
    }
    withPreparationLock(root,()=>{
      const result=spawnSync(process.execPath,[path.join(root,'benchmarks/prepare-guidance.mjs')],{encoding:'utf8'});
      assert.match(result.stderr,/Another preparation owns/);
    });
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});
