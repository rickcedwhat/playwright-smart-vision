import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const tools = fileURLToPath(new URL('../', import.meta.url));
const core = path.resolve(tools, '../core');
const coreName = '@rickcedwhat/playwright-smart-vision';
const toolsName = '@rickcedwhat/playwright-smart-vision-tools';
const releaseCore = process.env.PSV_TOOLS_CORE_VERSION;
const releaseTarball = process.env.PSV_TOOLS_TARBALL;

function runPnpm(args, options) {
  const entry = process.env.npm_execpath;
  if (process.platform === 'win32' && /\.[cm]?js$/i.test(entry ?? '')) {
    return execFileSync(process.execPath, [entry, ...args], options);
  }
  return execFileSync('pnpm', args, options);
}

function pack(cwd, destination) {
  const output = runPnpm(['pack', '--pack-destination', destination, '--json'], { cwd, encoding: 'utf8' });
  return path.resolve(destination, JSON.parse(output).filename);
}

async function start(command, args, options, t) {
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  t.after(async () => {
    child.kill();
    await closed;
  });
  let output = '';
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CLI did not become ready: ' + errors)), 15_000);
    child.stdout.setEncoding('utf8').on('data', chunk => {
      output += chunk;
      const match = /^Template Manager: (http:\/\/127\.0\.0\.1:\d+\/template-manager)\r?$/m.exec(output);
      if (match && output.includes('Press Ctrl+C to stop.')) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    closed.then(([code]) => {
      clearTimeout(timer);
      reject(new Error(`CLI exited with ${code}: ${errors}`));
    }, error => {
      clearTimeout(timer);
      reject(error);
    });
  });
  return { url, output };
}

test('packed CLI works from a clean consumer and uses its selected workspace', { timeout: 90_000 }, async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'psv-cli-package-')));
  const cwd = path.join(root, 'consumer');
  await fs.mkdir(cwd);
  try {
    assert.equal(Boolean(releaseCore), Boolean(releaseTarball), 'Provide both release package inputs together.');
    const manager = releaseTarball ? path.resolve(releaseTarball) : pack(tools, root);
    const coreDependency = releaseCore || 'file:' + pack(core, root);
    const expectedVersion = releaseCore || JSON.parse(await fs.readFile(path.join(core, 'package.json'), 'utf8')).version;
    await fs.writeFile(path.join(cwd, 'package.json'), JSON.stringify({
      private: true,
      devDependencies: { typescript: '^5.8.0', '@types/node': '^22.0.0' },
      dependencies: { [coreName]: coreDependency, [toolsName]: 'file:' + manager },
      ...(releaseCore ? {} : { pnpm: { overrides: { [coreName]: coreDependency } } }),
    }));

    if (releaseCore) {
      // Exercise the same npm dependency resolution a beta consumer uses.
      await fs.writeFile(path.join(cwd, '.npmrc'), '@rickcedwhat:registry=https://registry.npmjs.org\n');
      const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      execFileSync(npm, ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'], {
        cwd, stdio: 'inherit', shell: process.platform === 'win32',
      });
    } else {
      runPnpm(['install', '--prefer-offline', '--ignore-scripts'], { cwd, stdio: 'inherit' });
    }

    const installed = path.join(cwd, 'node_modules');
    const installedCore = JSON.parse(await fs.readFile(path.join(installed, coreName, 'package.json'), 'utf8'));
    const installedTools = JSON.parse(await fs.readFile(path.join(installed, toolsName, 'package.json'), 'utf8'));
    assert.equal(installedTools.dependencies[coreName], expectedVersion, 'Tools must declare the exact tested core version');
    assert.equal(installedCore.version, expectedVersion, 'The clean consumer must use that exact core version');
    const env = {
      ...process.env, SMART_VISION_HOME: path.join(root, 'settings'),
      SMART_VISION_SCREENS: path.join(root, 'ignored-screens'), PORT: '99999',
    };
    const options = { cwd, env, encoding: 'utf8' };
    const command = process.platform === 'win32' ? process.execPath : path.join(cwd, 'node_modules/.bin/smart-vision');
    const entryArgs = process.platform === 'win32' ? [path.join(cwd, 'node_modules', toolsName, 'cli.mjs')] : [];
    const help = execFileSync(command, [...entryArgs, '--help'], options);
    assert.match(help, /--dir <path>/);
    await assert.rejects(fs.access(env.SMART_VISION_HOME), { code: 'ENOENT' });
    assert.throws(() => execFileSync(command, [...entryArgs, '--port', '65536'], { ...options, stdio: 'pipe' }),
      error => error.status === 1 && /Port must be an integer/.test(error.stderr));

    await t.test('copies the walkthrough into a new library and serves it from the installed CLI', async inner => {
      assert.match(help, /example <new-screens-directory>/);
      const folder = 'sample screens';
      const root = path.join(cwd, folder);
      const args = [...entryArgs, 'example', folder];
      const output = execFileSync(command, args, options);
      assert(output.includes(root));
      assert.match(output, /customer\.html/);
      await assert.rejects(fs.access(env.SMART_VISION_HOME), { code: 'ENOENT' });
      await assert.rejects(fs.access(env.SMART_VISION_SCREENS), { code: 'ENOENT' });
      const isolated = { ...options, env: { ...env, SMART_VISION_HOME: path.join(cwd, 'demo settings') } };
      const { url } = await start(command, [...entryArgs, '--dir', folder, '--port', '0'], isolated, inner);
      const info = await fetch(url + '/api/screen?name=customer').then(r => r.json());
      assert.equal(info.hasBlank, true);
      assert.equal(info.hasAnnotated, true);
      assert.equal(info.authoringValidation.valid, true);
      assert.equal(info.pendingApply, false);
      assert.deepEqual(info.elements.map(e => e.name), ['name', 'email', 'save']);
      const save = info.firstPass.elements.find(e => e.name === 'save');
      assert.deepEqual(Object.keys(save.variants), ['disabled', 'ready', 'saved']);
      for (const { filename } of Object.values(save.variants)) {
        await fs.access(path.join(root, 'customer/templates', filename));
      }
      const definition = path.join(root, 'customer/first-pass.json');
      await fs.writeFile(definition, 'local edit');
      assert.throws(() => execFileSync(command, args, { ...options, stdio: 'pipe' }),
        error => error.status === 1 && /Already exists/.test(error.stderr));
      assert.equal(await fs.readFile(definition, 'utf8'), 'local edit');
    });

    await t.test('generates typed images once and preserves authored settings in a clean project', async () => {
      const base = path.join(cwd, 'new form');
      const images = path.join(base, 'templates');
      const screen = path.join(base, 'screen.mts');
      const refs = path.join(base, 'templates.generated.mts');
      const generate = () => execFileSync(command, [...entryArgs, 'generate', 'new form'], { ...options, stdio: 'pipe' });
      await fs.mkdir(path.join(images, 'save'), { recursive: true });
      await fs.writeFile(path.join(images, 'save/ready.png'), 'fixture');
      await fs.writeFile(path.join(images, 'title.png'), 'fixture');
      assert.match(generate(), /Created .*screen.mts/);
      const first = await fs.readFile(refs, 'utf8');
      assert.match(first, /save\/ready.png/);
      const compile = () => execFileSync(process.execPath, [path.join(installed, 'typescript/bin/tsc'),
        '--strict', '--skipLibCheck', '--module', 'nodenext', '--target', 'esnext', '--noEmit', screen], options);
      compile();
      const authored = (await fs.readFile(screen, 'utf8')).replace('elements: Object.values(templates),',
        "ready: 'save', elements: [{ ...templates.save, variants: { ...templates.save.variants, ready: { ...templates.save.variants.ready, enabled: true } } }],");
      await fs.writeFile(screen, authored);
      assert.match(generate(), /Unchanged .*templates.generated.mts/);
      assert.equal(await fs.readFile(refs, 'utf8'), first);
      await fs.unlink(path.join(images, 'title.png'));
      await fs.writeFile(path.join(images, 'save/loading.classic.png'), 'fixture');
      await fs.writeFile(path.join(images, 'save/loading.modern.png'), 'fixture');
      assert.match(generate(), /Updated .*templates.generated.mts/);
      assert.equal(await fs.readFile(screen, 'utf8'), authored);
      const updated = await fs.readFile(refs, 'utf8');
      assert.doesNotMatch(updated, /title.png/);
      assert.match(updated, /loading.classic.png[\s\S]*loading.modern.png/);
      compile();
      await fs.unlink(path.join(images, 'save/ready.png'));
      generate();
      assert.throws(compile, error => error.status === 2 && /Property 'ready' does not exist/.test(error.stdout));
      assert.equal(await fs.readFile(screen, 'utf8'), authored);
      await fs.writeFile(refs, first + '// user changes');
      assert.throws(generate, /Refusing to overwrite/);
      assert.equal(await fs.readFile(refs, 'utf8'), first + '// user changes');
      assert.equal(await fs.readFile(screen, 'utf8'), authored);
      await assert.rejects(fs.access(env.SMART_VISION_HOME), { code: 'ENOENT' });
    });

    await t.test('checks real images without executing or updating the authored module', async () => {
      const base = path.join(cwd, 'sample');
      const images = path.join(base, 'templates');
      const crm = path.join(tools, '../demo-tests/screens/customer-information');
      const run = (action, ...flags) => execFileSync(command, [...entryArgs, action, 'sample', ...flags], { ...options, stdio: 'pipe' });
      await fs.mkdir(images, { recursive: true });
      await fs.copyFile(path.join(crm, 'blank.png'), path.join(base, 'blank.png'));
      const save = path.join(images, 'save.png');
      await fs.copyFile(path.join(crm, 'templates/save/enabled.png'), save);
      run('generate');
      await fs.writeFile(path.join(base, 'screen.mts'), 'throw new Error("Must not execute")');
      assert.match(run('validate', '--visual'), /Checked 1 elements?/);
      await fs.copyFile(save, path.join(base, 'blank.png'));
      await fs.copyFile(path.join(crm, 'blank.png'), save);
      const warning = spawnSync(command, [...entryArgs, 'validate', 'sample', '--visual'], options);
      assert.equal(warning.status, 0);
      assert.match(warning.stderr, /warning templates\/save.png.*larger than the capture/);
      const refs = path.join(base, 'templates.generated.mts');
      const original = await fs.readFile(refs, 'utf8');
      const away = path.join(base, 'away.png');
      await fs.rename(save, away);
      assert.throws(() => run('validate'), error => error.status === 1 && /Restore.*save.png/.test(error.stderr));
      await fs.rename(away, path.join(images, 'ok.png'));
      await fs.copyFile(path.join(images, 'ok.png'), path.join(images, 'ok.alt.png'));
      await fs.writeFile(path.join(images, 'broken.png'), 'broken');
      assert.throws(() => run('validate'), error => error.status === 1 &&
        ['Stale references', 'save.png', 'ok.png', 'duplicates', 'broken.png', 'smart-vision generate']
          .every(text => error.stderr.includes(text)));
      assert.equal(await fs.readFile(refs, 'utf8'), original);
      await fs.appendFile(refs, '// edited');
      assert.throws(() => run('validate'), error => error.status === 1 && /Edited references/.test(error.stderr));
    });

    const launchArgs = [...entryArgs, '--dir', './project screens', '--port', '0'];
    const selected = path.join(cwd, 'project screens');
    const catalog = path.join(selected, 'generated.ts');
    const defaultsPath = '/api/defaults';
    const preset = { warehouseSku: { only: ['A-Z', '0-9'] } };
    await fs.mkdir(env.SMART_VISION_HOME);
    await fs.writeFile(path.join(env.SMART_VISION_HOME, 'charsets.json'), JSON.stringify(preset));
    await fs.writeFile(path.join(cwd, 'charsets.json'), JSON.stringify({ wrongDirectory: { only: ['a-z'] } }));

    async function assertCatalog() {
      const source = await fs.readFile(catalog, 'utf8');
      assert.match(source, /warehouseSku/);
      assert.doesNotMatch(source, /wrongDirectory/);
    }

    await t.test('opens the workspace from the installed bin', async inner => {
      const { url, output } = await start(command, launchArgs, options, inner);
      await assertCatalog();
      assert.match(output, /Press Ctrl\+C/);
      assert(output.includes('Local screens: ' + selected));
      assert(output.includes('Settings directory: ' + env.SMART_VISION_HOME));
      assert.match(output, /templates\.html/);
      assert.doesNotMatch(output, /tm\.json/);
      const settingsFile = path.join(env.SMART_VISION_HOME, 'tm.json');
      await assert.rejects(fs.access(settingsFile), { code: 'ENOENT' });
      const origin = new URL(url).origin;
      assert.equal((await fetch(origin, { redirect: 'manual' })).headers.get('location'), '/template-manager');
      for (const [suffix, marker] of [['', /data-launch-mode="standalone"/], ['/workspace.js', /function /], ['/workspace.css', /\{/]]) {
        const response = await fetch(url + suffix);
        assert.equal(response.status, 200);
        assert.match(await response.text(), marker);
      }
      const settings = await fetch(url + '/api/settings').then(response => response.json());
      assert.equal(settings.cacheDir, selected);
      assert.deepEqual(settings.localScreens, []);
      assert.equal((await fs.stat(selected)).isDirectory(), true);
      await assert.rejects(fs.access(env.SMART_VISION_SCREENS), { code: 'ENOENT' });
      assert.equal((await fetch(origin + '/api/status')).status, 404);
      const screenshot = await fs.readFile(path.resolve(tools, '../demo-tests/screens/desktop/blank.png'));
      const imported = await fetch(url + '/api/import-screen?name=example', {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: screenshot.toString('base64') }),
      });
      assert.equal(imported.status, 201);
      assert.deepEqual(await fs.readFile(path.join(selected, 'example', 'blank.png')), screenshot);

      const crossOrigin = await fetch(url + '/api/settings', {
        method: 'PUT', headers: { Origin: 'https://example.test', 'Content-Type': 'application/json' }, body: '{}',
      });
      assert.equal(crossOrigin.status, 403);
      const saveSettings = await fetch(url + '/api/settings', {
        method: 'PUT', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}',
      });
      assert.equal(saveSettings.status, 404);
      const foreignTab = { 'Sec-Fetch-Site': 'same-site' };
      assert.equal((await fetch(url + '/api/screen?name=example', { headers: foreignTab })).status, 403);
      const entryPage = await fetch(url + '?screen=example', { headers: foreignTab });
      assert.equal(entryPage.status, 200);
      assert.equal(entryPage.headers.get('x-frame-options'), 'DENY');
      const spoofedHost = await new Promise((resolve, reject) => {
        const request = http.get(url, { headers: { Host: 'example.test' } }, response => {
          response.resume();
          resolve(response.statusCode);
        });
        request.on('error', reject);
      });
      assert.equal(spoofedHost, 403);
      assert.equal((await fetch(url + '/api/restart', { method: 'POST' })).status, 409);
      assert.throws(() => execFileSync(command, [...entryArgs, '--port', new URL(url).port], { ...options, stdio: 'pipe' }),
        error => error.status === 1 && /already in use/.test(error.stderr));

      const setDefaults = await fetch(url + defaultsPath, {
        method: 'PUT', headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaults: { charset: 'warehouseSku' } }),
      });
      assert.equal(setDefaults.status, 200);
      assert.deepEqual(await fetch(url + defaultsPath).then(response => response.json()), {
        defaults: { charset: 'warehouseSku' },
      });
      assert.deepEqual(await fetch(url + '/api/charsets').then(response => response.json()), { charsets: preset });
      await assert.rejects(fs.access(settingsFile), { code: 'ENOENT' });
      await assertCatalog();

      const name = 'customer-information';
      const screenQuery = '?name=' + name;
      const sample = path.join(selected, name);
      await fs.cp(path.resolve(tools, '../demo-tests/screens', name), sample, { recursive: true });
      const index = path.join(sample, 'index.json');
      await fs.utimes(index, new Date(0), new Date(0));
      const before = await fs.stat(index);
      // The deep link's local document requests this endpoint on startup.
      const inspection = await fetch(url + '/api/screen' + screenQuery).then(response => response.json());
      assert.equal(inspection.applied, false);
      assert.equal(inspection.pendingApply, true);
      assert.equal((await fs.stat(index)).mtimeMs, before.mtimeMs);
      const apply = await fetch(url + '/api/apply' + screenQuery, { method: 'POST', headers: { Origin: origin } });
      assert.equal(apply.status, 200, await apply.text());
      assert((await fs.stat(index)).mtimeMs > before.mtimeMs);
      const after = await fetch(url + '/api/screen' + screenQuery).then(response => response.json());
      assert.equal(after.pendingApply, false);
      await assertCatalog();
      if (!releaseCore) {
        assert.match(await fs.readFile(catalog, 'utf8'), /"defaultCharset": "warehouseSku"/);
        // Compile the catalog against the packed dependency installed in the consumer.
        execFileSync(process.execPath, [
          path.join(installed, 'typescript/bin/tsc'),
          '--noEmit', '--strict', '--skipLibCheck', '--target', 'ES2022',
          '--module', 'ESNext', '--moduleResolution', 'Bundler', catalog,
        ], { cwd, stdio: 'pipe' });
      }
    });
    await t.test('preserves the configured charset after a fresh launch', async inner => {
      const { url } = await start(command, launchArgs, options, inner);
      await assertCatalog();
      const { charsets } = await fetch(url + '/api/charsets').then(response => response.json());
      assert.deepEqual(charsets, preset);
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
