import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const pkg='@rickcedwhat/playwright-smart-vision';
const appearanceGuide = 'skills/psv-test-writing/references/appearances.md';
const names=['psv-authoring','psv-debugging','psv-test-writing'];
const { values: { tarball, registry, integrity } } = parseArgs({
  options: {
    tarball: { type: 'string' },
    registry: { type: 'string' },
    integrity: { type: 'string' },
  },
});
if (integrity !== undefined && tarball !== undefined) throw new Error('Choose either --tarball or --integrity for registry verification.');
if (integrity !== undefined && !registry) throw new Error('--integrity requires --registry.');
if (registry !== undefined && !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(registry)) {
  throw new Error('--registry requires an exact package version.');
}
const source = path.join(root, 'packages/core');
const expectedVersion = registry ?? JSON.parse(fs.readFileSync(path.join(source, 'package.json'))).version;
const packageSpec = registry ? `${pkg}@${registry}` : tarball ? path.resolve(tarball) : source;
const work=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'psv-installed-guidance-'));
const run=(cmd,args,options={})=>execFileSync(cmd,args,{cwd:work,encoding:'utf8',maxBuffer:10*1024*1024,...options});
async function pack() {
  const args = ['pack', packageSpec, '--ignore-scripts', '--json', '--pack-destination', work];
  if (registry) args.push('--registry=https://registry.npmjs.org', '--prefer-online');
  const maxAttempts = 24;
  for (let attempt = 1; ; attempt++) {
    const result = spawnSync('npm', args, { cwd: work, encoding: 'utf8' });
    if (result.status === 0) {
      const packed = JSON.parse(result.stdout);
      return Array.isArray(packed) ? packed[0] : packed[pkg];
    }
    if (!registry || attempt === maxAttempts || !/\b(?:E404|ETARGET)\b/.test(result.stderr)) {
      throw result.error ?? new Error(`npm pack failed for ${packageSpec}: ${result.stderr}`);
    }
    // npm may list the new version on a different edge before pack can fetch it.
    console.error(`Waiting for ${packageSpec} to become available on npm (attempt ${attempt}/${maxAttempts}).`);
    await delay(5000);
  }
}

try {
  const packed = await pack();
  assert.equal(packed.name, pkg);
  assert.equal(packed.version, expectedVersion);
  if (integrity !== undefined) {
    const archive = fs.readFileSync(path.join(work, packed.filename));
    const actualIntegrity = 'sha512-' + createHash('sha512').update(archive).digest('base64');
    assert.equal(actualIntegrity, integrity, 'npm returned different bytes from the tested release tarball');
  } else if (registry && tarball) {
    // Identical tar streams can have different gzip encodings across Node versions.
    const expected = gunzipSync(fs.readFileSync(path.resolve(tarball)));
    const published = gunzipSync(fs.readFileSync(path.join(work, packed.filename)), {
      maxOutputLength: expected.length,
    });
    assert.equal(
      createHash('sha512').update(published).digest('hex'),
      createHash('sha512').update(expected).digest('hex'),
      'npm archive contents differ from the locally tested tarball',
    );
  }
  const files=new Set(packed.files.map(file=>file.path));
  for (const file of [...names.map(name => `skills/${name}/SKILL.md`), 'skills/psv-authoring/references/first-pass.md', appearanceGuide, 'README.md']) {
    assert(files.has(file), `Missing from package: ${file}`);
  }
  fs.mkdirSync(path.join(work,'.git'));
  const manifest={private:true,type:'module',dependencies:{[pkg]:`file:./${packed.filename}`,'@playwright/test':'1.65.2','@tanstack/intent':'0.5.7',typescript:'5.8.3'},intent:{skills:names.map(name=>`${pkg}#${name}`)}};
  fs.writeFileSync(path.join(work,'package.json'),JSON.stringify(manifest,null,2));
  run('npm',['install','--ignore-scripts','--no-audit','--no-fund']);
  const installed=path.join(work,'node_modules',...pkg.split('/'));
  assert(fs.realpathSync(installed).startsWith(fs.realpathSync(work)+path.sep));
  assert(!fs.lstatSync(installed).isSymbolicLink());
  if (!registry) {
    for (const name of names) {
      const skill = `skills/${name}/SKILL.md`;
      assert.equal(fs.readFileSync(path.join(installed, skill), 'utf8'), fs.readFileSync(path.join(source, skill), 'utf8'));
    }
  }
  for (const name of names) {
    const skill = fs.readFileSync(path.join(installed, 'skills', name, 'SKILL.md'), 'utf8');
    assert.equal(skill.match(/^  library_version: "([^"]+)"$/m)?.[1], expectedVersion, `Version stamp for ${name}`);
  }
  fs.writeFileSync(path.join(work,'consumer.spec.ts'),`import { createFixture, Strategies } from '${pkg}';\nimport { configure } from '${pkg}/configure';\nimport { detectScreen, applyScreen, validateScreenAuthoring, patchPartOptions, inspectLibrary, identifyScreen, probeElement } from '${pkg}/author';\nconst test = createFixture();\ntest.use({ screen: { width: 1200, height: 800 }, storageRoot: './screens', actionStrategies: { fill: Strategies.Fill.clearAndType() } });\ntest('typed fixtures', async ({ page, context, browserName, vision }) => { await page.goto('/'); await context.newPage(); const browser: string = browserName; const form=vision.screen('form',{actions:{fill:undefined}}); await form.element('month').fill('04',{strategy:Strategies.Fill.backspaceAndType({maxLength:2})}); await form.element('month').toHaveValue('04'); await form.below('header').leftOf('details').getAllByText('04'); });\nvoid [configure, detectScreen, applyScreen, validateScreenAuthoring, patchPartOptions, inspectLibrary, identifyScreen, probeElement];\n`);
  const guide = fs.readFileSync(path.join(installed, appearanceGuide), 'utf8');
  const example = guide.match(/^```ts\n(\/\/ appearance-lab\.spec\.ts\n[\s\S]*?)^```$/m);
  assert(example, 'Missing Appearance Lab spec in installed guidance');
  fs.writeFileSync(path.join(work, 'appearance-lab.spec.ts'), example[1]);
  run(path.join(work,'node_modules/.bin/tsc'),['--noEmit','--strict','--exactOptionalPropertyTypes','--skipLibCheck','--target','ES2022','--module','NodeNext','consumer.spec.ts', 'appearance-lab.spec.ts']);
  const collected = run(path.join(work, 'node_modules/.bin/playwright'), ['test', '--list', 'consumer.spec.ts', 'appearance-lab.spec.ts']);
  assert.match(collected, /typed fixtures/);
  assert.match(collected, /appearance-lab\.spec\.ts/);
  fs.mkdirSync(path.join(work, 'screens'));
  fs.writeFileSync(path.join(work, 'smoke.mjs'), `import assert from 'node:assert/strict';
import { ScreenResult } from '${pkg}';
import { inspectLibrary, identifyScreen, probeElement } from '${pkg}/author';
assert.equal(typeof ScreenResult.prototype.below, 'function');
assert.equal(typeof ScreenResult.prototype.leftOf, 'function');
assert.equal(typeof identifyScreen, 'function');
assert.equal(typeof probeElement, 'function');
assert.deepEqual(await inspectLibrary({ storageRoot: './screens' }), { screens: [] });
`);
  run(process.execPath, ['smoke.mjs']);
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
  console.log(JSON.stringify({packageVersion:originalVersion,skills:names,tarballBytes:packed.size,strictConsumerTypes:'passed',fixtureCollection:'passed',runtimeExports:'passed',installedDiscovery:'passed',installerPreservesInstructions:'passed',installerIdempotent:'passed',allowlistDenies:'passed',versionDriftAndStamp:'passed'}));
} finally {fs.rmSync(work,{recursive:true,force:true});}
