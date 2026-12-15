import { expect, test } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { observationsFor } from '../src/author/observations.js';
import { recommendationsFor } from '../src/lookup-recommendations.js';
import { observeFrame } from '../src/author/detect.js';
import { compareAppearance } from '../src/appearance-evidence.js';
import { configure, loadScreen, resetGlobalConfig } from '../src/configure.js';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { OCRUtil } from '../src/utils/ocr.js';
import { ensureCvReady } from '../src/utils/vision.js';

test('text needs a unique reading and independent layout evidence', () => {
  const reference = { x: 20, y: 30, width: 100, height: 25 };
  const title = { id: 'l1', bounds: { ...reference, x: 120 }, detected: 'Warehouse', words: [], status: 'read' as const };
  const anchor = { name: 'sku', confidence: .97, reference: { ...reference, y: 80 },
    bounds: { ...reference, x: 120, y: 80 } };
  const check = (rows: Parameters<typeof compareAppearance>[2], anchors = [anchor]) =>
    compareAppearance(reference, ['Warehouse'], rows, anchors);
  expect(check([title])).toMatchObject({ status: 'possible appearance', bounds: title.bounds });
  expect(check([title], []).status).toBe('unconfirmed');
  const elsewhere = { ...title, id: 'l2', bounds: reference };
  expect(check([elsewhere]).status).toBe('unconfirmed');
  expect(check([title, elsewhere]).status).toBe('ambiguous');
  expect(check([{ ...title, status: 'conflict' }]).status).toBe('ambiguous');
  expect(check([]).status).toBe('missing');
  expect(check([{ ...title, detected: 'Warehouse west' }]).status).toBe('missing');
  expect(compareAppearance(reference, ['24 units'], [{ ...title, detected: '0 units' }], [anchor]).status).toBe('missing');
});

test('a repeated title outside Detect prevents a template edit even with a matching landmark', () => {
  const text = 'Warehouse Inventory';
  const bounds = { x: 100, y: 50, width: 235, height: 30 };
  const frame = { width: 1200, height: 800, boxes: [], clusters: [], boxValues: new Map(),
    labels: [{ ...bounds, text, id: 1, confidence: 95 }] };
  const anchor = { ...bounds, y: 150 };
  const landmarks = [{ name: 'sku', confidence: .97, reference: anchor, bounds: anchor }];
  const words = (y: number) => [
    { text: 'Inventory', x: 215, y, width: 110, height: 24, confidence: 96 },
    { text: 'Warehouse', x: 100, y: y + 1, width: 110, height: 24, confidence: 96 },
  ];
  const check = (fullFrame: ReturnType<typeof words>, width = bounds.width) => {
    const labels = frame.labels.map(label => ({ ...label, width }));
    return compareAppearance(bounds, [text], observationsFor({ ...frame, labels }, fullFrame), landmarks);
  };
  const duplicate = check(words(540));
  expect(duplicate.status).toBe('ambiguous');
  expect(duplicate.observations.map(o => o.bounds)).toEqual([bounds, { x: 100, y: 540, width: 225, height: 25 }]);
  expect(recommendationsFor('title', [], duplicate)).toMatchObject([{ action: 'disambiguate' }]);
  // At 200px both words belong to the label, but their union extends 25px past it.
  for (const width of [235, 200]) {
    expect(check(words(50), width).status).toBe('possible appearance');
    const repeated = check([...words(50), ...words(540)], width);
    expect(repeated.status).toBe('ambiguous');
    expect(repeated.observations).toHaveLength(2);
  }
  const unrelated = { text: 'Other', x: 0, y: 534, width: 55, height: 24, confidence: 94 };
  expect(check([unrelated, ...words(540)]).status).toBe('ambiguous');
  expect(check([{ ...words(540)[0]!, x: 960 }, words(540)[1]!]).status).toBe('possible appearance');
  expect(check([words(540)[0]!, words(640)[1]!]).status).toBe('possible appearance');
});

test('diagnostics skip uncached languages and stop between OCR passes', async () => {
  const controller = new AbortController();
  await expect(OCRUtil.forDiagnostics('psv_missing_data', controller.signal)).rejects.toThrow();
  const ocr = new OCRUtil();
  let calls = 0;
  ocr.extractPageWords = async () => {
    calls++;
    await Promise.resolve();
    controller.abort();
    return [];
  };
  const image = await readFile(new URL('../../../benchmarks/results/inventory-maintenance/theme/reference-inventory-gold.png', import.meta.url));
  await expect(observeFrame(image, 'eng', ocr, controller.signal)).rejects.toThrow();
  expect(calls).toBe(1);
});

test('Inventory retains the visual miss and shows a separate region on the same frame', async ({ page }, info) => {
  const fixture = (file: string) => readFile(new URL('../../../benchmarks/results/inventory-maintenance/theme/' + file, import.meta.url));
  const gold = await fixture('reference-inventory-gold.png');
  const navy = await fixture('warehouse-title.png');
  const frame = PNG.sync.read(gold);
  const root = info.outputPath('screens');
  const dir = root + '/inventory';
  await mkdir(dir + '/templates', { recursive: true });
  await writeFile(dir + '/templates/navy.png', navy);
  const sku = new PNG({ width: 40, height: 20 });
  // Archived #252 layout. The gold window moved left 8 and up 5 pixels.
  PNG.bitblt(frame, sku, 101, 218, 40, 20, 0, 0);
  await writeFile(dir + '/templates/sku.png', PNG.sync.write(sku));
  await writeFile(dir + '/index.json', JSON.stringify({ elements: [
    { name: 'title', type: 'label', filename: 'navy.png', x: 95, y: 77, width: 320, height: 30 },
    { name: 'sku', filename: 'sku.png', x: 109, y: 223, width: 40, height: 20 },
  ] }));
  await page.setViewportSize({ width: frame.width, height: frame.height });
  await page.setContent(`<body style="margin:0"><img style="display:block" src="data:image/png;base64,${gold.toString('base64')}">`);
  const before = await page.screenshot();
  await ensureCvReady();
  // Ordinary OCR populates the language cache on a clean CI machine.
  const ocr = new OCRUtil();
  await ocr.initialize();
  await ocr.terminate();
  const extractor = new FieldExtractor(ocr);
  await configure({ storage: { root } });
  try {
    const screen = ScreenResult.bind(page, extractor, loadScreen('inventory'), info.outputDir);
    await expect(screen.waitFor({ timeout: 450 })).rejects.toThrow(/not visible/);
    const body = (suffix: string) => info.attachments.find(a => a.name.endsWith(suffix))!.body!.toString();
    const details = JSON.parse(body('lookup details'));
    expect(details.candidate.confidence).toBeLessThan(details.threshold);
    expect(details.appearance).toMatchObject({ status: 'possible appearance', texts: ['Warehouse Inventory'],
      bounds: { x: 87, y: 72, width: 320, height: 30 } });
    expect(details.candidate.bounds).not.toEqual(details.appearance.bounds);
    expect(body('visual lookup.html')).toContain('Review region');
    expect(details.recommendations).toMatchObject([
      { action: 'add-variant', requiresUserInput: true },
      { action: 'replace-template', requiresUserInput: true },
      { action: 'report-regression', requiresUserInput: true },
    ]);
    for (const step of details.recommendations) {
      expect(body('visual lookup.html')).toContain(step.title);
      expect(body('repair prompt')).toContain(step.title);
    }
    expect(body('repair prompt')).toContain('Ask the owner first');
    expect(await readFile(details.screenshot)).toEqual(before);
    expect(await readFile(dir + '/templates/navy.png')).toEqual(navy);

    // A known appearance elsewhere in the library takes precedence over authoring.
    await mkdir(root + '/other/templates', { recursive: true });
    await writeFile(root + '/other/index.json', JSON.stringify({ elements: [
      { name: 'header', variants: { gold: { filename: 'gold.png' } } },
    ] }));
    const crop = new PNG({ width: 320, height: 30 });
    PNG.bitblt(frame, crop, 87, 72, 320, 30, 0, 0);
    const savedGold = PNG.sync.write(crop);
    await writeFile(root + '/other/templates/gold.png', savedGold);
    await expect(screen.waitFor({ timeout: 450 })).rejects.toThrow(/not visible/);
    const last = (suffix: string) => info.attachments.filter(a => a.name.endsWith(suffix)).at(-1)!.body!.toString();
    const known = JSON.parse(last('lookup details'));
    expect(known.appearance.status).toBe('saved match');
    expect(known.recommendations).toMatchObject([
      { action: 'compare-saved', requiresUserInput: false, match: { screen: 'other', element: 'header', variant: 'gold' } },
      { action: 'add-variant', requiresUserInput: true },
    ]);
    expect(last('visual lookup.html')).toContain(savedGold.toString('base64'));
    expect(last('repair prompt')).toContain('other.header (gold)');
    expect(last('repair prompt')).not.toContain('Replace the old template');
  } finally {
    extractor.cleanup();
    resetGlobalConfig();
  }
});
