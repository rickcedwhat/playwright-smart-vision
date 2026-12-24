// Explicit network smoke test. Run outside the workspace to exclude local package links.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const work = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'psv-guides-')));
const core = '@rickcedwhat/playwright-smart-vision';
const env = { ...process.env, npm_config_registry: 'https://registry.npmjs.org', npm_config_prefer_online: 'true' };
const read = file => fs.readFile(file, 'utf8');
const json = async file => JSON.parse(await read(file));

function missingVision(error) {
  return error.stdout?.includes("Property 'vision' does not exist");
}

async function run(cwd, command, args, extra = {}) {
  try {
    const result = await promisify(execFile)(command, args, {
      cwd, env: { ...env, ...extra }, timeout: 180_000, maxBuffer: 5_000_000,
    });
    return result.stdout;
  } catch (error) {
    // The legacy fixture probe has its own actionable diagnostic.
    if (!(args.includes('fixture.mts') && missingVision(error))) {
      if (error.stdout) console.error(error.stdout);
      if (error.stderr) console.error(error.stderr);
    }
    throw error;
  }
}

async function install(name, guide) {
  const cwd = path.join(work, name);
  await fs.mkdir(cwd);
  await run(cwd, 'npm', ['init', '-y']);
  await fs.writeFile(path.join(cwd, '.npmrc'), '@rickcedwhat:registry=https://registry.npmjs.org\n');
  // Accept only the two documented packages. Never execute shell blocks from Markdown.
  const commands = [...guide.matchAll(/^npm install -D --save-exact (.+)$/gm)];
  assert(commands.length, 'Missing installation instructions');
  const requested = commands.flatMap(([, line]) => line.split(' '));
  assert(requested.includes(core + '@next'), 'The guides must explicitly install core@next');
  assert(requested.some(spec => spec.startsWith('@playwright/test@')), 'Pin Playwright Test in the guide');
  for (const [, line] of commands) {
    const specs = line.split(' ');
    for (const spec of specs) {
      assert(spec === core + '@next' || /^@playwright\/test@\d+\.\d+\.\d+$/.test(spec), 'Unexpected install spec ' + spec);
    }
    await run(cwd, 'npm', ['install', '-D', '--save-exact', ...specs]);
  }
  const dir = path.join(cwd, 'node_modules', core);
  assert.equal(await fs.realpath(dir), dir);
  const manifest = await json(path.join(dir, 'package.json'));
  const pw = await json(path.join(cwd, 'node_modules/@playwright/test/package.json'));
  const lock = await json(path.join(cwd, 'package-lock.json'));
  for (const pkg of [core, '@playwright/test']) {
    assert.equal(new URL(lock.packages['node_modules/' + pkg].resolved).origin, 'https://registry.npmjs.org');
  }
  assert(requested.includes('@playwright/test@' + pw.version), 'Installed Playwright differs from the guide');
  console.log(name, 'core', manifest.version, 'Playwright', pw.version);
  await run(cwd, 'npm', ['install', '-D', 'typescript@5', '@types/node@22']);
  await run(cwd, 'npx', ['playwright', 'install', 'chromium']);
  await fs.mkdir(path.join(cwd, 'screens'));
  return { cwd, version: manifest.version };
}

function snippets(guide) {
  return [...guide.matchAll(/^```js\n([\s\S]*?)^```/gm)].map(match => match[1]);
}

function typecheck(cwd, file) {
  return run(cwd, 'npx', ['tsc', '--noEmit', '--strict', '--skipLibCheck', '--target', 'ES2022', '--module', 'NodeNext', file]);
}

async function collect(cwd, spec) {
  await fs.writeFile(path.join(cwd, 'quickstart.spec.mjs'), spec);
  await fs.writeFile(path.join(cwd, 'example.mts'), spec);
  await typecheck(cwd, 'example.mts');
  const listing = await run(cwd, 'npx', ['playwright', 'test', '--list', 'quickstart.spec.mjs']);
  assert.match(listing, /Total: 1 test /);
}

async function verifyVersion(cwd, version) {
  // Probe the public fixture type instead of matching text in a private declaration file.
  await fs.writeFile(path.join(cwd, 'fixture.mts'), `
    import { createFixture } from '${core}';
    createFixture()('fixture', async ({ vision }) => { vision.screen('desktop'); });
  `);
  try {
    await typecheck(cwd, 'fixture.mts');
  } catch (error) {
    if (!missingVision(error)) throw error;
    throw new Error('Core ' + version + ' lacks vision.screen(). Install ' + core + '@next for these guides.', { cause: error });
  }
}

async function canvas(origin) {
  const guide = await read(path.join(root, 'docs/canvas-quickstart.md'));
  const { cwd, version } = await install('canvas', guide);
  await verifyVersion(cwd, version);
  for (const name of ['desktop', 'crm-system']) {
    await fs.cp(path.join(root, 'packages/demo-tests/screens', name), path.join(cwd, 'screens', name), { recursive: true });
  }
  const [setup, capture, detect, apply, verify] = snippets(guide);
  const header = setup.replace('http://127.0.0.1:49319', origin);
  await collect(cwd, header + capture);
  await fs.writeFile(path.join(cwd, 'detect.mjs'), detect);
  await fs.writeFile(path.join(cwd, 'apply.mjs'), apply);
  const test = ['playwright', 'test', 'quickstart.spec.mjs'];
  await run(cwd, 'npx', test);
  await run(cwd, 'node', ['detect.mjs']);
  // Follow the guide's manual label check. Detect IDs can vary with platform fonts.
  const { boxes, labels } = await json(path.join(cwd, 'screens/customer-form/boxes.json'));
  const label = labels.find(l => /^last name:?$/i.test(l.text.trim()));
  assert(label, 'Detect did not recognize Last Name. Review the caption fallback in the canvas guide.');
  const center = label.y + label.height / 2;
  const field = boxes.filter(b => b.x >= label.x + label.width && b.y <= center && b.y + b.height >= center)
    .sort((a, b) => a.x - b.x)[0];
  assert(field, 'No detected field beside Last Name');
  await run(cwd, 'node', ['apply.mjs', String(field.id), String(label.id)]);
  await collect(cwd, header + verify);
  await run(cwd, 'npx', [...test, '--trace', 'on']);
  console.log('Canvas capture, Detect, Apply and Ada OCR passed');

  // A fixed legacy version keeps the negative control meaningful when latest catches up.
  await run(cwd, 'npm', ['install', '-D', '--save-exact', core + '@0.5.0']);
  const legacy = await json(path.join(cwd, 'node_modules', core, 'package.json'));
  assert.equal(legacy.version, '0.5.0');
  await assert.rejects(verifyVersion(cwd, legacy.version), error => {
    assert.match(error.message, /lacks vision.screen.*@next/);
    console.log('Expected failure:', error.message);
    return true;
  });
}

async function appointment(cwd, origin) {
  // Supply the pre-authored screen assumed by the example, using the consumer's own Chromium.
  const { chromium } = createRequire(path.join(cwd, 'package.json'))('@playwright/test');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(origin + '/appointment');
    const dir = path.join(cwd, 'screens/appointment-form');
    await fs.mkdir(path.join(dir, 'templates'), { recursive: true });
    await page.screenshot({ path: path.join(dir, 'blank.png') });
    const elements = [];
    for (const [selector, name, type] of [['h1', 'makeAppointmentHeading', 'label'], ['button', 'bookAppointmentButton', 'button']]) {
      const locator = page.locator(selector);
      const filename = name + '.png';
      await locator.screenshot({ path: path.join(dir, 'templates', filename) });
      const bounds = await locator.boundingBox();
      const { width, height } = bounds;
      elements.push({ name, filename, type, ...bounds,
        ...(type === 'label' && { ocrSource: 'live', ocrRect: { x: 0, y: 0, width, height } }) });
    }
    await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({ name: 'appointment-form', elements }));
  } finally { await browser.close(); }
}

// npm can exit before its shell or CLI. Check the detached group, not just
// the parent or its stdio, and bound both stages of shutdown.
async function stopManager(child) {
  if (!child.pid) return;
  const signalGroup = signal => {
    try { return process.kill(-child.pid, signal); }
    catch (error) {
      if (error.code === 'ESRCH') return false;
      throw error;
    }
  };
  for (const [signal, timeout] of [['SIGTERM', 3000], ['SIGKILL', 1000]]) {
    if (!signalGroup(signal)) return;
    const deadline = Date.now() + timeout;
    do {
      await delay(50);
      if (!signalGroup(0)) return;
    } while (Date.now() < deadline);
  }
  throw new Error('Template Manager process group did not stop after SIGKILL');
}

async function manager(cwd, version) {
  const dest = path.join(work, 'tools');
  await run(cwd, 'node', [path.join(root, 'scripts/prepare-tools-release.mjs'), version, dest]);
  const archive = (await fs.readdir(dest)).find(name => name.endsWith('.tgz'));
  const child = spawn('npm', ['exec', '--yes', '--package', path.join(dest, archive),
    '--', 'smart-vision', '--dir', './screens', '--port', '0'], {
    cwd, detached: true, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...env, SMART_VISION_HOME: path.join(cwd, '.smart-vision') },
  });
  let timer;
  try {
    const url = await new Promise((resolve, reject) => {
      let output = '';
      timer = setTimeout(() => reject(new Error('Template Manager startup timed out')), 90_000);
      child.once('error', reject);
      child.once('exit', code => reject(new Error('Template Manager exited: ' + code)));
      child.stdout.on('data', chunk => {
        output += chunk;
        const match = output.match(/Template Manager: (http:\/\/127\.0\.0\.1:\d+\/template-manager)/);
        if (match) resolve(match[1]);
      });
    });
    const response = await fetch(url + '/api/settings', { signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    const { cacheDir } = await response.json();
    assert.equal(cacheDir, path.join(cwd, 'screens'));
    console.log('Template Manager verified', cacheDir);
  } finally {
    clearTimeout(timer);
    await stopManager(child);
  }
}

async function existing(origin) {
  const guide = await read(path.join(root, 'docs/existing-project-quickstart.md'));
  const { cwd, version } = await install('existing', guide);
  await verifyVersion(cwd, version);
  await appointment(cwd, origin);
  await collect(cwd, snippets(guide)[0].replace('http://localhost:3000', origin));
  await run(cwd, 'npx', ['playwright', 'test', 'quickstart.spec.mjs']);
  console.log('Appointment heading OCR and button visibility passed');
  await manager(cwd, version);
}

const demo = await read(path.join(root, 'packages/demo-app/index.html'));
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(req.url === '/appointment'
    ? '<style>h1,button{font:28px/48px Arial;width:300px;text-align:center}</style><h1>Make Appointment</h1><button>Book Appointment</button>'
    : demo);
});
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  await canvas(origin);
  await existing(origin);
} finally {
  server.close();
  await fs.rm(work, { recursive: true, force: true });
}
