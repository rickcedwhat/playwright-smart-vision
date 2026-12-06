import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { identifyScreen } from '../dist/author/index.js';
const { PNG } = createRequire(import.meta.url)('pngjs');

function pattern(seed) {
  const png = new PNG({ width: 18, height: 18 });
  let value = seed;
  for (let i = 0; i < png.data.length; i += 4) {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    png.data.fill(value >>> 24, i, i + 3);
    png.data[i + 3] = 255;
  }
  return png;
}

test('requires multiple distinct templates with a consistent translation', { timeout: 30_000 }, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-identify-'));
  const storageRoot = path.join(temp, 'screens');
  const templateDir = path.join(storageRoot, 'inventory/templates');
  const screenshot = path.join(temp, 'current.png');
  const index = path.join(storageRoot, 'inventory/index.json');
  const first = pattern(123);
  const second = pattern(456);
  const singleton = pattern(789);
  const row = { x: 7, y: 9, width: 18, height: 18 };
  const header = { ...row, name: 'header', filename: 'header.png' };
  const detail = { ...row, y: 43, name: 'detail', variants: {
    normal: { filename: 'detail.png' }, duplicateAppearance: { filename: 'detail.png' },
  } };
  const save = async detailY => {
    const frame = new PNG({ width: 100, height: 120 });
    PNG.bitblt(first, frame, 0, 0, 18, 18, 17, 29);
    PNG.bitblt(second, frame, 0, 0, 18, 18, 17, detailY);
    PNG.bitblt(singleton, frame, 0, 0, 18, 18, 65, 29);
    await fs.writeFile(screenshot, PNG.sync.write(frame));
  };
  try {
    await fs.mkdir(templateDir, { recursive: true });
    await fs.writeFile(path.join(templateDir, 'header.png'), PNG.sync.write(first));
    await fs.writeFile(path.join(templateDir, 'detail.png'), PNG.sync.write(second));
    await fs.writeFile(index, JSON.stringify({ elements: [header, detail] }));
    await save(63);
    const singletonDir = path.join(storageRoot, 'a-singleton');
    await fs.mkdir(path.join(singletonDir, 'templates'), { recursive: true });
    await fs.writeFile(path.join(singletonDir, 'templates/sign.png'), PNG.sync.write(singleton));
    await fs.writeFile(path.join(singletonDir, 'index.json'), JSON.stringify({
      elements: [{ ...row, name: 'sign', filename: 'sign.png' }],
    }));
    const matched = await identifyScreen({ screenshot, storageRoot });
    assert.equal(matched.status, 'likely match');
    assert.equal(matched.candidates[0]?.name, 'inventory');
    assert.equal(matched.candidates[1]?.name, 'a-singleton');
    await fs.rm(singletonDir, { recursive: true });
    assert.equal(matched.candidates[0]?.distinctiveMatches, 2);
    const detailMatch = matched.candidates[0]?.targets[1];
    assert.equal(detailMatch?.variant, 'normal');
    assert.deepEqual(detailMatch.bounds, { x: 17, y: 63, width: 18, height: 18 });

    await save(90);
    const mismatched = await identifyScreen({ screenshot, storageRoot });
    assert.equal(mismatched.status, 'insufficient evidence');
    assert(mismatched.candidates[0]?.targets.some(target => target.outcome === 'layout mismatch'));

    await fs.writeFile(index, JSON.stringify({ elements: [header, { ...header, name: 'sameHeader' }] }));
    const duplicate = await identifyScreen({ screenshot, storageRoot });
    assert.equal(duplicate.status, 'insufficient evidence');
    assert.equal(duplicate.candidates[0]?.distinctiveMatches, 1);
    assert(duplicate.candidates[0]?.targets.some(target => target.outcome === 'duplicate'));

    await fs.symlink(screenshot, path.join(storageRoot, 'inventory/blank.png'));
    const externalReference = await identifyScreen({ screenshot, storageRoot });
    assert.match(externalReference.unreadableScreens[0]?.error, /escapes its screen directory/);
    await fs.unlink(path.join(storageRoot, 'inventory/blank.png'));
    const externalIndex = path.join(temp, 'external-index.json');
    await fs.rename(index, externalIndex);
    await fs.symlink(externalIndex, index);
    const externalDefinition = await identifyScreen({ screenshot, storageRoot });
    assert.equal(externalDefinition.candidates.length, 0);
    assert.match(externalDefinition.unreadableScreens[0]?.error, /escapes its screen directory/);

  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});
