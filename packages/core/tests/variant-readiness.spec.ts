import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { ElementType } from '../src/types.js';
import { OCRUtil } from '../src/utils/ocr.js';
import { ensureCvReady } from '../src/utils/vision.js';

const asset = (name: string) => fileURLToPath(new URL(
  '../../../benchmarks/results/inventory-maintenance/theme/' + name + '.png', import.meta.url,
));
const navy = { template: asset('warehouse-title') };
const gold = { template: asset('warehouse-title-gold') };
const name = 'warehouseTitle';

test('variant-only readiness and visibility use the current Inventory title', async ({ page }, info) => {
  await ensureCvReady();
  const ocr = new OCRUtil();
  const extractor = new FieldExtractor(ocr);
  const show = async (template: string) => {
    const data = readFileSync(template).toString('base64');
    await page.setContent(`<img src="data:image/png;base64,${data}" style="position:absolute;left:87px;top:72px">`);
  };
  await page.setViewportSize({ width: 520, height: 180 });
  await show(navy.template);
  const blankScreenPath = info.outputPath('blank.png');
  await page.screenshot({ path: blankScreenPath });
  const config = { name, variants: { navy, gold }, type: ElementType.BUTTON };
  const bind = (ready: string | string[] | { any: string[] }) => ScreenResult.bind(page, extractor, {
    name: 'inventory', blankScreenPath, ready, elementConfigs: [config],
  }, info.outputDir);
  try {
    const screen = bind(name);
    await screen.waitFor({ timeout: 1500 });
    const title = screen.element(name);
    expect(title.variant()).toBe('navy');
    await show(gold.template);
    await title.waitFor({ timeout: 1500 });
    expect(title.variant()).toBe('gold');
    for (const ready of [[name], { any: [name] }]) {
      const other = bind(ready);
      await other.waitFor({ timeout: 1500 });
      expect(other.element(name).variant()).toBe('gold');
    }

    await page.setContent('<h1>Different screen</h1>');
    await title.waitFor({ visible: false, timeout: 1500 });
    expect(title.variant()).toBeUndefined();
    await expect(title.waitFor({ timeout: 400 })).rejects.toThrow(/not visible.*\nSee render feedback/);
    const details = JSON.parse(info.attachments.find(a => a.name.endsWith('lookup details'))!.body!.toString());
    expect(details.templates.map((t: { label: string }) => t.label)).toEqual(['navy', 'gold']);
    expect(details.candidate.confidence).toBeGreaterThan(0);
    expect(details.candidate.confidence).toBeLessThan(details.threshold);
    expect(details.candidate.variant).toBeUndefined();
    expect(details.candidate.variantRejection).toContain('Weak variant match');
    expect(details.templateEvidence.matched).toBeUndefined();
    expect(details.templateEvidence.candidates.map((c: { file: string }) => c.file)).toEqual([navy.template, gold.template]);
    const html = info.attachments.find(a => a.name.endsWith('visual lookup.html'))!.body!.toString();
    expect(html).toContain('No confirmed appearance');
    expect(html).toContain('warehouse-title-gold.png');
    expect(details.candidate.bounds).toMatchObject({ width: 320, height: 30 });
    await expect(bind({ any: [name] }).waitFor({ timeout: 400 })).rejects.toThrow(/None of.*\nSee render feedback/);
    expect(info.attachments.filter(a => a.name.endsWith('visual lookup.html'))).toHaveLength(2);

    const grouped = {
      ...config, variants: { active: { template: [navy.template, gold.template, gold.template] } },
    };
    const active = ScreenResult.bind(page, extractor, {
      name: 'inventory', blankScreenPath, elementConfigs: [grouped],
    }, info.outputDir).element(name);
    await expect(active.waitFor({ timeout: 400 })).rejects.toThrow(/not visible/);
    const groupedDetails = JSON.parse(info.attachments.filter(a => a.name.endsWith('lookup details')).at(-1)!.body!.toString());
    expect(groupedDetails.templates.map((t: { label: string }) => t.label)).toEqual(['active (1)', 'active (2)', 'active (3)']);
    await show(gold.template);
    const capture = page.screenshot.bind(page);
    let captures = 0;
    page.screenshot = async options => { captures++; return capture(options); };
    await active.toHaveVariant('active', { timeout: 0 });
    expect(active.info().variantCandidates).toBeUndefined();
    expect(captures).toBe(1);
    page.screenshot = capture;

    config.variants.gold = { template: info.outputPath('missing.png') };
    await expect(title.waitFor({ visible: false, timeout: 500 })).rejects.toThrow(/warehouseTitle.*gold.*missing.png/);
    await expect(bind({ any: [name] }).waitFor({ timeout: 500 })).rejects.toThrow(/warehouseTitle.*gold.*missing.png/);
  } finally {
    extractor.cleanup();
    await ocr.terminate();
  }
});

test('a matching label cannot make an oversized variant visible', async ({ page }, info) => {
  await ensureCvReady();
  const ocr = new OCRUtil();
  const extractor = new FieldExtractor(ocr);
  try {
    const data = readFileSync(navy.template).toString('base64');
    await page.setViewportSize({ width: 240, height: 80 });
    await page.setContent(`<img src="data:image/png;base64,${data}">`);
    const shot = info.outputPath('partial.png');
    await page.screenshot({ path: shot });
    const config = { name, variants: { navy }, ocrRect: { x: 140, y: 0, width: 180, height: 30 } };
    const located = await extractor.locateOnScreenshot(shot, config);
    const title = ScreenResult.bind(page, extractor, {
      name: 'inventory', blankScreenPath: shot, elementConfigs: [config],
    }, info.outputDir).element(name);
    await expect(title.toHaveVariant('navy', { timeout: 0 })).rejects.toThrow(/warehouse-title.png .*does not fit/);
    expect(located.confidence).toBe(0);
    expect(located.appearance).toEqual({ candidates: [{ file: navy.template, variant: 'navy', skipped: 'does not fit' }] });
    expect(located.variant).toBeUndefined();
  } finally {
    extractor.cleanup();
    await ocr.terminate();
  }
});
