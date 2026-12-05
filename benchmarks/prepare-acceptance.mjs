import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { prepareTask } from './prepare.mjs';
import { withPreparationLock, reserveDestination } from './recovery/preparation-lock.mjs';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let destination = path.resolve(process.argv[2] || path.join(repo,'benchmarks/.prepared/acceptance-creation-001'));
let ancestor=destination;const suffix=[];
while(!fs.existsSync(ancestor)){suffix.unshift(path.basename(ancestor));ancestor=path.dirname(ancestor);}
destination=path.join(fs.realpathSync(ancestor),...suffix);
for(const source of [path.join(repo,'benchmarks/recording-crm'),path.join(repo,'packages/core'),path.join(repo,'packages/tools')]) {
  if(destination===source||destination.startsWith(source+path.sep)) throw new Error('Acceptance destination must be outside source inputs');
}
withPreparationLock(repo, () => {
  reserveDestination(destination);
  execFileSync('pnpm',['--filter','@rickcedwhat/playwright-smart-vision','build'],{cwd:repo,stdio:'inherit'});
  prepareTask();
  fs.cpSync(path.join(repo,'benchmarks/recording-crm'),destination,{recursive:true});
  const payload=path.join(destination,'environment/payload');
  fs.copyFileSync(path.join(repo,'benchmarks/recovery/ask-user.mjs'),path.join(payload,'ask-user.mjs'));
  fs.copyFileSync(path.join(repo,'benchmarks/recording-crm/acceptance-contract.json'),path.join(payload,'acceptance-contract.json'));
  const instruction=path.join(destination,'instruction.md');
  let text=fs.readFileSync(instruction,'utf8').replace(/This is an unassisted baseline:[\s\S]*?A human will review the recording against your tests\./,'This is a supervised fresh creation, starting from empty assets. Read /app/acceptance-contract.json for observable required, optional and out-of-scope checks. Write coverage.json as specified there. The supervising agent acts as user; ask product questions by piping {"question":"..."} JSON to node /app/ask-user.mjs. Do not write your own answers. Unknown intent must be escalated to Cedrick; no answer is not approval. Keep a progressive AUTHORING-REPORT.md and record unmet or unresolved requirements honestly.');
  fs.writeFileSync(instruction,text);
  const task=path.join(destination,'task.toml');
  fs.writeFileSync(task,fs.readFileSync(task,'utf8').replace('artifacts = [','artifacts = [\n  { source = "/app/acceptance-contract.json", destination = "acceptance-contract.json" },').replace('interaction_mode = "unassisted"','interaction_mode = "supervised-creation"').replace('PSV_PLAYWRIGHT_BUDGET_MS = "270000"','PSV_PLAYWRIGHT_BUDGET_MS = "270000", PSV_INTERACTION_MODE = "supervised-creation"'));
  const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const provenance=JSON.parse(fs.readFileSync(path.join(payload,'provenance.json')));
  Object.assign(provenance,{interactionMode:'supervised-creation',acceptanceContractSha256:hash(path.join(payload,'acceptance-contract.json')),instructionSha256:hash(instruction),taskSha256:hash(task)});
  fs.writeFileSync(path.join(payload,'provenance.json'),JSON.stringify(provenance,null,2)+'\n');
  console.log(destination);
});
