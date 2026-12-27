import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { reserveDestination, withPreparationLock } from './recovery/preparation-lock.mjs';
import { treeHash } from './recovery/fingerprint.mjs';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hash=text=>crypto.createHash('sha256').update(text).digest('hex');
function inside(root,relative) {
  if (typeof relative!=='string'||path.isAbsolute(relative)) throw new Error('Expected a relative submission path');
  const file=path.resolve(root,relative),base=fs.realpathSync(root);
  if (!fs.realpathSync(file).startsWith(base+path.sep)) throw new Error('Path escapes submission');
  return file;
}
export function applyPatches(root,patches) {
  if (!Array.isArray(patches)||!patches.length) throw new Error('A control needs reviewed action/value mutations');
  const changes=[];
  // Validate the complete plan before touching any source file.
  const staged=new Map();
  for (const patch of patches) {
    const file=inside(root,patch.file);
    if (!/\.[cm]?[jt]s$/.test(file) || typeof patch.before!=='string'||!patch.before||typeof patch.after!=='string'||patch.after===patch.before) throw new Error('Invalid source patch');
    const text=staged.get(file)??fs.readFileSync(file,'utf8');
    if (text.split(patch.before).length!==2) throw new Error(`${patch.file}: before text must match exactly once`);
    const next=text.replace(patch.before,()=>patch.after);
    staged.set(file,next);
    changes.push({...patch,beforeSha256:hash(text),afterSha256:hash(next)});
  }
  for (const [file,text] of staged) fs.writeFileSync(file,text);
  return changes;
}
export function assessControl(evaluation,reports,control) {
  const runs=(evaluation.executions||[]).map((run,index)=>{
    const failures=[];let invalidResult=false;
    const walk=(suites,parent=[])=>{for(const suite of suites||[]) {
      for(const spec of suite.specs||[]) for(const test of spec.tests||[]) for(const result of test.results||[]) {
        if (!['passed','failed'].includes(result.status)) invalidResult=true;
        if(result.status==='failed') failures.push({errorCount:(result.errors||[]).length,title:[...parent,suite.title,spec.title].filter(Boolean).join(' > '),messages:(result.errors||[]).map(error=>error.message||'').join('\n').replace(/\x1b\[[0-9;]*m/g,'')});
      }
      walk(suite.suites,[...parent,suite.title]);
    }};
    walk(reports[index]?.suites);
    const intended = failures.length > 0 && !invalidResult && !(reports[index]?.errors || []).length &&
      !reports[index]?.stats?.skipped && failures.every(f => {
        // Preserve full diagnostics in the report, but grade only the terminal cause.
        const [terminal] = f.messages.split(/\r?\nEarlier observation: attempt \d+\b/, 1);
        return f.errorCount === 1 && (!control.testTitle || f.title.includes(control.testTitle)) &&
          control.errorIncludes.every(text => terminal.includes(text));
      });
    return {run:run.run,outcome:run.passed?'wrong-state-passed':run.exitCode===1&&!run.error&&intended?'rejected-as-expected':'unrelated-or-incomplete-failure',failures};
  });
  const validAssets=!(evaluation.errors||[]).length&&evaluation.screens?.length>0&&evaluation.screens.every(screen=>screen.valid&&screen.roundtrip);
  return {schemaVersion:1,controlId:control.id,requirementId:control.requirementId,mutation:control.description,
    runs,validAssets,rejectedAsExpected:validAssets&&runs.length===3&&runs.every(run=>run.outcome==='rejected-as-expected'),
    coverageAccepted:false,note:'Diagnostic replay of a frozen submission; not an independent authoring attempt or human coverage approval.'};
}
export function validatePreparedInputs(baseTask,provenance) {
  const payload=path.join(baseTask,'environment/payload');
  const files={videoSha256:path.join(payload,'input/demo-flow.mp4'),appSha256:path.join(baseTask,'environment/demo/index.html'),acceptanceContractSha256:path.join(payload,'acceptance-contract.json'),instructionSha256:path.join(baseTask,'instruction.md'),taskSha256:path.join(baseTask,'task.toml'),consumerLockSha256:path.join(payload,'package-lock.json')};
  if(provenance.tarballSha256)files.tarballSha256=path.join(payload,'packages/library.tgz');
  for(const [key,file] of Object.entries(files)) if(!provenance[key]||hash(fs.readFileSync(file))!==provenance[key])throw new Error(`Prepared input bytes changed: ${key}`);
  const trees=[['verifierInputsSha256',path.join(baseTask,'tests')]];
  if(!provenance.tarballSha256)trees.push(['libraryDistributionSha256',path.join(payload,'vendor/core/dist')]);
  for(const [key,dir] of trees) if(!provenance[key]||treeHash(dir)!==provenance[key])throw new Error(`Prepared input bytes changed: ${key}`);
}
export function prepareControl(baseTask,trial,destination,control) {
  // Share the writer lock even for canonical (rather than frozen) task inputs.
  return withPreparationLock(repo, () => prepareControlLocked(baseTask,trial,destination,control));
}
function prepareControlLocked(baseTask,trial,destination,control) {
  baseTask=fs.realpathSync(baseTask);trial=fs.realpathSync(trial);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(control.id)||!control.requirementId||!control.description||!Array.isArray(control.errorIncludes)||!control.errorIncludes.length||control.errorIncludes.some(text=>typeof text!=='string'||!text.trim())) throw new Error('Control needs id, requirementId, description and nonempty errorIncludes');
  // Resolve the existing ancestor so aliases cannot place a diagnostic inside a frozen input.
  let ancestor=path.resolve(destination);const suffix=[];
  while(!fs.existsSync(ancestor)){suffix.unshift(path.basename(ancestor));ancestor=path.dirname(ancestor);}
  destination=path.join(fs.realpathSync(ancestor),...suffix);
  for(const source of [baseTask,trial]) if(destination===source||destination.startsWith(source+path.sep)) throw new Error('Control destination must be outside frozen inputs');
  const submission=path.join(trial,'artifacts/submission');
  const before=treeHash(submission);
  const baseline=JSON.parse(fs.readFileSync(path.join(trial,'result.json')));
  const provenance=JSON.parse(fs.readFileSync(path.join(trial,'artifacts/provenance.json')));
  const prepared=JSON.parse(fs.readFileSync(path.join(baseTask,'environment/payload/provenance.json')));
  validatePreparedInputs(baseTask,prepared);
  for(const key of ['libraryCommit',prepared.tarballSha256?'tarballSha256':'libraryDistributionSha256','videoSha256','appSha256','acceptanceContractSha256','verifierInputsSha256']) if(!provenance[key]||provenance[key]!==prepared[key]) throw new Error(`Control input mismatch: ${key}`);
  reserveDestination(destination);
  fs.cpSync(baseTask,destination,{recursive:true});
  const payload=path.join(destination,'environment/payload');
  fs.rmSync(path.join(payload,'submission'),{recursive:true,force:true});
  fs.cpSync(submission,path.join(payload,'submission'),{recursive:true,filter:file=>!['test-results','playwright-report'].includes(path.basename(file))});
  const changes=applyPatches(path.join(payload,'submission'),control.patches);
  fs.copyFileSync(path.join(trial,'artifacts/consumer-package-lock.json'),path.join(payload,'package-lock.json'));
  const record={...control,changes,baselineTrialId:baseline.id,baselineSubmissionSha256:before,mutatedSubmissionSha256:treeHash(path.join(payload,'submission'))};
  fs.writeFileSync(path.join(payload,'negative-control.json'),JSON.stringify(record,null,2)+'\n');
  const task=path.join(destination,'task.toml');
  let taskText=fs.readFileSync(task,'utf8').replace('artifacts = [','artifacts = [\n  { source = "/app/negative-control.json", destination = "negative-control.json" },').replace(/interaction_mode = "[^"]+"/,'interaction_mode = "diagnostic-replay"');
  if (/PSV_INTERACTION_MODE\s*=/.test(taskText)) {
    taskText=taskText.replace(/PSV_INTERACTION_MODE\s*=\s*"[^"]*"/,'PSV_INTERACTION_MODE = "diagnostic-replay"');
  } else {
    if (!/\benv\s*=\s*\{/.test(taskText)) throw new Error('Expected an inline verifier env table for diagnostic mode');
    taskText=taskText.replace(/\benv\s*=\s*\{/, '$& PSV_INTERACTION_MODE = "diagnostic-replay",');
  }
  fs.writeFileSync(task,taskText);
  const hashFile=file=>hash(fs.readFileSync(file));
  Object.assign(prepared,{interactionMode:'diagnostic-replay',baselineTrialId:baseline.id,negativeControlId:control.id,baselineSubmissionSha256:before,taskSha256:hashFile(task),consumerLockSha256:hashFile(path.join(payload,'package-lock.json'))});
  fs.writeFileSync(path.join(payload,'provenance.json'),JSON.stringify(prepared,null,2)+'\n');
  if(treeHash(submission)!==before) throw new Error('Frozen submission changed');
  return record;
}
if(process.argv[1]&&fs.realpathSync(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [command,...args]=process.argv.slice(2);
  if(command==='prepare'&&args.length===4) {
    const [task,trial,destination,spec]=args;
    console.log(JSON.stringify(prepareControl(task,trial,destination,JSON.parse(fs.readFileSync(spec))),null,2));
  } else if(command==='grade'&&args.length===1) {
    const trial=args[0],control=JSON.parse(fs.readFileSync(path.join(trial,'artifacts/negative-control.json')));
    const evaluation=JSON.parse(fs.readFileSync(path.join(trial,'verifier/evaluation.json')));
    const reports=(evaluation.executions||[]).map(run=>{try{return JSON.parse(fs.readFileSync(path.join(trial,`verifier/run-${run.run}.json`)));}catch{return null;}});
    const result=assessControl(evaluation,reports,control);
    fs.writeFileSync(path.join(trial,'verifier/negative-control-result.json'),JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify(result,null,2));
    if(!result.rejectedAsExpected)process.exitCode=1;
  } else throw new Error('Usage: negative-controls.mjs prepare <prepared-task> <frozen-trial> <new-task> <control.json> | grade <control-trial>');
}
