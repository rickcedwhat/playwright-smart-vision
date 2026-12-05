import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyPatches, assessControl } from '../negative-controls.mjs';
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
 assert.equal(assessControl(evaluation,[report,null,report],control).rejectedAsExpected,false);
 evaluation.executions[0].passed=true;assert.equal(assessControl(evaluation,[report,report,report],control).runs[0].outcome,'wrong-state-passed');
 evaluation.executions[0].passed=false;evaluation.executions[0].error='timeout';assert.equal(assessControl(evaluation,[report,report,report],control).rejectedAsExpected,false);
});
