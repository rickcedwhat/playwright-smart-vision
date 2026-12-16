// Prepare a disposable npm consumer. Keep the app and controls out of its project.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [app, phase] = process.argv.slice(2);
if (!['crm', 'lab'].includes(app) || !['empty', 'created', 'maintained'].includes(phase)) {
  throw new Error('Usage: node benchmarks/appearances/prepare.mjs <crm|lab> <empty|created|maintained>');
}
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'psv-appearances-'));
const root = fileURLToPath(new URL('../../', import.meta.url));
function pack(pkg) {
  const dir = path.join(root, 'packages', pkg);
  const { name, version } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json')));
  execFileSync('pnpm', ['pack', '--pack-destination', cwd], { cwd: dir });
  return [name, 'file:./' + name.replace(/^@/, '').replace('/', '-') + '-' + version + '.tgz'];
}
const core = pack('core');
const dependencies = Object.fromEntries([core, pack('tools'), ['@playwright/test', '1.63.0']]);
fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({
  private: true, type: 'module', dependencies, pnpm: { overrides: Object.fromEntries([core]) },
}));
fs.writeFileSync(path.join(cwd, 'playwright.config.mjs'), `export default {
  testDir: './tests', workers: 1, retries: 0, timeout: 60000,
  use: { viewport: { width: 1280, height: 800 }, baseURL: process.env.DEMO_URL || 'http://127.0.0.1:4361' }
}
`);
execFileSync('pnpm', ['install', '--ignore-scripts', '--prefer-offline'], { cwd });
const source = path.join(root, 'benchmarks/results/appearance-trials-001', app);
if (phase === 'empty') {
  for (const dir of ['screens', 'tests']) fs.mkdirSync(path.join(cwd, dir));
} else {
  const created = path.join(source, 'created');
  const retired = path.join(created, 'screens/crm/templates/newCustomer.png');
  fs.cpSync(created, cwd, { recursive: true, filter: file => phase !== 'maintained' || file !== retired });
  if (phase === 'maintained') fs.cpSync(path.join(source, 'changes'), cwd, { recursive: true });
}
if (app === 'crm' && phase !== 'maintained') {
  fs.copyFileSync(path.join(root, 'benchmarks/recording-crm/input/demo-flow.mp4'), path.join(cwd, 'demo-flow.mp4'));
}
console.log(cwd);
