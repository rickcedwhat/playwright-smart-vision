import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const work=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'psv-installed-guidance-'));
const pkg='@rickcedwhat/playwright-smart-vision';
const names=['psv-authoring','psv-debugging','psv-test-writing'];
const run=(cmd,args,options={})=>execFileSync(cmd,args,{cwd:work,encoding:'utf8',maxBuffer:10*1024*1024,...options});
try {
  const packed=JSON.parse(run('npm',['pack',path.join(root,'packages/core'),'--ignore-scripts','--json','--pack-destination',work]))[0];
  const files=new Set(packed.files.map(file=>file.path));
  for(const name of names)assert(files.has(`skills/${name}/SKILL.md`));
  assert(files.has('skills/psv-authoring/references/first-pass.md'));assert(files.has('README.md'));
  fs.mkdirSync(path.join(work,'.git'));
  const manifest={private:true,type:'module',dependencies:{[pkg]:`file:./${packed.filename}`,'@playwright/test':'1.63.0','@tanstack/intent':'0.5.7',typescript:'5.8.3'},intent:{skills:names.map(name=>`${pkg}#${name}`)}};
  fs.writeFileSync(path.join(work,'package.json'),JSON.stringify(manifest,null,2));
  run('npm',['install','--ignore-scripts','--no-audit','--no-fund']);
  const installed=path.join(work,'node_modules',...pkg.split('/'));
  assert(fs.realpathSync(installed).startsWith(fs.realpathSync(work)+path.sep));
  assert(!fs.lstatSync(installed).isSymbolicLink());
  for(const name of names)assert.equal(fs.readFileSync(path.join(installed,`skills/${name}/SKILL.md`),'utf8'),fs.readFileSync(path.join(root,`packages/core/skills/${name}/SKILL.md`),'utf8'));
  fs.writeFileSync(path.join(work,'consumer.ts'),`import { createFixture, Strategies } from '${pkg}';\nimport { configure } from '${pkg}/configure';\nimport { detectScreen, applyScreen, validateScreenAuthoring, patchPartOptions } from '${pkg}/author';\nconst test = createFixture();\ntest.use({ storageRoot: './screens', actionStrategies: { fill: Strategies.Fill.clearAndType() } });\ntest('typed fixtures', async ({ page, context, browserName, screen }) => { await page.goto('/'); await context.newPage(); const browser: string = browserName; const form=screen('form',{actions:{fill:undefined}}); await form.element('month').fill('04',{strategy:Strategies.Fill.backspaceAndType({maxLength:2})}); await form.element('month').toHaveValue('04'); });\nvoid [configure, detectScreen, applyScreen, validateScreenAuthoring, patchPartOptions];\n`);
  run(path.join(work,'node_modules/.bin/tsc'),['--noEmit','--strict','--exactOptionalPropertyTypes','--skipLibCheck','--target','ES2022','--module','NodeNext','consumer.ts']);
  const intent=path.join(work,'node_modules/.bin/intent');
  const list=JSON.parse(run(intent,['list','--json']));assert.deepEqual(list.skills.map(skill=>skill.skillName).sort(),names);
  for(const name of names){const loaded=JSON.parse(run(intent,['load',`${pkg}#${name}`,'--json']));assert.equal(loaded.version,JSON.parse(fs.readFileSync(path.join(installed,'package.json'))).version);assert(fs.realpathSync(path.resolve(work,loaded.path)).startsWith(fs.realpathSync(installed)+path.sep));}
  fs.writeFileSync(path.join(work,'AGENTS.md'),'# Consumer instructions\nPreserve this existing instruction.\n');
  run(intent,['install','--map']);const first=fs.readFileSync(path.join(work,'AGENTS.md'),'utf8');
  assert(first.includes('Preserve this existing instruction.'));assert(first.includes('intent-skills:start'));run(intent,['install','--map']);assert.equal(fs.readFileSync(path.join(work,'AGENTS.md'),'utf8'),first);
  manifest.intent.skills=[];fs.writeFileSync(path.join(work,'package.json'),JSON.stringify(manifest));
  assert.equal(JSON.parse(run(intent,['list','--json'])).skills.length,0);
  const denied=spawnSync(intent,['load',`${pkg}#psv-authoring`],{cwd:work,encoding:'utf8'});assert.notEqual(denied.status,0);
  fs.writeFileSync(path.join(work,'package.json'),JSON.stringify({...manifest,intent:{skills:[pkg]}}));
  const meta=JSON.parse(fs.readFileSync(path.join(installed,'package.json')));const originalVersion=meta.version;meta.version='99.0.0';fs.writeFileSync(path.join(installed,'package.json'),JSON.stringify(meta));
  const stale=JSON.parse(run(intent,['maintainer','stale',installed,'--json']));assert(stale.some(item=>item.versionDrift));
  // Maintainer stamping belongs in an owning source package, never node_modules.
  const releaseCopy=path.join(work,'release-package');fs.cpSync(installed,releaseCopy,{recursive:true});
  run(intent,['maintainer','validate',path.join(releaseCopy,'skills'),'--set-version','99.0.0'],{cwd:releaseCopy});
  const stamped=JSON.parse(run(intent,['maintainer','stale',releaseCopy,'--json'],{cwd:releaseCopy}));assert(stamped.every(item=>!item.versionDrift));
  console.log(JSON.stringify({packageVersion:originalVersion,skills:names,tarballBytes:packed.size,strictConsumerTypes:'passed',installedDiscovery:'passed',installerPreservesInstructions:'passed',installerIdempotent:'passed',allowlistDenies:'passed',versionDriftAndStamp:'passed'}));
} finally {fs.rmSync(work,{recursive:true,force:true});}
