import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('corrupt language data rejects without leaving a worker that keeps Node alive', async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'psv-bad-ocr-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const file = path.join(cwd, 'eng.traineddata');
  const truncated = Buffer.from([31, 139, 8, 0, 0, 0, 0, 0, 0, 3, 1, 2, 3]);
  await writeFile(file, truncated);
  const module = new URL('../dist/utils/ocr.js', import.meta.url);
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { OCRUtil } from ${JSON.stringify(module.href)};
    for (let i = 0; i < 2; i++) {
      await assert.rejects(OCRUtil.forDiagnostics('eng', new AbortController().signal), /unexpected end/i);
    }
  `], { cwd, timeout: 10000, encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await readFile(file), truncated);
});
