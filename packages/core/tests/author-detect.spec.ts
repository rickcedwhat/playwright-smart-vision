import { createHash } from 'node:crypto';
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configure } from '../src/configure.js';
import { detectScreen, writeBoxes } from '../src/author/detect.js';
import { showAnnotated } from '../src/author/show.js';
import { cleanupOCR, getOCRUtil, OCRUtil } from '../src/utils/ocr.js';

const fixtureBlank = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'screens/html-login/blank.png',
);

test('detectScreen writes boxes.json and boxes-annotated.png', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-detect-'));
  const name = 'html-login';
  fs.mkdirSync(path.join(root, name), { recursive: true });
  fs.copyFileSync(fixtureBlank, path.join(root, name, 'blank.png'));
  await configure({ storage: { root } });

  const result = await detectScreen(name);
  expect(fs.existsSync(result.boxesPath)).toBe(true);
  expect(fs.existsSync(result.annotatedPath)).toBe(true);
  expect(result.boxes.length).toBeGreaterThan(0);
  expect(Array.isArray(result.labels)).toBe(true);
  expect(result.width).toBeGreaterThan(0);
  const saved = JSON.parse(fs.readFileSync(result.boxesPath, 'utf8'));
  expect(saved.labels).toEqual(result.labels);
});

test('Detect closes its worker after recognition and leaves shared OCR alone', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-detect-exit-'));
  const name = 'html-login';
  fs.mkdirSync(path.join(root, name), { recursive: true });
  fs.copyFileSync(fixtureBlank, path.join(root, name, 'blank.png'));
  await configure({ storage: { root } });

  const shared = await getOCRUtil();
  const extract = OCRUtil.prototype.extractPageWords;
  const terminate = OCRUtil.prototype.terminate;
  let recognizedBy: OCRUtil | undefined;
  const terminated: OCRUtil[] = [];
  OCRUtil.prototype.extractPageWords = async function (...args) {
    const words = await extract.apply(this, args);
    recognizedBy = this;
    return words;
  };
  OCRUtil.prototype.terminate = async function () {
    if (recognizedBy) terminated.push(this);
    return terminate.call(this);
  };
  try {
    await detectScreen(name);
    expect(recognizedBy).toBeDefined();
    expect(recognizedBy).not.toBe(shared);
    expect(terminated).toEqual([recognizedBy]);
    expect(await getOCRUtil()).toBe(shared);
  } finally {
    OCRUtil.prototype.extractPageWords = extract;
    OCRUtil.prototype.terminate = terminate;
    await cleanupOCR();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('writeBoxes keeps given ids and does not re-run detect', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-write-boxes-'));
  const name = 'html-login';
  fs.mkdirSync(path.join(root, name), { recursive: true });
  fs.copyFileSync(fixtureBlank, path.join(root, name, 'blank.png'));
  await configure({ storage: { root } });

  const result = await writeBoxes(name, [
    { id: 7, x: 10, y: 12, width: 40, height: 18 },
    { id: 3, x: 80, y: 12, width: 40, height: 18 },
  ]);
  expect(result.boxes.map((box) => box.id)).toEqual([3, 7]);
  const saved = JSON.parse(fs.readFileSync(result.boxesPath, 'utf8'));
  expect(saved.boxes.map((box) => box.id)).toEqual([3, 7]);
  expect(fs.existsSync(result.annotatedPath)).toBe(true);
});

test('showAnnotated puts the PNG on the page', async ({ page }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-detect-'));
  const name = 'html-login';
  fs.mkdirSync(path.join(root, name), { recursive: true });
  fs.copyFileSync(fixtureBlank, path.join(root, name, 'blank.png'));
  await configure({ storage: { root } });
  const result = await detectScreen(name);

  const viewer = await showAnnotated(page, result.annotatedPath);
  await expect(viewer.locator('img[alt="annotated boxes"]')).toBeVisible();
  expect(viewer).not.toBe(page);
  await viewer.close();
});

test('read-only Detect reuses identical frames, isolates returned data and never rewrites named captures', async ({}, info) => {
  const root = info.outputPath('screens');
  const dir = path.join(root, 'inventory', 'captures', 'gold');
  fs.mkdirSync(dir, { recursive: true });
  const screenshot = path.join(dir, 'blank.png');
  const source = new URL(
    '../../../benchmarks/results/inventory-maintenance/theme/stock-24.png',
    import.meta.url,
  );
  fs.copyFileSync(source, screenshot);
  const sentinel = path.join(dir, 'boxes.json');
  fs.writeFileSync(sentinel, 'hand-edited');
  const report = await detectScreen({ screenshot });
  const ids = report.observations
    .filter((r) => r.words.some((word) => word.text === 'LT240'))
    .map((r) => r.id);
  expect(new Set(ids).size).toBe(3);
  const id = ids[0]!;
  const before = report.crop(id);
  expect(() => report.crop('missing')).toThrow('Unknown observation');
  await configure({ storage: { root } });
  report.observations.length = 0;
  const extract = OCRUtil.prototype.extractPageWords;
  OCRUtil.prototype.extractPageWords = async () => {
    throw new Error('unexpected second pass');
  };
  try {
    const copy = await detectScreen({ screen: 'inventory', capture: 'gold' });
    expect(copy.sha256).toBe(report.sha256);
    expect(copy.observations.some((r) => r.id === id)).toBe(true);
    expect(copy.crop(id)).toEqual(before);
  } finally {
    OCRUtil.prototype.extractPageWords = extract;
  }
  fs.copyFileSync(fixtureBlank, screenshot);
  const updated = await detectScreen({ screenshot });
  expect(updated.sha256).not.toBe(report.sha256);
  expect(report.crop(id)).toEqual(before);
  expect(fs.readFileSync(sentinel, 'utf8')).toBe('hand-edited');
  expect(fs.readdirSync(dir).sort()).toEqual(['blank.png', 'boxes.json']);
  await expect(detectScreen({ screen: 'inventory', capture: '../other' })).rejects.toThrow('capture name');
});

test('custom word passes require explicit opt-in and never reuse mutable provider output', async () => {
  const { setOcrStrategy } = await import('../src/utils/ocr.js');
  let calls = 0;
  let disposed = 0;
  const locator = {
    name: 'consumer',
    languages: ['eng'],
    granularity: 'word' as const,
    create: () => ({
      locate: () => [{ text: 'word' + ++calls, confidence: 91, x: 0, y: 0, width: 20, height: 10 }],
      dispose() {
        disposed++;
      },
    }),
  };
  setOcrStrategy({ locator });
  try {
    const screenshot = fixtureBlank;
    expect((await detectScreen({ screenshot })).sources.words).toBe('Tesseract');
    expect(calls).toBe(0);
    for (const count of [1, 2]) {
      const result = await detectScreen({ screenshot, locator });
      expect(result.sources.words).toBe('consumer');
      expect(result.observations.flatMap((row) => row.words).map((w) => w.text)).toEqual(['word' + count]);
      expect(disposed).toBe(count);
    }
  } finally {
    setOcrStrategy(undefined);
  }
});

test('read-only Detect accepts nested saved screens and captures but rejects traversal and symlinks', async ({}, info) => {
  const root = info.outputPath('library');
  await configure({ storage: { root } });
  const dir = path.join(root, 'admin', 'login');
  const alternate = path.join(dir, 'captures', 'error');
  fs.mkdirSync(alternate, { recursive: true });
  fs.copyFileSync(fixtureBlank, path.join(dir, 'blank.png'));
  const errorImage = fs.readFileSync(new URL('./fixtures/crm-save-ocr.png', import.meta.url));
  fs.writeFileSync(path.join(alternate, 'blank.png'), errorImage);

  const saved = await detectScreen({ screen: 'admin/login' });
  const capture = await detectScreen({ screen: 'admin/login', capture: 'error' });
  expect(capture.sha256).toBe(createHash('sha256').update(errorImage).digest('hex'));
  expect(capture.sha256).not.toBe(saved.sha256);
  expect(fs.readdirSync(dir).sort()).toEqual(['blank.png', 'captures']);
  expect(fs.readdirSync(alternate)).toEqual(['blank.png']);

  for (const name of ['admin/../admin/login', 'admin\\..\\admin\\login', '/admin/login', 'C:\\admin\\login']) {
    await expect(detectScreen({ screen: name })).rejects.toThrow(/invalid screen name/);
  }
  fs.symlinkSync(path.join(root, 'admin'), path.join(root, 'alias'), 'dir');
  fs.symlinkSync(dir, path.join(root, 'admin', 'alias'), 'dir');
  for (const name of ['alias/login', 'admin/alias']) {
    await expect(detectScreen({ screen: name })).rejects.toThrow(/real directory/);
  }
});
