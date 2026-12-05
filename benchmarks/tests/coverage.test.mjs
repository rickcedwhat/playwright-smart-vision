import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectCoverage } from '../recording-crm/tests/coverage.mjs';
test('green claims remain unapproved; missing, duplicate, unsafe and incomplete claims are explicit',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-coverage-'));
  try {
    fs.writeFileSync(path.join(root,'test.mjs'),'assert actual value\n');
    const contract={schemaVersion:1,id:'crm',revision:1,required:[{id:'phone'},{id:'save'}],optional:[],outOfScope:[{id:'persistence'}]};
    const manifest={schemaVersion:1,contractId:'crm',revision:1,requirements:contract.required.map(({id})=>({id,status:'claimed',evidence:[{file:'test.mjs',line:1,note:'assertion'}]}))};
    const good=inspectCoverage(contract,manifest,root);
    assert.equal(good.claimsComplete,true);assert.equal(good.coverageAccepted,false);assert.equal(good.humanApproval,'pending');
    manifest.requirements.pop();assert.equal(inspectCoverage(contract,manifest,root).claimsComplete,false);
    manifest.requirements.push({...manifest.requirements[0]});assert.match(inspectCoverage(contract,manifest,root).errors.join(),/duplicate/);
    manifest.requirements[0].evidence[0].file='../outside';assert.equal(inspectCoverage(contract,manifest,root).claimsComplete,false);
    assert.equal(inspectCoverage(contract,undefined,root).requirements[0].claimedStatus,'unresolved');
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});
