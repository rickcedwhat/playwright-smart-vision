import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { cases, singles } from './cases.mjs';

const { PNG } = createRequire(new URL('../../packages/core/package.json', import.meta.url))('pngjs');
process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const hashes = JSON.parse(fs.readFileSync('benchmarks/ocr/fixtures.json'));
const repeats = Number(process.env.REPEATS ?? 5);
assert(Number.isInteger(repeats) && repeats > 0);
fs.mkdirSync('artifacts', { recursive: true });
const dir = fs.mkdtempSync('artifacts/ocr-');
fs.mkdirSync(dir + '/demo');
console.log(dir);
const jobs = [];
for (const [id, file, targets] of [...cases, ...singles]) {
  const src = fs.readFileSync(file);
  assert.equal(createHash('sha256').update(src).digest('hex'), hashes[file], file);
  const png = PNG.sync.read(src);
  jobs.push({ id, file, width: png.width, height: png.height });
  if (!Array.isArray(targets)) continue;
  for (const [key, , [x, y, width, height]] of targets) {
    const crop = new PNG({ width, height });
    PNG.bitblt(png, crop, x, y, width, height, 0, 0);
    const cropId = id + '-' + key;
    const dest = dir + '/' + cropId + '.png';
    fs.writeFileSync(dest, PNG.sync.write(crop));
    jobs.push({ id: cropId, file: dest, width, height });
  }
}
const host = { platform: os.platform(), release: os.release(), cpu: os.cpus()[0].model,
  arch: os.arch(), repeats, hashes };
fs.writeFileSync(dir + '/host.json', JSON.stringify(host));
for (const name of ['mirage', 'rapid', 'tesseract', 'detect', 'reader', 'field']) {
  const [exe, script] = ['rapid', 'mirage', 'reader'].includes(name)
    ? [process.env.PYTHON || 'python3', 'benchmarks/ocr/local.py']
    : [process.execPath, 'benchmarks/ocr/psv.mjs'];
  console.log('Running', name);
  const inputs = ['field', 'reader'].includes(name) ? jobs.filter(j => j.id.includes('-'))
    : name === 'detect' ? jobs.filter(j => cases.some(([id]) => j.id === id)) : jobs;
  const raw = execFileSync(exe, [script, name, path.resolve(dir)], {
    input: JSON.stringify([inputs, repeats]), stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 32 * 1024 * 1024,
  });
  JSON.parse(raw);
  fs.writeFileSync(dir + '/' + name + '.json', raw);
}
execFileSync(process.execPath, ['benchmarks/ocr/report.mjs', dir], { stdio: 'inherit' });
