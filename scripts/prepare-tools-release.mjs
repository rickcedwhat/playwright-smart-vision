/** Prepare and verify an npm tarball for the standalone Template Manager. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [, , coreVersion, destArg, ...extra] = process.argv;
if (!coreVersion || !destArg || extra.length) {
  throw new Error('Usage: node scripts/prepare-tools-release.mjs <published-core-version> <output-directory>');
}
const v0 = /^0\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
assert.match(coreVersion, v0, 'Choose an exact published v0 core version');
const dest = path.resolve(destArg);
const tools = fileURLToPath(new URL('../packages/tools/', import.meta.url));
const coreName = '@rickcedwhat/playwright-smart-vision';
const manifest = JSON.parse(await fs.readFile(path.join(tools, 'package.json'), 'utf8'));
assert.match(manifest.version, v0, 'Tools must stay on v0');

const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-tools-release-'));
try {
  const packageDir = path.join(stage, 'package');
  await fs.mkdir(packageDir);
  for (const file of [...manifest.files, 'README.md']) {
    await fs.cp(path.join(tools, file), path.join(packageDir, file), { recursive: true });
  }
  manifest.dependencies[coreName] = coreVersion;
  await fs.writeFile(path.join(packageDir, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');

  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const [packed] = JSON.parse(execFileSync(npm, ['pack', '--ignore-scripts', '--json'], {
    cwd: packageDir, encoding: 'utf8', shell: process.platform === 'win32',
  }));
  const tarball = path.join(packageDir, packed.filename);
  execFileSync(process.execPath, ['--test', path.join(tools, 'scripts/cli-package.test.mjs')], {
    cwd: tools,
    env: { ...process.env, PSV_TOOLS_CORE_VERSION: coreVersion, PSV_TOOLS_TARBALL: tarball },
    stdio: 'inherit',
  });
  const digest = createHash('sha512').update(await fs.readFile(tarball)).digest('base64');
  const integrity = 'sha512-' + digest;
  assert.equal(integrity, packed.integrity, 'The tested archive changed after packing');

  await fs.mkdir(dest, { recursive: true });
  const verified = path.join(dest, packed.filename);
  await fs.copyFile(tarball, verified, fs.constants.COPYFILE_EXCL);
  try {
    await fs.writeFile(verified + '.json', JSON.stringify({
      name: manifest.name, version: manifest.version, coreVersion,
      file: packed.filename, integrity, distTag: manifest.publishConfig.tag,
    }, null, 2) + '\n', { flag: 'wx' });
  } catch (error) {
    await fs.rm(verified);
    throw error;
  }
  console.log(`Verified beta tarball: ${verified}`);
} finally {
  await fs.rm(stage, { recursive: true, force: true });
}
