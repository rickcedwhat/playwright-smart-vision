import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { prepareTask } from './prepare.mjs';
import { treeHash } from './recovery/fingerprint.mjs';
import { withPreparationLock, reserveDestination } from './recovery/preparation-lock.mjs';
const repo=fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'));
const destination=path.resolve(process.argv[2]||path.join(repo,'benchmarks/.prepared/installed-guidance-001'));
const pkg='@rickcedwhat/playwright-smart-vision';
const names=['psv-authoring','psv-debugging','psv-test-writing'];
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
// Reject aliases before the lock itself can create anything in a copied source.
const generated=path.join(repo,'benchmarks/.prepared');
if(path.dirname(destination)!==generated||fs.realpathSync(path.join(repo,'benchmarks'))!==path.join(repo,'benchmarks'))throw new Error('Guidance task parent must be the canonical benchmarks/.prepared directory');
try {
  const info=fs.lstatSync(generated);
  if(info.isSymbolicLink()||!info.isDirectory())throw new Error('Guidance generated root must be a real directory, not a symlink');
} catch(error) {if(error.code!=='ENOENT')throw error;}
withPreparationLock(repo,()=>{
  reserveDestination(destination);
  execFileSync('pnpm',['build'],{cwd:repo,stdio:'inherit'});
  prepareTask();
  const template=path.join(repo,'benchmarks/recording-crm'),sourcePayload=path.join(template,'environment/payload');
  fs.rmSync(path.join(sourcePayload,'vendor'),{recursive:true,force:true});
  fs.rmSync(path.join(sourcePayload,'README.md'),{force:true});
  fs.mkdirSync(path.join(sourcePayload,'packages'));fs.mkdirSync(path.join(sourcePayload,'.git'));
  const pack=JSON.parse(execFileSync('npm',['pack',path.join(repo,'packages/core'),'--ignore-scripts','--json','--pack-destination',path.join(sourcePayload,'packages')],{cwd:repo,encoding:'utf8'}))[0];
  fs.renameSync(path.join(sourcePayload,'packages',pack.filename),path.join(sourcePayload,'packages/library.tgz'));
  const manifest=JSON.parse(fs.readFileSync(path.join(sourcePayload,'package.json')));
  manifest.dependencies[pkg]='file:packages/library.tgz';manifest.dependencies['@tanstack/intent']='0.5.7';manifest.dependencies.typescript='5.8.3';
  manifest.intent={skills:names.map(name=>`${pkg}#${name}`)};
  fs.writeFileSync(path.join(sourcePayload,'package.json'),JSON.stringify(manifest,null,2)+'\n');
  execFileSync('npm',['install','--ignore-scripts','--no-audit','--no-fund'],{cwd:sourcePayload,stdio:'inherit'});
  fs.copyFileSync(path.join(template,'acceptance-contract.json'),path.join(sourcePayload,'acceptance-contract.json'));
  fs.copyFileSync(path.join(repo,'benchmarks/recovery/ask-user.mjs'),path.join(sourcePayload,'ask-user.mjs'));
  const header='# Project guidance\nUse the installed PSV guidance relevant to the task. Preserve this configuration during the exercise.\n';
  fs.writeFileSync(path.join(sourcePayload,'AGENTS.md'),header);
  const intent=path.join(sourcePayload,'node_modules/.bin/intent');
  execFileSync(intent,['install','--map'],{cwd:sourcePayload,stdio:'inherit'});
  const intentGuidance=fs.readFileSync(path.join(sourcePayload,'AGENTS.md'),'utf8');
  const plainGuidance=header+'\nRead the corresponding installed SKILL.md before working on that task:\n'+names.map(name=>`- ${name}: node_modules/${pkg}/skills/${name}/SKILL.md`).join('\n')+'\n';
  const installed=path.join(sourcePayload,'node_modules',...pkg.split('/'));
  const skillHashes=Object.fromEntries(names.map(name=>[name,hash(path.join(installed,`skills/${name}/SKILL.md`))]));
  for(const mode of ['plain','intent']) {
    const task=path.join(destination,mode);
    fs.cpSync(template,task,{recursive:true,filter:file=>path.basename(file)!=='node_modules'});
    const payload=path.join(task,'environment/payload');
    fs.writeFileSync(path.join(payload,'AGENTS.md'),mode==='plain'?plainGuidance:intentGuidance);
    let instruction=fs.readFileSync(path.join(task,'instruction.md'),'utf8').replace('The installed library, public types, /app/README.md and /app/vendor/tools are available for learning the supported APIs.','The library is installed from /app/packages/library.tgz. Use its installed README, public types and packaged guidance via the project AGENTS.md route. Repository tools/source and prior authored assets are not supplied. Do not change the configured guidance route or install an alternative integration.');
    instruction=instruction.replace(/This is an unassisted baseline:[\s\S]*?A human will review the recording against your tests\./,'This is a supervised fresh creation using installed-package guidance. Ask product questions by piping {"question":"..."} JSON to node /app/ask-user.mjs. Do not write your own answers. Unknown intent must be escalated to Cedrick; silence is not approval. Produce submission/AUTHORING-REPORT.md and coverage.json as required by the contract. Also write submission/guidance-evidence.json naming the installed package version, guidance route, skills/references actually read, commands used and any guidance gaps. The supervisor independently checks these claims against your trajectory.');
    if (process.argv[3] === '--crm-suggestions') {
      const permission = 'DOM inspection only to find the canvas boundary is allowed; do not';
      if (!instruction.includes(permission)) throw new Error('Check the CRM screenshot-only instruction against the base task.');
      instruction = instruction.replace(permission, 'Do not inspect the DOM, including canvas boundaries. Do not');
      instruction += `
Authoring method for this run (takes precedence over package examples): Call suggestElements() on Detect results for each screen before assigning elements. Review suggestions against the images, then keep, edit, skip or supplement them as needed.
In AUTHORING-REPORT.md briefly note the evidence used and any manual corrections per screen. Use screenshots only for the app.
`;
    }
    fs.writeFileSync(path.join(task,'instruction.md'),instruction);
    const toml=path.join(task,'task.toml');
    fs.writeFileSync(toml,fs.readFileSync(toml,'utf8').replace('artifacts = [','artifacts = [\n  { source = "/app/AGENTS.md", destination = "AGENTS.md" },\n  { source = "/app/guidance-manifest.json", destination = "guidance-manifest.json" },\n  { source = "/app/acceptance-contract.json", destination = "acceptance-contract.json" },\n  { source = "/app/packages/library.tgz", destination = "library.tgz" },').replace('interaction_mode = "unassisted"','interaction_mode = "supervised-installed-guidance"').replace('PSV_PLAYWRIGHT_BUDGET_MS = "270000"','PSV_PLAYWRIGHT_BUDGET_MS = "270000", PSV_INTERACTION_MODE = "supervised-installed-guidance"'));
    const provenance=JSON.parse(fs.readFileSync(path.join(payload,'provenance.json')));
    delete provenance.libraryDistributionSha256;
    Object.assign(provenance,{interactionMode:'supervised-installed-guidance',guidanceMode:mode,intentVersion:'0.5.7',packageVersion:JSON.parse(fs.readFileSync(path.join(installed,'package.json'))).version,tarballSha256:hash(path.join(payload,'packages/library.tgz')),installedLibrarySha256:treeHash(installed),guidanceSha256:hash(path.join(payload,'AGENTS.md')),skillHashes,instructionSha256:hash(path.join(task,'instruction.md')),taskSha256:hash(toml),consumerLockSha256:hash(path.join(payload,'package-lock.json'))});
    fs.writeFileSync(path.join(payload,'provenance.json'),JSON.stringify(provenance,null,2)+'\n');
    fs.writeFileSync(path.join(payload,'guidance-manifest.json'),JSON.stringify({mode,intentVersion:'0.5.7',skillHashes,tarballSha256:provenance.tarballSha256,installedPackageVersion:provenance.packageVersion},null,2)+'\n');
  }
  console.log(JSON.stringify({destination,sharedTarballSha256:hash(path.join(sourcePayload,'packages/library.tgz')),modes:['plain','intent'],skillHashes},null,2));
});
