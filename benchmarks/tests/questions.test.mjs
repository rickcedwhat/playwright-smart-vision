import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
const tool = fileURLToPath(new URL('../recovery/ask-user.mjs', import.meta.url));

async function ask(root, timeout = 3000) {
  const child = spawn(process.execPath, [tool, JSON.stringify({question:'Should the test preserve the loading assertion?',context:'The saved flow shows Saving.'})], { env:{...process.env,PSV_QUESTION_DIR:root,PSV_QUESTION_TIMEOUT_MS:String(timeout)}, stdio:['ignore','pipe','pipe'] });
  let stdout='',stderr='';child.stdout.on('data',c=>stdout+=c);child.stderr.on('data',c=>stderr+=c);
  const finished = new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>resolve({code,stdout,stderr}));});
  const deadline=Date.now()+2000;
  while(Date.now()<deadline){const files=fs.readdirSync(root).filter(f=>f.endsWith('.question.json'));if(files.length)return {question:JSON.parse(fs.readFileSync(path.join(root,files[0]))),finished};await delay(10);}
  child.kill();throw new Error('Question was not recorded');
}

test('a supervisor answer is returned and both sides remain reviewable', async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-question-'));
  try {
    const {question,finished}=await ask(root);
    fs.writeFileSync(path.join(root,question.id+'.answer.json'),JSON.stringify({questionId:question.id,answer:'Yes. Assert the observed loading state.',respondent:'supervising user proxy'}));
    const response=await finished;assert.equal(response.code,0);assert.equal(JSON.parse(response.stdout).status,'answered');assert.equal(fs.readdirSync(root).length,2);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});
test('an unanswered question does not become approval', async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-question-'));
  try {const {finished}=await ask(root,100);const response=await finished;assert.equal(response.code,2);assert.equal(JSON.parse(response.stdout).status,'unanswered');assert.equal(fs.readdirSync(root).filter(f=>f.endsWith('.answer.json')).length,0);}
  finally {fs.rmSync(root,{recursive:true,force:true});}
});
test('an answer for another question is rejected', async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-question-'));
  try {const {question,finished}=await ask(root);fs.writeFileSync(path.join(root,question.id+'.answer.json'),JSON.stringify({questionId:'other',answer:'Not this question'}));const response=await finished;assert.equal(response.code,1);assert.match(response.stderr,/mismatched/);}
  finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('an incomplete answer copy is retried rather than treated as approval or failure', async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-question-'));
  try {
    const {question,finished}=await ask(root);const file=path.join(root,question.id+'.answer.json');
    fs.writeFileSync(file,'{');await delay(350);
    fs.writeFileSync(file,JSON.stringify({questionId:question.id,answer:'Preserve the loading assertion.',respondent:'supervising user proxy'}));
    const response=await finished;assert.equal(response.code,0);assert.equal(JSON.parse(response.stdout).status,'answered');
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});
