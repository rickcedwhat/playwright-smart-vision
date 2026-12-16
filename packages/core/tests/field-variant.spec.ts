import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { ElementType, type ElementConfig } from '../src/types.js';
import { OCRUtil } from '../src/utils/ocr.js';
import { ensureCvReady } from '../src/utils/vision.js';

// Actual field crops from the CRM creation trial and its wrong-state control.
const asset = (name: string) => fileURLToPath(new URL(`./fixtures/crm-state/state${name}.png`, import.meta.url));
const illinois = { template: asset('-il') };
const indiana = { template: asset('-in') };
const region = { x: 43, y: 5, width: 60, height: 18 };

test('a matching State label cannot prove Illinois on a moved form', async ({ page }, info) => {
  await ensureCvReady();
  const extractor = new FieldExtractor(new OCRUtil(), false, {
    name: 'crop check', languages: ['eng'],
    create: () => ({ read({ image }) {
      const actual = PNG.sync.read(image);
      expect([actual.width, actual.height]).toEqual([region.width, region.height]);
      return 'live read';
    } }),
  });
  const show = async (suffix: string, x: number) => {
    const data = readFileSync(asset(suffix)).toString('base64');
    await page.setContent(`<img style="position:absolute;top:45px;left:${x}px" src="data:image/png;base64,${data}">`);
    const file = info.outputPath(`state${suffix}.png`);
    await page.screenshot({ path: file });
    return file;
  };
  try {
    await page.setViewportSize({ width: 440, height: 160 });
    const blankScreenPath = await show('', 10);
    const config: ElementConfig = {
      name: 'state', type: ElementType.FIELD, ocrRect: region, ocrSource: 'live', variants: { illinois },
    };
    const state = ScreenResult.bind(page, extractor, {
      name: 'crm', blankScreenPath, elementConfigs: [config],
    }, info.outputDir).element('state');
    await show('-il', 75);
    await state.toHaveVariant('illinois');
    const other = await show('-in', 206);
    await expect(state.toHaveVariant('illinois', { timeout: 0 })).rejects.toThrow(/illinois: \d+ differing value pixels/);
    expect(await state.getVariant()).toBeUndefined();
    await state.toHaveValue('live read');
    const target = await extractor.locateOnScreenshot(other, config);
    expect(target.confidence).toBeGreaterThan(0.99);
    expect(target.location.x).toBe(206);
    expect(target.variant).toBeUndefined();
    await extractor.loadForms(blankScreenPath, other);
    expect((await extractor.extractElement(config, { locateOnly: true })).variant).toBeUndefined();
    config.variants = { illinois, indiana };
    expect((await extractor.locateOnScreenshot(other, config)).variant).toBe('indiana');
    await state.toHaveVariant('indiana', { timeout: 0 });
    config.variants = { indiana, duplicate: indiana };
    await expect(state.toHaveVariant('indiana', { timeout: 0 })).rejects.toThrow(/Ambiguous.*indiana, duplicate/);
    config.variants = { illinois };
    await show('', 20);
    await expect(state.toHaveVariant('illinois', { timeout: 0 })).rejects.toThrow(/value pixels|blank/);
    expect(await state.getVariant()).toBeUndefined();
  } finally {
    await extractor.dispose();
  }
});
