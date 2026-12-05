import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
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
    fs.copyFileSync(fileURLToPath(new URL('../recovery/fingerprint.mjs',import.meta.url)),path.join(root,'benchmarks/recovery/fingerprint.mjs'));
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
