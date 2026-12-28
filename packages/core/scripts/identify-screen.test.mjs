import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { compareScreen, identifyScreen, probeElement, validateScreen } from '../dist/author/index.js';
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

test('probes one target and distinguishes a repeated appearance from a variant at one location', { timeout: 30_000 }, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-probe-'));
  const storageRoot = path.join(temp, 'screens');
  const dir = path.join(storageRoot, 'inventory');
  const screenshot = path.join(temp, 'current.png');
  const sku = pattern(991);
  const nested = new PNG({ width: 8, height: 8 });
  PNG.bitblt(sku, nested, 5, 5, 8, 8, 0, 0);
  const capture = async (count) => {
    const frame = new PNG({ width: 100, height: 100 });
    if (count > 0) PNG.bitblt(sku, frame, 0, 0, 18, 18, 55, 40);
    if (count > 1) PNG.bitblt(sku, frame, 0, 0, 18, 18, 12, 15);
    await fs.writeFile(screenshot, PNG.sync.write(frame));
  };
  const options = { storageRoot, screenshot, screen: 'inventory', element: 'skuHeader' };
  try {
    await fs.mkdir(path.join(dir, 'templates'), { recursive: true });
    await fs.writeFile(path.join(dir, 'templates', 'sku.png'), PNG.sync.write(sku));
    await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({ elements: [{
      x: 4, y: 5, width: 18, height: 18, name: 'skuHeader',
      variants: { default: { filename: 'sku.png' }, sameAppearance: { filename: 'sku.png' } },
    }] }));
    await capture(1);
    const moved = await probeElement(options);
    assert.equal(moved.status, 'likely match');
    assert.equal(moved.candidates[0]?.variant, 'default');
    assert.deepEqual(moved.candidates[0]?.bounds, { x: 55, y: 40, width: 18, height: 18 });
    await capture(2);
    const duplicated = await probeElement(options);
    assert.equal(duplicated.status, 'ambiguous');
    assert.deepEqual(duplicated.candidates.map(match => match.bounds.x).sort((a, b) => a - b), [12, 55]);
    await fs.writeFile(path.join(dir, 'templates', 'sku-nested.png'), PNG.sync.write(nested));
    await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({ elements: [{
      x: 4, y: 5, width: 18, height: 18, name: 'skuHeader',
      variants: { default: { filename: 'sku.png' }, nested: { filename: 'sku-nested.png' } },
    }] }));
    await capture(1);
    assert.equal((await probeElement(options)).status, 'likely match');
    await capture(2);
    const duplicatedWithNested = await probeElement(options);
    assert.equal(duplicatedWithNested.status, 'ambiguous');
    assert.deepEqual(duplicatedWithNested.candidates.map(match => match.bounds.x < 30).sort(), [false, true]);
    await capture(0);
    assert.equal((await probeElement(options)).status, 'insufficient evidence');
    await assert.rejects(() => probeElement({ ...options, element: 'missing' }), /Expected one target/);
    await assert.rejects(() => probeElement({ ...options, screen: '..' }), /single authored screen/);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('compares moved targets and reports unmatched, ambiguous, and unavailable evidence', { timeout: 30_000 }, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-compare-'));
  const templateDir = path.join(temp, 'inventory/templates');
  const screenshot = path.join(temp, 'current.png');
  try {
    await fs.mkdir(templateDir, { recursive: true });
    const rows = ['title', 'search', 'header', 'icon', 'misplaced', 'broken'].map((name, index) => ({
      name, x: 7, y: 7 + index * 21, width: 18, height: 18, filename: name + '.png',
    }));
    await fs.writeFile(path.join(temp, 'inventory/index.json'), JSON.stringify({ elements: rows }));
    const frame = new PNG({ width: 128, height: 160 });
    for (const [index, row] of rows.slice(0, -1).entries()) {
      const template = pattern(123 + index * 333);
      await fs.writeFile(path.join(templateDir, row.filename), PNG.sync.write(template));
      if (row.name !== 'header') PNG.bitblt(template, frame, 0, 0, 18, 18, row.name === 'misplaced' ? 85 : 17, row.y + 9);
      if (row.name === 'icon') PNG.bitblt(template, frame, 0, 0, 18, 18, 65, 29);
    }
    await fs.writeFile(screenshot, PNG.sync.write(frame));
    const result = await compareScreen({ screenshot, storageRoot: temp, screen: 'inventory' });
    assert.deepEqual(result.translation, { x: 10, y: 9, anchors: ['title', 'search'] });
    assert.deepEqual(result.targets.map(({ name, status }) => [name, status]), [
      ['title', 'moved'], ['search', 'moved'], ['header', 'unmatched'],
      ['icon', 'ambiguous'], ['misplaced', 'layout mismatch'], ['broken', 'unavailable'],
    ]);
    assert.deepEqual(result.targets[2].reviewBounds, { x: 17, y: 58, width: 18, height: 18 });
    assert.deepEqual(result.targets[2].templates, [{ path: 'inventory/templates/header.png' }]);
    assert.equal(result.targets[4].candidates[0].bounds.x, 85);
    assert.equal(result.targets[4].reviewBounds.x, 17);
    assert.equal(result.targets[5].errors.length, 1);
    await assert.rejects(compareScreen({ screenshot, storageRoot: temp, screen: '..' }), /single authored screen/);

    const skewed = new PNG({ width: 128, height: 160 });
    for (const [index, row] of rows.slice(0, -1).entries()) {
      PNG.bitblt(pattern(123 + index * 333), skewed, 0, 0, 18, 18, row.x + [0, 0, 0, 8, 16][index], row.y);
    }
    await fs.writeFile(screenshot, PNG.sync.write(skewed));
    const skewedResult = await compareScreen({ screenshot, storageRoot: temp, screen: 'inventory' });
    assert.equal(skewedResult.translation.x, 8);
    assert.equal(skewedResult.translation.anchors.length, 5);
    assert.deepEqual(skewedResult.targets.slice(0, 5).map(target => target.status),
      ['matched', 'matched', 'matched', 'moved', 'moved']);

  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('normalizes inset variant coordinates and excludes variants with unknown origins', async () => {
  const storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-compare-variant-'));
  const directory = path.join(storageRoot, 'inventory');
  const screenshot = path.join(storageRoot, 'current.png');
  const blank = path.join(directory, 'blank.png');
  const rows = ['first', 'second', 'unknown'].map((name, index) => ({
    name, x: 20, y: 20 + 32 * index, width: 18, height: 18,
    variants: { inset: { filename: name + '.png' } },
  }));
  try {
    await fs.mkdir(path.join(directory, 'templates'), { recursive: true });
    await fs.writeFile(path.join(directory, 'index.json'), JSON.stringify({ elements: rows }));
    const reference = new PNG({ width: 110, height: 130 });
    const variants = [];
    for (const [index, row] of rows.entries()) {
      const full = pattern(231 + index * 423);
      const inset = new PNG({ width: 8, height: 8 });
      PNG.bitblt(full, inset, 5, 5, 8, 8, 0, 0);
      if (row.name !== 'unknown') PNG.bitblt(full, reference, 0, 0, 18, 18, row.x, row.y);
      variants.push(inset);
      await fs.writeFile(path.join(directory, 'templates', row.name + '.png'), PNG.sync.write(inset));
    }
    await fs.writeFile(blank, PNG.sync.write(reference));
    for (const x of [0, 20]) {
      const capture = new PNG({ width: 110, height: 130 });
      for (const [index, row] of rows.entries()) {
        PNG.bitblt(variants[index], capture, 0, 0, 8, 8, row.x + x + 5, row.y + 5);
      }
      await fs.writeFile(screenshot, PNG.sync.write(capture));
      const comparison = await compareScreen({ storageRoot, screenshot, screen: 'inventory' });
      assert.deepEqual(comparison.translation, { x, y: 0, anchors: ['first', 'second'] });
      assert.deepEqual(comparison.targets.map(target => target.status),
        [x ? 'moved' : 'matched', x ? 'moved' : 'matched', 'matched with unknown origin']);
      assert.equal(comparison.targets[0].reviewBounds.x, 25 + x);
      assert.equal(comparison.targets[2].reviewBounds.x, 25 + x);
    }
    await fs.unlink(blank);
    const noReference = await compareScreen({ storageRoot, screenshot, screen: 'inventory' });
    assert.equal(noReference.translation, undefined);
    assert(noReference.targets.every(target => target.status === 'matched with unknown origin'));
  } finally {
    await fs.rm(storageRoot, { recursive: true, force: true });
  }
});

test('validateScreen checks stored assets and regions without changing the library', async t => {
  const storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-validate-'));
  t.after(() => fs.rm(storageRoot, { recursive: true, force: true }));
  const dir = path.join(storageRoot, 'inventory');
  const index = path.join(dir, 'index.json');
  const screenshot = path.join(dir, 'blank.png');
  const options = { storageRoot, screen: 'inventory', screenshots: [screenshot] };
  const template = pattern(42);
  const frame = new PNG({ width: 80, height: 80 });
  PNG.bitblt(template, frame, 0, 0, 18, 18, 20, 30);
  await fs.mkdir(path.join(dir, 'templates'), { recursive: true });
  await fs.writeFile(path.join(dir, 'templates/header.png'), PNG.sync.write(template));
  await fs.writeFile(screenshot, PNG.sync.write(frame));
  const header = { name: '<header>', filename: 'header.png', x: 20, y: 30, width: 18, height: 18,
    ocrSource: 'live', ocrRect: { x: -10, y: 20, width: 32, height: 12 } };
  const original = JSON.stringify({ elements: [header] });
  await fs.writeFile(index, original);
  const result = await validateScreen(options);
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.equal(result.captures[0].targets[0].regions[0].bounds.x, 10);
  assert.equal(result.reportHtml, undefined);
  assert.equal(result.captures[0].targets[0].elapsedMs, undefined);
  assert.deepEqual(await validateScreen(options), result);
  assert.equal(await fs.readFile(index, 'utf8'), original);
  await assert.rejects(validateScreen({ ...options, screenshots: [] }), /representative/);
  await assert.rejects(validateScreen({ ...options, screen: '..' }), /directory/);
  PNG.bitblt(template, frame, 0, 0, 18, 18, 55, 30);
  const duplicate = path.join(storageRoot, 'duplicate.png');
  await fs.writeFile(duplicate, PNG.sync.write(frame));
  assert.equal((await validateScreen({ ...options, screenshots: [duplicate] })).status, 'review');

  await fs.writeFile(index, JSON.stringify({ ready: { any: 1 }, elements: [
    header, null, { name: 'unsafe', filename: '../blank.png' },
    { name: 'missing', variants: { ready: { filename: 'missing.png' } } },
    { ...header, name: 'badCrop', x: 79 }, { ...header, name: 'badRead', ocrRect: {} },
    { ...header, name: 'alternate', capture: 'other' },
  ] }));
  const broken = await validateScreen({ ...options, screenshots: [index, screenshot], includeReport: true });
  assert.equal(broken.status, 'invalid');
  assert.match(broken.captures[0].error, /PNG/);
  assert.deepEqual(broken.captures[1].targets.map(t => t.status), ['matched', 'invalid', 'invalid', 'invalid', 'invalid']);
  assert.match(broken.reportHtml, /&lt;header&gt;/);
  assert.doesNotMatch(broken.reportHtml, /<header>/);
  for (const key of ['ready', 'index.json elements[1]', 'index.json elements[2]', 'templates/missing.png', 'badCrop', 'badRead', 'alternate']) {
    assert.ok(broken.issues.some(issue => issue.file === key), key);
  }
});

test('validateScreen keeps parent geometry and checks only required reference placements', async t => {
  const storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-regions-'));
  t.after(() => fs.rm(storageRoot, { recursive: true, force: true }));
  const dir = path.join(storageRoot, 'inventory');
  const screenshot = path.join(storageRoot, 'live.png');
  const template = pattern(75);
  const capture = async (file, y, height = 80) => {
    const frame = new PNG({ width: 80, height });
    PNG.bitblt(template, frame, 0, 0, 18, 18, 5, y);
    await fs.writeFile(file, PNG.sync.write(frame));
  };
  await fs.mkdir(path.join(dir, 'templates'), { recursive: true });
  await fs.mkdir(path.join(dir, 'captures/short'), { recursive: true });
  await fs.writeFile(path.join(dir, 'templates/header.png'), PNG.sync.write(template));
  const blank = path.join(dir, 'blank.png');
  await capture(blank, 5);
  await capture(screenshot, 30);
  await capture(path.join(dir, 'captures/short/blank.png'), 10, 32);
  const part = { name: 'sku', x: 0, y: -10, width: 10, height: 5 };
  const validate = async overrides => {
    const element = { name: 'header', type: 'field', filename: 'header.png', parts: [part], ...overrides };
    await fs.writeFile(path.join(dir, 'index.json'), JSON.stringify({ elements: [element] }));
    const result = await validateScreen({ storageRoot, screen: 'inventory', screenshots: [screenshot] });
    return result.captures[0].targets[0];
  };
  const clipped = await validate({ ocrSource: 'live', ocrRect: { x: -15, y: 20, width: 32, height: 12 } });
  assert.equal(clipped.status, 'invalid');
  assert.deepEqual(clipped.regions.map(r => [r.part, r.fits]), [[undefined, false], ['sku', true]]);
  assert.match((await validate({ ocrRect: {} })).errors[0], /ocrRect/);
  const changes = await validate({});
  assert.equal(changes.status, 'invalid');
  assert.match(changes.errors[0], /sku.*reference/);
  assert.equal(changes.regions[0].fits, true);
  assert.equal(changes.regions[0].referenceFits, false);
  assert.equal((await validate({ ocrSource: 'live' })).status, 'matched');
  assert.equal((await validate({ ocrSource: 'live', parts: [{ ...part, read: 'clipboard' }] })).status, 'invalid');
  assert.equal((await validate({ capture: 'short' })).status, 'matched');
  assert.equal((await validate({ capture: 'short', parts: [{ ...part, y: 20 }] })).status, 'invalid');

  await fs.writeFile(blank, PNG.sync.write(new PNG({ width: 10, height: 10 })));
  assert.equal((await validate({ parts: [] })).status, 'matched');
  assert.equal((await validate({ parts: [{ ...part, ocrSource: 'live' }] })).status, 'matched');
  assert.equal((await validate({})).status, 'invalid');
});
