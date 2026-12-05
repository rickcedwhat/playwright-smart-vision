import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectCoverage } from '../recording-crm/tests/coverage.mjs';
test('green claims remain unapproved; missing, duplicate, unsafe and incomplete claims are explicit',()=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'psv-coverage-'));
  const root=path.join(base,'submission');fs.mkdirSync(root);
  fs.writeFileSync(path.join(base,'outside'),'actual outside evidence');
  try {
    fs.writeFileSync(path.join(root,'test.mjs'),'assert actual value\n');
    const contract={schemaVersion:1,id:'crm',revision:1,required:[{id:'phone'},{id:'save'}],optional:[],outOfScope:[{id:'persistence'}]};
    const manifest={schemaVersion:1,contractId:'crm',revision:1,requirements:contract.required.map(({id})=>({id,status:'claimed',evidence:[{file:'test.mjs',line:1,note:'assertion'}]}))};
    const good=inspectCoverage(contract,manifest,root);
    assert.equal(good.claimsComplete,true);assert.equal(good.coverageAccepted,false);assert.equal(good.humanApproval,'pending');
    const missing=structuredClone(manifest);missing.requirements.pop();assert.equal(inspectCoverage(contract,missing,root).claimsComplete,false);
    const duplicate=structuredClone(manifest);duplicate.requirements.push(structuredClone(duplicate.requirements[0]));assert.match(inspectCoverage(contract,duplicate,root).errors.join(),/duplicate/);
    const unsafe=structuredClone(manifest);unsafe.requirements[0].evidence[0].file='../outside';
    const rejected=inspectCoverage(contract,unsafe,root);assert.equal(rejected.claimsComplete,false);
    assert.deepEqual(rejected.requirements[0].referenceIssues,['Evidence escapes submission']);
    assert.equal(inspectCoverage(contract,undefined,root).requirements[0].claimedStatus,'unresolved');
  } finally {fs.rmSync(base,{recursive:true,force:true});}
});
