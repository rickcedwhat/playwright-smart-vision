import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { treeHash } from '../recovery/fingerprint.mjs';
import { withPreparationLock } from '../recovery/preparation-lock.mjs';

const gate = new URL('../creation-gate.mjs', import.meta.url);

function copyMaintenanceTools(root) {
  for (const file of ['prepare-maintenance.mjs', 'recovery/check-coverage.mjs', 'recording/transition-submission.mjs', 'recording/crm-control.mjs']) {
    const target = path.join(root, 'benchmarks', file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(new URL('../' + file, import.meta.url), target);
  }
  // Use the repository gate with its checked-in contract and TypeScript parser.
  fs.writeFileSync(path.join(root, 'benchmarks/creation-gate.mjs'), `export * from ${JSON.stringify(gate.href)};\n`);
}

async function fixture(supervised = false, packed = false, maintenanceMode) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-control-preparation-'));
  const write=(relative,text)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);return file;};
  for(const relative of ['negative-controls.mjs','recovery/preparation-lock.mjs','recovery/fingerprint.mjs']) {
    const target=path.join(root,'benchmarks',relative);fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(new URL('../'+relative,import.meta.url),target);
  }
  let task=fs.readFileSync(new URL('../recording-crm/task.toml',import.meta.url),'utf8');
  if (supervised) {
    const mode = maintenanceMode ?? 'supervised-creation';
    task = task.replace('interaction_mode = "unassisted"', `interaction_mode = "${mode}"`)
      .replace('PSV_PLAYWRIGHT_BUDGET_MS = "270000"', `PSV_PLAYWRIGHT_BUDGET_MS = "270000", PSV_INTERACTION_MODE = "${mode}"`);
  }
  const app = maintenanceMode ? fs.readFileSync(new URL('../../packages/demo-app/index.html', import.meta.url)) : 'app';
  const files={taskSha256:write('task/task.toml',task),instructionSha256:write('task/instruction.md','recorded intent'),videoSha256:write('task/environment/payload/input/demo-flow.mp4','recording'),appSha256:write('task/environment/demo/index.html',app),acceptanceContractSha256:write('task/environment/payload/acceptance-contract.json','{}'),consumerLockSha256:write('task/environment/payload/package-lock.json','{}')};
  if(packed)files.tarballSha256=write('task/environment/payload/packages/library.tgz','packed library bytes');
  else write('task/environment/payload/vendor/core/dist/index.js','export {};');
  write('task/tests/verify.mjs','// verifier');
  const provenance={libraryCommit:'a'.repeat(40),...(!packed&&{libraryDistributionSha256:treeHash(path.join(root,'task/environment/payload/vendor/core/dist'))}),verifierInputsSha256:treeHash(path.join(root,'task/tests'))};
  for(const [key,file] of Object.entries(files))provenance[key]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  write('task/environment/payload/provenance.json',JSON.stringify(provenance));
  write('trial/artifacts/provenance.json',JSON.stringify(provenance));write('trial/artifacts/consumer-package-lock.json','{}');write('trial/result.json',JSON.stringify({id:'frozen-trial'}));
  const source=write('trial/artifacts/submission/tests/flow.mjs','choose phone; assert phone;');
  const {prepareControl}=await import(pathToFileURL(path.join(root,'benchmarks/negative-controls.mjs')).href);
  const control={id:'wrong-choice',requirementId:'contact',description:'Choose email, retain expected phone',errorIncludes:['expected phone'],patches:[{file:'tests/flow.mjs',before:'choose phone',after:'choose email'}]};
  return {root,source,prepare:()=>prepareControl(path.join(root,'task'),path.join(root,'trial'),path.join(root,'diagnostic'),control)};
}

for(const [supervised,packed] of [[false,false],[true,false],[true,true]])test(`prepared ${supervised?'supervised':'standard'} ${packed?'tarball':'directory'} controls have matching diagnostic modes and preserve input`,async()=>{
  const f=await fixture(supervised,packed);
  try {
    const before=treeHash(path.join(f.root,'trial/artifacts/submission'));f.prepare();
    const parsed=spawnSync('python3',['-c','import json,tomllib,sys; print(json.dumps(tomllib.load(open(sys.argv[1],"rb"))))',path.join(f.root,'diagnostic/task.toml')],{encoding:'utf8'});
    assert.equal(parsed.status,0,parsed.stderr);const task=JSON.parse(parsed.stdout);
    assert.equal(task.verifier.env.PSV_INTERACTION_MODE,'diagnostic-replay');assert.equal(task.verifier.env.PSV_PLAYWRIGHT_BUDGET_MS,'270000');assert.equal(task.metadata.interaction_mode,'diagnostic-replay');
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.root,'diagnostic/environment/payload/provenance.json'))).interactionMode,'diagnostic-replay');
    assert.equal(fs.readFileSync(path.join(f.root,'diagnostic/environment/payload/submission/tests/flow.mjs'),'utf8'),'choose email; assert phone;');
    assert.equal(treeHash(path.join(f.root,'trial/artifacts/submission')),before);
  } finally {fs.rmSync(f.root,{recursive:true,force:true});}
});

test('control preparation refuses an active writer and releases its own lock after failure',async()=>{
  const f=await fixture();
  try {
    withPreparationLock(f.root,()=>assert.throws(f.prepare,/Another preparation owns/));
    assert.equal(fs.existsSync(path.join(f.root,'diagnostic')),false);assert.equal(fs.readFileSync(f.source,'utf8'),'choose phone; assert phone;');
    f.prepare();assert.equal(fs.existsSync(path.join(f.root,'benchmarks/.prepared/preparation.lock')),false);
  } finally {fs.rmSync(f.root,{recursive:true,force:true});}
});

test('a symlinked submission root is rejected before any frozen source can be patched',async()=>{
  const f=await fixture();
  try {
    const submission=path.join(f.root,'trial/artifacts/submission'),original=path.join(f.root,'trial/artifacts/original-submission');
    fs.renameSync(submission,original);fs.symlinkSync(original,submission);
    assert.throws(f.prepare,/root must not be a symlink/);
    assert.equal(fs.readFileSync(path.join(original,'tests/flow.mjs'),'utf8'),'choose phone; assert phone;');
    assert.equal(fs.existsSync(path.join(f.root,'diagnostic')),false);assert.equal(fs.existsSync(path.join(f.root,'benchmarks/.prepared/preparation.lock')),false);
  } finally {fs.rmSync(f.root,{recursive:true,force:true});}
});


test('changed tarball bytes reject preparation before frozen output is copied',async()=>{
  const f=await fixture(true,true);
  try {
    fs.writeFileSync(path.join(f.root,'task/environment/payload/packages/library.tgz'),'different package');
    assert.throws(f.prepare,/Prepared input bytes changed: tarballSha256/);
    assert.equal(fs.existsSync(path.join(f.root,'diagnostic')),false);
    assert.equal(fs.readFileSync(f.source,'utf8'),'choose phone; assert phone;');
  } finally {fs.rmSync(f.root,{recursive:true,force:true});}
});

for (const mode of ['supervised-creation', 'supervised-installed-guidance']) {
  test(`CRM maintenance matches the staged seed and labels ${mode} replays`, async () => {
    const { root } = await fixture(true, true, mode);
    try {
      copyMaintenanceTools(root);
      const trial = path.join(root, 'trial');
      const source = path.join(trial, 'artifacts/submission');
      const expected = treeHash(source);
      for (const dir of ['playwright-report', 'test-results']) {
        fs.mkdirSync(path.join(source, dir));
        fs.writeFileSync(path.join(source, dir, 'log'), 'generated output');
      }
      fs.mkdirSync(path.join(trial, 'verifier'));
      fs.writeFileSync(path.join(trial, 'verifier/evaluation.json'), JSON.stringify({
        automatedChecksPassed: true, acceptance: { claimsComplete: true },
      }));
      const destination = path.join(fs.realpathSync(root), 'benchmarks/.prepared/baseline');
      const run = spawnSync(process.execPath, ['benchmarks/prepare-maintenance.mjs', 'task', 'trial', destination, 'baseline'],
        { cwd: root, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      const payload = path.join(destination, 'environment/payload');
      assert.equal(treeHash(path.join(payload, 'submission')), expected);
      const baseline = JSON.parse(fs.readFileSync(path.join(payload, 'provenance.json')));
      assert.equal(baseline.seedSubmissionSha256, expected);
      const original = JSON.parse(fs.readFileSync(path.join(trial, 'artifacts/provenance.json')));
      assert.equal(baseline.creationTaskSha256, original.taskSha256);
      assert.notEqual(baseline.taskSha256, original.taskSha256);
      const task = fs.readFileSync(path.join(destination, 'task.toml'), 'utf8');
      assert.match(task, /interaction_mode = "crm-maintenance"/);
      assert.match(task, /PSV_INTERACTION_MODE = "crm-maintenance"/);
      assert.ok(fs.existsSync(path.join(source, 'test-results/log')));
      const missing = path.join(path.dirname(destination), 'missing');
      const control = spawnSync(process.execPath, ['benchmarks/prepare-maintenance.mjs', 'task', 'trial', missing, 'missing'],
        { cwd: root, encoding: 'utf8' });
      assert.equal(control.status, 0, control.stderr);
      const html = fs.readFileSync(path.join(missing, 'environment/demo/index.html'), 'utf8');
      assert.match(html, /\+ Add Customer/);
      assert.match(html, /email: 'john@example\.com'/);
      assert.doesNotMatch(html, /if \(isSaving\) \{\s*\/\/ Loading state/);
      assert.equal(treeHash(path.join(missing, 'environment/payload/submission')), expected);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
}

const fullContract = JSON.parse(fs.readFileSync(new URL('../recording-crm/acceptance-contract.json', import.meta.url)));

async function gateFixture(t, contract = fullContract, guidance = false) {
  const mode = guidance ? 'supervised-installed-guidance' : 'supervised-creation';
  const { root, source } = await fixture(true, true, mode);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  copyMaintenanceTools(root);
  const json = (file, value) => {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, JSON.stringify(value));
  };
  const evaluation = {
    automatedChecksPassed: true, errors: [], sourceFlags: [],
    screens: [{ valid: true, roundtrip: true }],
    executions: [1, 2, 3].map(run => ({ run, exitCode: 0, tests: 1, skipped: 0, passed: true })),
    acceptance: { contractId: contract.id, revision: contract.revision, claimsComplete: true, errors: [],
      requirements: contract.required.map(({ id }) => ({ id, claimedStatus: 'claimed', evidence: [{ file: 'tests/flow.mjs', line: 1 }] })) },
  };
  json('task/tests/acceptance-contract.json', contract);
  json('task/environment/payload/acceptance-contract.json', contract);
  fs.writeFileSync(path.join(root, 'task/tests/coverage.mjs'), '// coverage');
  const inputs = 'task/environment/payload/provenance.json';
  const provenance = JSON.parse(fs.readFileSync(path.join(root, inputs)));
  fs.copyFileSync(path.join(root, 'task/environment/payload/packages/library.tgz'), path.join(root, 'trial/artifacts/library.tgz'));
  if (guidance) {
    const text = 'Use plain skills';
    provenance.guidanceMode = 'plain';
    provenance.guidanceSha256 = createHash('sha256').update(text).digest('hex');
    fs.writeFileSync(path.join(root, 'task/environment/payload/AGENTS.md'), text);
    fs.writeFileSync(path.join(root, 'trial/artifacts/AGENTS.md'), text);
  }
  provenance.verifierInputsSha256 = treeHash(path.join(root, 'task/tests'));
  provenance.acceptanceContractSha256 = createHash('sha256').update(JSON.stringify(contract)).digest('hex');
  json(inputs, provenance);
  json('trial/artifacts/provenance.json', provenance);
  json('trial/artifacts/acceptance-contract.json', contract);
  json('trial/result.json', { id: 'author', agent_info: { name: 'codex' } });
  json('trial/verifier/evaluation.json', evaluation);
  for (const { run } of evaluation.executions) {
    json(`trial/verifier/run-${run}.json`, {
      stats: { expected: 1, skipped: 0, unexpected: 0 },
      suites: [{ specs: [{ tests: [{ results: [{ status: 'passed' }] }] }] }],
    });
  }
  fs.writeFileSync(source, "await form.element('phone').click();");
  const replay = () => {
    fs.cpSync(path.join(root, 'trial'), path.join(root, 'replay'), { recursive: true });
    json('replay/result.json', { id: 'baseline', agent_info: { name: 'nop' } });
    json('replay/artifacts/provenance.json', { ...provenance, maintenanceMode: 'baseline',
      taskSha256: 'b'.repeat(64), creationTaskSha256: provenance.taskSha256,
      seedSubmissionSha256: treeHash(path.join(root, 'trial/artifacts/submission')) });
  };
  replay();
  const run = (...args) => spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
  const review = () => run(fileURLToPath(gate), 'trial', 'replay');
  const destination = path.join(fs.realpathSync(root), 'benchmarks/.prepared/v2');
  const prepare = (...args) => run('benchmarks/prepare-maintenance.mjs', 'task', 'trial', destination, 'maintenance', ...args);
  const approveFixture = draft => {
    draft.reviewer = 'test fixture';
    draft.rationale = 'Synthetic approval for the gate test only';
    for (const key of Object.keys(draft.decisions)) draft.decisions[key] = 'approved';
    json('review.json', draft);
  };
  return { root, json, evaluation, destination, prepare, review, approveFixture, source, replay };
}

test('maintenance needs a separate decision bound to both passing trials', async t => {
  const f = await gateFixture(t);
  assert.match(f.prepare().stderr, /baseline trial/);
  const result = f.review();
  assert.equal(result.status, 0, result.stderr);
  const draft = JSON.parse(result.stdout);
  assert.deepEqual([...new Set(Object.values(draft.decisions))], ['pending']);
  f.json('review.json', draft);
  const prepare = () => f.prepare('replay', 'review.json');
  assert.match(prepare().stderr, /pending/);
  f.approveFixture(draft);
  f.json('review.json', { ...draft, decisions: { ...draft.decisions, coverage: 'declined' } });
  assert.match(prepare().stderr, /declined/);
  f.json('trial/review.json', draft);
  assert.match(f.prepare('replay', 'trial/review.json').stderr, /outside both/);
  assert.equal(fs.existsSync(f.destination), false);
  f.approveFixture(draft);
  const staged = prepare();
  assert.equal(staged.status, 0, staged.stderr);
  const payload = path.join(f.destination, 'environment/payload');
  const { creationGate } = JSON.parse(fs.readFileSync(path.join(payload, 'provenance.json')));
  assert.equal(creationGate.reviewSha256, createHash('sha256').update(JSON.stringify(draft)).digest('hex'));
  assert.equal(creationGate.baseline.trialId, 'baseline');
  assert.equal(JSON.stringify(creationGate).includes(draft.rationale), false);
  assert.equal(fs.existsSync(path.join(payload, 'review.json')), false);
});

test('changed evidence, mismatched seeds and failed replays cannot advance', async t => {
  const f = await gateFixture(t);
  f.approveFixture(JSON.parse(f.review().stdout));
  const prepare = () => f.prepare('replay', 'review.json');
  f.json('replay/verifier/evaluation.json', { ...f.evaluation, sourceFlags: [{ line: 1 }] });
  assert.match(prepare().stderr, /does not match/);
  f.evaluation.executions[2].skipped = 1;
  f.json('replay/verifier/evaluation.json', f.evaluation);
  assert.match(prepare().stderr, /three successful/);
  f.replay();
  fs.appendFileSync(f.source, '\n// new version');
  assert.match(prepare().stderr, /unchanged creation/);
  assert.equal(fs.existsSync(f.destination), false);
});

test('even a signed-off checklist cannot override coordinate actions or unresolved intent', async t => {
  const f = await gateFixture(t);
  fs.writeFileSync(f.source, "await page.mouse\n  .click(match.x, match.y);");
  f.json('trial/artifacts/submission/questions/id.question.json', { id: 'id', question: 'Should we keep this?' });
  f.replay();
  const result = f.review();
  assert.equal(result.status, 2, result.stderr);
  const draft = JSON.parse(result.stdout);
  assert.match(draft.blockers.join(' '), /coordinate action/);
  assert.match(draft.blockers.join(' '), /Unanswered product question/);
  draft.blockers = [];
  f.approveFixture(draft);
  assert.match(f.prepare('replay', 'review.json').stderr, /coordinate action/);
  assert.equal(fs.existsSync(f.destination), false);
  fs.writeFileSync(f.source, "await form.element('phone').click();");
  f.json('trial/artifacts/submission/questions/id.answer.json', { questionId: 'id', answer: 'Keep the check.' });
  f.replay();
  assert.equal(f.review().status, 0);
});

test('maintenance grades keep one creation review and flag new coordinate actions', async t => {
  const f = await gateFixture(t);
  f.approveFixture(JSON.parse(f.review().stdout));
  assert.equal(f.prepare('replay', 'review.json').status, 0);
  const provenance = JSON.parse(fs.readFileSync(path.join(f.destination, 'environment/payload/provenance.json')));
  const modes = ['standard', 'alternate', 'regression'];
  const stage = () => {
    for (const mode of modes) {
      const submission = path.join(f.root, mode, 'artifacts/submission');
      fs.cpSync(path.join(f.root, 'trial/artifacts/submission'), submission, { recursive: true });
      f.json(mode + '/artifacts/provenance.json', { ...provenance, maintenanceMode: mode,
        seedSubmissionSha256: treeHash(submission) });
      const evaluation = structuredClone(f.evaluation);
      if (mode === 'regression') {
        evaluation.automatedChecksPassed = false;
        for (const run of evaluation.executions) {
          Object.assign(run, { passed: false, exitCode: 1 });
          const failure = { status: 'failed', errors: [
            { message: 'Element "email" value "john@example.com" Actual: "john@example.test"' },
          ] };
          f.json('regression/verifier/run-' + run.run + '.json',
            { suites: [{ specs: [{ tests: [{ results: [failure] }] }] }] });
        }
      }
      f.json(mode + '/verifier/evaluation.json', evaluation);
    }
  };
  const grade = () => spawnSync(process.execPath,
    [fileURLToPath(new URL('../grade-maintenance.mjs', import.meta.url)), ...modes], { cwd: f.root, encoding: 'utf8' });
  stage();
  const result = grade();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).creationGate, provenance.creationGate);
  f.json('alternate/artifacts/provenance.json', { ...provenance, maintenanceMode: 'alternate', creationTaskSha256: 'c'.repeat(64) });
  assert.match(grade().stderr, /creation task configuration/);
  f.json('alternate/artifacts/provenance.json', { ...provenance, maintenanceMode: 'alternate', guidanceMode: 'intent' });
  assert.match(grade().stderr, /guidance/);
  f.json('alternate/artifacts/provenance.json', { ...provenance, maintenanceMode: 'alternate', creationGate: null });
  assert.match(grade().stderr, /reviews disagree/);
  fs.writeFileSync(f.source, 'await page.touchscreen.tap(point.x, point.y);');
  stage();
  const blocked = grade();
  assert.equal(blocked.status, 1);
  assert.match(JSON.parse(blocked.stdout).blockers[0], /coordinate action/);
});

test('matching trial and replay still require the full CRM contract and its observations', async t => {
  const focused = fullContract.required.slice(0, 3);
  for (const contract of [
    { ...fullContract, id: 'crm-transition-focus-v1', required: focused },
    { ...fullContract, id: 'another-app' },
    { ...fullContract, revision: fullContract.revision + 1 },
    { ...fullContract, required: fullContract.required.filter(row => row.id !== 'john-identity') },
    { ...fullContract, required: fullContract.required.map(row =>
      row.id === 'john-identity' ? { ...row, observation: 'Check the name only.' } : row) },
  ]) {
    const f = await gateFixture(t, contract);
    const result = f.review();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /full CRM creation contract/);
    assert.equal(result.stdout, '');
    assert.match(f.prepare('replay', 'review.json').stderr, /full CRM creation contract/);
    assert.equal(fs.existsSync(f.destination), false);
  }
});

test('comments, literal examples and non-interaction position data do not block maintenance', async t => {
  const f = await gateFixture(t);
  fs.writeFileSync(f.source, [
    '// Replaced page.mouse.click(x, y) with a named action',
    '/* await page.touchscreen.tap(x, y) */',
    'const example = "page.mouse.move(1, 2)";',
    'const note = `page.mouse.dblclick(1, 2)`;',
    'const cursor = { position: { x: 4, y: 5 } };',
    'log({ position: { x: 1, y: 2 } });',
    "await form.element('save').click();",
  ].join('\n'));
  f.replay();
  const result = f.review();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).blockers, []);
});

test('actual calls still block promotion inside typed helpers and template expressions', async t => {
  const f = await gateFixture(t);
  fs.writeFileSync(path.join(path.dirname(f.source), 'helper.ts'), [
    'async function act(page: Page, result: Locator) {',
    '  await page.mouse /* computed */ .click(point.x, point.y);',
    '  await result.click({position: {x: 10, y: 20}});',
    '  const note = `side effect ${await page.touchscreen.tap(x, y)}`;',
    "  await page['mouse']['move'](x, y);",
    '  await result.dragTo(target, { targetPosition: point });',
    '  await result.hover({ position });',
    '}',
  ].join('\n'));
  f.replay();
  const result = f.review();
  assert.equal(result.status, 2, result.stderr);
  const { blockers } = JSON.parse(result.stdout);
  assert.deepEqual(blockers.map(message => message.split(' ')[0]), [
    'tests/helper.ts:2', 'tests/helper.ts:3', 'tests/helper.ts:4',
    'tests/helper.ts:5', 'tests/helper.ts:6', 'tests/helper.ts:7',
  ]);
});

test('maintenance approval stays with the reviewed task, instructions and installed guidance', async t => {
  const f = await gateFixture(t, fullContract, true);
  f.approveFixture(JSON.parse(f.review().stdout));
  const inputs = 'task/environment/payload/provenance.json';
  const provenance = JSON.parse(fs.readFileSync(path.join(f.root, inputs)));
  for (const [key, file] of [
    ['instructionSha256', 'task/instruction.md'],
    ['taskSha256', 'task/task.toml'],
    ['guidanceSha256', 'task/environment/payload/AGENTS.md'],
  ]) {
    const target = path.join(f.root, file);
    const original = fs.readFileSync(target);
    fs.appendFileSync(target, '\n# alternate instructions');
    const changed = createHash('sha256').update(fs.readFileSync(target)).digest('hex');
    if (key === 'guidanceSha256') {
      assert.match(f.prepare('replay', 'review.json').stderr, /guidanceSha256/);
    }
    f.json(inputs, { ...provenance, [key]: changed, ...(key === 'guidanceSha256' && { guidanceMode: 'intent' }) });
    assert.match(f.prepare('replay', 'review.json').stderr, /creation task/);
    assert.equal(fs.existsSync(f.destination), false);
    fs.writeFileSync(target, original);
    f.json(inputs, provenance);
  }
  const staged = f.prepare('replay', 'review.json');
  assert.equal(staged.status, 0, staged.stderr);
});

test('both trials must retain the collected lockfile, package and installed guidance', async t => {
  const f = await gateFixture(t, fullContract, true);
  f.approveFixture(JSON.parse(f.review().stdout));
  for (const dir of ['trial', 'replay']) {
    for (const name of ['consumer-package-lock.json', 'library.tgz', 'AGENTS.md']) {
      const target = path.join(f.root, dir, 'artifacts', name);
      const original = fs.readFileSync(target);
      fs.appendFileSync(target, 'changed');
      const result = f.review();
      assert.equal(result.status, 1);
      assert.ok(result.stderr.includes(name));
      assert.match(f.prepare('replay', 'review.json').stderr, /does not match/);
      fs.unlinkSync(target);
      assert.equal(f.review().status, 1);
      assert.ok(f.prepare('replay', 'review.json').stderr.includes(name));
      assert.equal(fs.existsSync(f.destination), false);
      fs.writeFileSync(target, original);
    }
  }
});

test('transparent TypeScript wrappers cannot hide direct coordinate actions', async t => {
  const f = await gateFixture(t);
  fs.writeFileSync(path.join(path.dirname(f.source), 'wrapper.ts'), [
    'await (page.mouse).click(x, y);',
    'await result.click({ position: point } as const);',
    'await ((page.touchscreen as Touchscreen).tap!)(x, y);',
    'await result.tap(({ position } satisfies TapOptions));',
    'await (<Mouse>page.mouse).move(x, y);',
    'await page[("mouse" as const)].click(x, y);',
    'await result.tap({ ["position" as const]: point });',
    'await (form.element("save")!).click({ timeout: 20 } as const);',
  ].join('\n'));
  f.replay();
  const result = f.review();
  assert.equal(result.status, 2, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).blockers.map(message => message.split(' ')[0]),
    [1, 2, 3, 4, 5, 6, 7].map(line => 'tests/wrapper.ts:' + line));
});

test('baseline must record the same original task before the nop rewrite', async t => {
  const f = await gateFixture(t);
  const file = 'replay/artifacts/provenance.json';
  const baseline = JSON.parse(fs.readFileSync(path.join(f.root, file)));
  for (const creationTaskSha256 of [undefined, 'f'.repeat(64)]) {
    f.json(file, { ...baseline, creationTaskSha256 });
    const result = f.review();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /original creation task/);
    assert.equal(result.stdout, '');
  }
});

test('approval binds all six Playwright reports and refuses missing or inconsistent evidence', async t => {
  const f = await gateFixture(t);
  const draft = JSON.parse(f.review().stdout);
  f.approveFixture(draft);
  for (const trial of ['trial', 'replay']) {
    for (const run of [1, 2, 3]) {
      const file = `${trial}/verifier/run-${run}.json`;
      const target = path.join(f.root, file);
      const original = fs.readFileSync(target);
      fs.appendFileSync(target, '\n');
      assert.match(f.prepare('replay', 'review.json').stderr, /does not match the current evidence/);
      fs.unlinkSync(target);
      assert.ok(f.prepare('replay', 'review.json').stderr.includes(`run-${run}.json`));
      fs.writeFileSync(target, original);
    }
  }
  f.json('trial/verifier/run-2.json', { suites: [], stats: { expected: 0 } });
  assert.match(f.review().stderr, /run-2.json/);
  assert.equal(fs.existsSync(f.destination), false);
});

test('all gated replay modes retain the approved guidance route and bytes', async t => {
  const f = await gateFixture(t, fullContract, true);
  f.approveFixture(JSON.parse(f.review().stdout));
  assert.equal(f.prepare('replay', 'review.json').status, 0);
  const payload = path.join(f.destination, 'environment/payload');
  const maintenance = path.join(f.root, 'maintenance');
  fs.cpSync(payload, path.join(maintenance, 'artifacts'), { recursive: true });
  f.json('maintenance/verifier/evaluation.json', f.evaluation);
  const file = 'task/environment/payload/provenance.json';
  const original = JSON.parse(fs.readFileSync(path.join(f.root, file)));
  const guidance = path.join(f.root, 'task/environment/payload/AGENTS.md');
  const intent = 'Use Intent instead';
  const intentHash = createHash('sha256').update(intent).digest('hex');
  for (const mode of ['standard', 'alternate', 'regression', 'missing']) {
    const output = path.join(path.dirname(f.destination), mode);
    const run = () => spawnSync(process.execPath,
      ['benchmarks/prepare-maintenance.mjs', 'task', 'maintenance', output, mode], { cwd: f.root, encoding: 'utf8' });
    fs.writeFileSync(guidance, intent);
    f.json(file, { ...original, guidanceMode: 'intent', guidanceSha256: intentHash });
    assert.match(run().stderr, /guidance/);
    f.json(file, original);
    assert.match(run().stderr, /guidance/);
    assert.equal(fs.existsSync(output), false);
    fs.writeFileSync(guidance, 'Use plain skills');
    const collected = path.join(maintenance, 'artifacts/AGENTS.md');
    fs.writeFileSync(collected, intent);
    assert.match(run().stderr, /guidance/);
    fs.writeFileSync(collected, 'Use plain skills');
    const result = run();
    assert.equal(result.status, 0, result.stderr);
  }
});
