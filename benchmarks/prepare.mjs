import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { treeHash } from './recovery/fingerprint.mjs';
import { withPreparationLock } from './recovery/preparation-lock.mjs';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function prepareTask() {
  const task = path.join(repo, 'benchmarks/recording-crm');
  const environment = path.join(task, 'environment');
  fs.copyFileSync(path.join(task,'acceptance-contract.json'),path.join(task,'tests/acceptance-contract.json'));
  const payload = path.join(environment, 'payload');
  if (!fs.existsSync(path.join(repo, 'packages/core/dist/index.js'))) throw new Error('Run pnpm build first.');
  fs.rmSync(payload, { recursive: true, force: true });
  fs.mkdirSync(path.join(payload, 'vendor/core'), { recursive: true });
  fs.cpSync(path.join(repo, 'packages/core/dist'), path.join(payload, 'vendor/core/dist'), { recursive: true, filter: p => !/\.(test|spec)\./.test(path.basename(p)) && !['fixtures','__tests__'].includes(path.basename(p)) });
  fs.copyFileSync(path.join(repo, 'packages/core/package.json'), path.join(payload, 'vendor/core/package.json'));
  fs.cpSync(path.join(repo, 'packages/tools'), path.join(payload, 'vendor/tools'), { recursive: true, filter: p => !['node_modules','tests','test-results','playwright-report','playwright.config.ts'].includes(path.basename(p)) });
  fs.copyFileSync(path.join(repo, 'README.md'), path.join(payload, 'README.md'));
  fs.cpSync(path.join(task, 'input'), path.join(payload, 'input'), { recursive: true });
  fs.copyFileSync(path.join(task,'acceptance-contract.json'),path.join(payload,'acceptance-contract.json'));
  for (const dir of ['screens', 'tests']) fs.mkdirSync(path.join(payload, 'submission', dir), { recursive: true });
  fs.writeFileSync(path.join(payload, 'package.json'), JSON.stringify({ private: true, type: 'module', scripts: { test: 'playwright test' }, dependencies: { '@rickcedwhat/playwright-smart-vision': 'file:vendor/core', '@playwright/test': '1.63.0', pngjs: '7.0.0' } }, null, 2));
  fs.writeFileSync(path.join(payload, 'playwright.config.mjs'), `export default { testDir: './submission/tests', workers: 1, use: { baseURL: 'http://demo:3456', viewport: {width:1200,height:800}, headless:true, trace:'retain-on-failure' }, outputDir:'./submission/test-results', reporter:[['list'],['html',{outputFolder:'./submission/playwright-report',open:'never'}]] };\n`);
  const demo = path.join(environment, 'demo');fs.mkdirSync(demo, { recursive: true });
  for (const file of ['index.html','server.mjs']) fs.copyFileSync(path.join(repo, 'packages/demo-app', file), path.join(demo, file));
  const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: payload, stdio: 'inherit' });
  const manifest = { schemaVersion: 1, scenario: 'recording-crm', interactionMode: 'unassisted', libraryCommit: execFileSync('git', ['rev-parse','HEAD'], { cwd: repo, encoding: 'utf8' }).trim(), instructionSha256: hash(path.join(task, 'instruction.md')), taskSha256: hash(path.join(task, 'task.toml')), consumerLockSha256: hash(path.join(payload, 'package-lock.json')), libraryDistributionSha256: treeHash(path.join(payload,'vendor/core/dist')), verifierInputsSha256: treeHash(path.join(task,'tests')), verifierSha256: hash(path.join(task,'tests/verify.mjs')), acceptanceContractSha256: hash(path.join(payload,'acceptance-contract.json')), videoSha256: hash(path.join(task,'input/demo-flow.mp4')), appSha256: hash(path.join(demo,'index.html')), harborVersion: '0.28.0', playwrightVersion:'1.63.0', preparedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(payload, 'provenance.json'), JSON.stringify(manifest, null, 2)+'\n');
  console.log(JSON.stringify(manifest, null, 2));

}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  withPreparationLock(repo, () => {
    execFileSync('pnpm', ['--filter','@rickcedwhat/playwright-smart-vision','build'], { cwd: repo, stdio: 'inherit' });
    prepareTask();
  });
}
