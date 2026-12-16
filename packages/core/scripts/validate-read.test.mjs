import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { PNG } from 'pngjs';
import { ReadGeometryError, validateRead } from '../dist/author/index.js';
import { OCRUtil, normalizeOcrText, setOcrStrategy } from '../dist/utils/ocr.js';

const recognize = mock.method(OCRUtil.prototype, 'extractText', async (_input, options) => {
  const text = 'O units\n';
  options.onRawText?.(text);
  return normalizeOcrText(text);
});
const terminate = mock.method(OCRUtil.prototype, 'terminate', async () => {});

const bounds = { x: 18, y: 4, width: 24, height: 18 };
let root;

function image(width, height) {
  const png = new PNG({ width, height });
  png.data.fill(255);
  return png;
}

function draw(png, x, y) {
  for (let row = 0; row < 10; row++) {
    for (let col = 0; col < 10; col++) {
      if ((row * row + col * 3) % 7 < 3) {
        png.data.fill(0, ((y + row) * png.width + x + col) * 4, ((y + row) * png.width + x + col) * 4 + 3);
      }
    }
  }
}

async function index(overrides = {}) {
  await fs.writeFile(path.join(root, 'inventory/index.json'), JSON.stringify({ elements: [
    { name: 'stock', filename: 'stock.png', ocrRect: { ...bounds, x: 16, y: 2 }, ocrSource: 'live', ...overrides },
  ] }));
}

function options() {
  return { screen: 'inventory', element: 'stock', storageRoot: root, screenshot: path.join(root, 'capture.png') };
}

beforeEach(async () => {
  recognize.mock.resetCalls();
  terminate.mock.resetCalls();
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-validate-read-'));
  await fs.mkdir(path.join(root, 'inventory/templates'), { recursive: true });
  const template = image(44, 24);
  draw(template, 3, 4);
  const blank = image(68, 36);
  PNG.bitblt(template, blank, 0, 0, 44, 24, 2, 2);
  const capture = image(68, 36);
  PNG.bitblt(template, capture, 0, 0, 44, 24, 2, 2);
  draw(capture, 20, 6);
  await Promise.all([
    fs.writeFile(path.join(root, 'inventory/templates/stock.png'), PNG.sync.write(template)),
    fs.writeFile(path.join(root, 'inventory/blank.png'), PNG.sync.write(blank)),
    fs.writeFile(path.join(root, 'capture.png'), PNG.sync.write(capture)),
  ]);
  await index();
});

afterEach(async () => {
  setOcrStrategy(undefined);
  await fs.rm(root, { recursive: true, force: true });
});

test('returns the exact crop, raw and normalized texts, and distinguishes swap-assisted comparisons', async () => {
  await index({ swaps: { '0': ['O'] } });
  const result = await validateRead({ ...options(), expected: '0 units' });
  assert.partialDeepStrictEqual(result, {
    status: 'read', value: 'O units',
    comparison: { expected: '0 units', matches: true, requiredSwaps: true },
    reads: [{ bounds, source: 'live', rawText: 'O units\n', normalizedText: 'O units', value: 'O units' }],
  });
  if (result.status !== 'read') throw new Error('Expected an OCR read');
  const read = result.reads[0];
  const capture = PNG.sync.read(await fs.readFile(options().screenshot));
  const crop = image(bounds.width, bounds.height);
  PNG.bitblt(capture, crop, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0);
  assert.deepEqual(PNG.sync.read(read.crop).data, crop.data);
  assert.equal(recognize.mock.calls[0].arguments[0], read.ocrInput);
  assert.equal(terminate.mock.callCount(), 1);
});

test('shows when change OCR maps recognized text to an authored option', async () => {
  await index({ ocrSource: 'changes', options: ['O Units'] });
  assert.partialDeepStrictEqual(await validateRead({ ...options(), expected: '24 units' }), {
    status: 'read', value: 'O Units',
    comparison: { matches: false, requiredSwaps: false },
    reads: [{ source: 'changes', rawText: 'O units\n', normalizedText: 'O units', value: 'O Units' }],
  });
});

test('distinguishes empty values, missing anchors, and clipboard-only reads', async () => {
  await fs.copyFile(path.join(root, 'inventory/blank.png'), options().screenshot);
  assert.partialDeepStrictEqual(await validateRead(options()), {
    status: 'empty', value: '', reads: [{ rawText: null, normalizedText: null }],
  });
  await fs.writeFile(options().screenshot, PNG.sync.write(image(68, 36)));
  assert.partialDeepStrictEqual(await validateRead(options()), { status: 'unavailable' });
  await index({ read: 'clipboard' });
  assert.partialDeepStrictEqual(await validateRead(options()), { status: 'unsupported' });
  assert.equal(recognize.mock.callCount(), 0);
});

test('rejects a template symlink that escapes the authored library', async () => {
  await fs.symlink(options().screenshot, path.join(root, 'inventory/templates/unsafe.png'));
  await index({ filename: 'unsafe.png' });
  await assert.rejects(validateRead(options()), /Asset escapes its screen directory/);
});

test('uses configured strategy swaps when no authored swaps apply', async () => {
  setOcrStrategy({ swaps: { '0': ['O'] } });
  const result = await validateRead({ ...options(), expected: '0 units' });
  assert.partialDeepStrictEqual(result, {
    value: 'O units', comparison: { matches: true, requiredSwaps: true },
  });
});

test('explains one named part with the part’s own comparison settings', async () => {
  await index({ parts: [
    { name: 'quantity', x: 16, y: 2, width: 24, height: 18, swaps: { '0': ['O'] } },
    { name: 'suffix', x: 42, y: 2, width: 6, height: 18, read: 'clipboard' },
  ] });
  assert.partialDeepStrictEqual(await validateRead({ ...options(), part: 'quantity', expected: '0 units' }), {
    value: 'O units', comparison: { matches: true, requiredSwaps: true },
    reads: [{ part: 'quantity', source: 'live', bounds }],
  });
  assert.partialDeepStrictEqual(await validateRead(options()), { status: 'unsupported' });
  await assert.rejects(validateRead({ ...options(), part: 'other' }), /Unknown part/);
});

test('uses the effective read mode of each part in a multipart OCR read', async () => {
  await index({ read: 'clipboard', parts: [
    { name: 'quantity', x: 16, y: 2, width: 24, height: 18, read: 'ocr' },
    { name: 'suffix', x: 42, y: 2, width: 6, height: 18, read: 'ocr' },
  ] });
  const result = await validateRead(options());
  assert.equal(result.status, 'read');
  assert.deepEqual(result.reads.map(({ part, source }) => [part, source]), [
    ['quantity', 'live'], ['suffix', 'live'],
  ]);
});

test('a selected part can be read when a sibling is outside the screenshot', async () => {
  await index({ parts: [
    { name: 'quantity', x: 16, y: 2, width: 24, height: 18 },
    { name: 'suffix', x: 42, y: 36, width: 6, height: 18 },
  ] });
  await assert.rejects(validateRead(options()), error => {
    assert.ok(error instanceof ReadGeometryError);
    assert.equal(error.screen, 'inventory');
    assert.match(error.message, /"inventory"\."stock"\."suffix".*region extends outside the screenshot by 20px on the bottom/);
    assert.match(error.message, /adjust the part bounds/);
    assert.deepEqual(error.geometry.requested, { x: 44, y: 38, width: 6, height: 18 });
    return true;
  });
  const result = await validateRead({ ...options(), part: 'quantity' });
  assert.equal(result.status, 'read');
  assert.equal(result.value, 'O units');
  assert.deepEqual(result.reads.map(({ part }) => part), ['quantity']);
});

test('shows the matched anchor and the visible part of an invalid live crop without OCR', async () => {
  const relative = { x: 16, y: -4, width: 55, height: 18 };
  await index({ ocrRect: relative });
  const capture = await fs.readFile(options().screenshot);
  await assert.rejects(validateRead(options()), error => {
    assert.ok(error instanceof ReadGeometryError);
    assert.match(error.message, /2px on the top and 5px on the right/);
    assert.match(error.message, /adjust ocrRect/);
    assert.deepEqual(error.geometry, {
      element: 'stock', relative,
      anchor: { x: 2, y: 2, width: 44, height: 24 },
      requested: { x: 18, y: -2, width: 55, height: 18 },
      screenshot: { width: 68, height: 36 },
    });
    const png = PNG.sync.read(error.preview(capture));
    assert.equal(png.data.readUInt32BE((2 * png.width + 2) * 4), 0x0077ffff);
    assert.equal(png.data.readUInt32BE(18 * 4), 0xff382bff);
    return true;
  });
  assert.equal(recognize.mock.callCount(), 0);
});

test('distinguishes invalid dimensions from an off-screen read', async () => {
  await index({ ocrRect: { x: 16, y: 2, width: 0.3, height: 18 } });
  await assert.rejects(validateRead(options()), /invalid geometry.*round to at least one pixel/);
});
