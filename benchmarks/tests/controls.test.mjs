import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyPatches, assessControl, validatePreparedInputs } from '../negative-controls.mjs';
test('patches are exact, staged atomically and confined to source',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-controls-'));
 try {
  const file=path.join(root,'flow.mjs');fs.writeFileSync(file,'choose phone; assert phone;');
  assert.throws(()=>applyPatches(root,[{file:'flow.mjs',before:'phone',after:'email'}]),/exactly once/);
  assert.throws(()=>applyPatches(root,[{file:'flow.mjs',before:'choose phone',after:'choose email'},{file:'flow.mjs',before:'absent',after:'x'}]));
  assert.equal(fs.readFileSync(file,'utf8'),'choose phone; assert phone;');
  assert.throws(()=>applyPatches(root,[{file:'../outside.mjs',before:'a',after:'b'}]));
  applyPatches(root,[{file:'flow.mjs',before:'choose phone',after:'choose email'}]);assert.equal(fs.readFileSync(file,'utf8'),'choose email; assert phone;');
 } finally {fs.rmSync(root,{recursive:true,force:true});}
});
test('only three intended assertion failures qualify; green, timeout and unrelated failures do not',()=>{
 const evaluation={errors:[],screens:[{valid:true,roundtrip:true}],executions:[1,2,3].map(run=>({run,exitCode:1,passed:false}))};
 const report={suites:[{title:'flow',specs:[{title:'CRM',tests:[{results:[{status:'failed',errors:[{message:'Expected phone. Actual email'}]}]}]}]}]};
 const control={id:'wrong-selection',requirementId:'ada-contact',description:'select email',errorIncludes:['Expected phone','Actual email']};
 assert.equal(assessControl(evaluation,[report,report,report],control).rejectedAsExpected,true);
 assert.equal(assessControl(evaluation,[{...report,errors:[{message:'global teardown failed'}]},report,report],control).rejectedAsExpected,false);
 const mixedErrors=structuredClone(report);mixedErrors.suites[0].specs[0].tests[0].results[0].errors.push({message:'teardown crashed'});
 assert.equal(assessControl(evaluation,[mixedErrors,report,report],control).rejectedAsExpected,false);
 const interrupted=structuredClone(report);interrupted.suites[0].specs[0].tests[0].results.push({status:'timedOut',errors:[]});
 assert.equal(assessControl(evaluation,[interrupted,report,report],control).rejectedAsExpected,false);
 assert.equal(assessControl(evaluation,[report,null,report],control).rejectedAsExpected,false);
 evaluation.executions[0].passed=true;assert.equal(assessControl(evaluation,[report,report,report],control).runs[0].outcome,'wrong-state-passed');
 evaluation.executions[0].passed=false;evaluation.executions[0].error='timeout';assert.equal(assessControl(evaluation,[report,report,report],control).rejectedAsExpected,false);
});

test('historical OCR evidence cannot qualify an unrelated terminal failure', () => {
  const evaluation = { errors: [], screens: [{valid:true, roundtrip:true}],
    executions: [1,2,3].map(run => ({run, exitCode:1, passed:false})) };
  const control = { errorIncludes: ['does not have value "phone"', 'Actual: "email"'] };
  const mismatch = 'Element "contact" does not have value "phone". Actual: "email"';
  const missing = 'Element "contact": live OCR anchor was not located.';
  function grade(last, earlier) {
    const message = last + '\nFinal observation: attempt 3 (+500 ms).' +
      '\nEarlier observation: attempt 1 (+100 ms). ' + earlier;
    const result = { status: 'failed', errors: [{message}] };
    const report = { suites: [{specs: [{tests: [{results: [result]}]}]}] };
    return assessControl(evaluation, [report, report, report], control);
  }
  const unrelated = grade(missing, mismatch);
  assert.equal(unrelated.rejectedAsExpected, false);
  assert.equal(unrelated.runs[0].outcome, 'unrelated-or-incomplete-failure');
  assert.ok(unrelated.runs[0].failures[0].messages.includes(mismatch));
  assert.equal(grade(mismatch, missing).rejectedAsExpected, true);
  assert.equal(grade(mismatch.replace('email', 'fax'), mismatch).rejectedAsExpected, false);
});

test('prepared bytes must match provenance before any diagnostic is copied',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-control-input-'));
 try {
  fs.mkdirSync(path.join(root,'environment/payload/input'),{recursive:true});
  fs.writeFileSync(path.join(root,'environment/payload/input/demo-flow.mp4'),'changed recording');
  assert.throws(()=>validatePreparedInputs(root,{videoSha256:'original hash'}),/bytes changed: videoSha256/);
 } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('prepared identity checks rehash every file and tree; metadata alone is insufficient',async()=>{
 const {createHash}=await import('node:crypto');
 const {treeHash}=await import('../recovery/fingerprint.mjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-input-identities-'));
 try {
  const files={videoSha256:'environment/payload/input/demo-flow.mp4',appSha256:'environment/demo/index.html',acceptanceContractSha256:'environment/payload/acceptance-contract.json',instructionSha256:'instruction.md',taskSha256:'task.toml',consumerLockSha256:'environment/payload/package-lock.json'};
  const trees={libraryDistributionSha256:'environment/payload/vendor/core/dist',verifierInputsSha256:'tests'};
  const provenance={};
  for(const [key,relative] of Object.entries(files)) {const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'original');provenance[key]=createHash('sha256').update('original').digest('hex');}
  for(const [key,relative] of Object.entries(trees)){const dir=path.join(root,relative);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'source.mjs'),'original');provenance[key]=treeHash(dir);}
  assert.doesNotThrow(()=>validatePreparedInputs(root,provenance));
  for(const [key,relative] of Object.entries(files)){const file=path.join(root,relative);fs.writeFileSync(file,'changed');assert.throws(()=>validatePreparedInputs(root,provenance),new RegExp(key));fs.writeFileSync(file,'original');}
  for(const [key,relative] of Object.entries(trees)){const file=path.join(root,relative,'source.mjs');fs.writeFileSync(file,'changed');assert.throws(()=>validatePreparedInputs(root,provenance),new RegExp(key));fs.writeFileSync(file,'original');}
 } finally {fs.rmSync(root,{recursive:true,force:true});}
});
