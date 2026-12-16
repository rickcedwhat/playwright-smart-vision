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
    await expect(state.not.toHaveVariant('illinois', { timeout: 0 })).rejects.toThrow(/cannot exclude.*differing value pixels/);
    await state.toHaveValue('live read');
    const target = await extractor.locateOnScreenshot(other, config);
    expect(target.confidence).toBeGreaterThan(0.99);
    expect(target.location.x).toBe(206);
    expect(target.variant).toBeUndefined();
    expect(target.appearance?.matched).toBeUndefined();
    expect(target.appearance?.candidates[0]?.differingPixels).toBeGreaterThan(0);
    await extractor.loadForms(blankScreenPath, other);
    expect((await extractor.extractElement(config, { locateOnly: true })).variant).toBeUndefined();
    config.variants = { illinois, indiana };
    expect((await extractor.locateOnScreenshot(other, config)).variant).toBe('indiana');
    await state.toHaveVariant('indiana', { timeout: 0 });
    await state.not.toHaveVariant('illinois', { timeout: 0 });
    config.variants = { midwest: { template: [illinois.template, indiana.template, indiana.template], enabled: false } };
    await state.toHaveVariant('midwest', { timeout: 0 });
    await state.toBeDisabled({ timeout: 0 });
    expect(state.info().appearance?.matched).toEqual({
      file: indiana.template, variant: 'midwest', differingPixels: 0,
    });
    expect((await extractor.locateOnScreenshot(other, config)).variant).toBe('midwest');
    config.variants = { indiana, duplicate: indiana };
    await expect(state.toHaveVariant('indiana', { timeout: 0 })).rejects.toThrow(/Ambiguous.*indiana, duplicate/);
    await expect(state.not.toHaveVariant('indiana', { timeout: 0 })).rejects.toThrow(/cannot exclude.*Ambiguous/);
    config.variants = { illinois };
    await show('', 20);
    await expect(state.toHaveVariant('illinois', { timeout: 0 })).rejects.toThrow(/value pixels|blank/);
    expect(await state.getVariant()).toBeUndefined();
  } finally {
    await extractor.dispose();
  }
});

test('a stronger label outside the section cannot disambiguate identical values', async ({ page }, info) => {
  await ensureCvReady();
  const extractor = new FieldExtractor(new OCRUtil());
  try {
    const src = 'data:image/png;base64,' + readFileSync(indiana.template).toString('base64');
    await page.setViewportSize({ width: 460, height: 160 });
    await page.setContent(`
      <img src="${src}" style="position:absolute;left:10px;top:40px">
      <div style="position:absolute;left:220px;top:20px;width:200px;height:90px;background:#125394">
        <img src="${src}" style="position:absolute;left:15px;top:20px">
        <div style="position:absolute;left:17px;top:22px;width:3px;height:3px;background:black"></div>
      </div>`);
    const shot = info.outputPath('two.png');
    const section = info.outputPath('section.png');
    const duplicate = info.outputPath('copy.png');
    await page.screenshot({ path: shot });
    await page.screenshot({ path: section, clip: { x: 220, y: 20, width: 200, height: 90 } });
    await page.screenshot({ path: duplicate, clip: { x: 235, y: 40, width: 129, height: 36 } });
    const config: ElementConfig = {
      name: 'state', type: ElementType.FIELD, ocrRect: region, sectionTemplatePath: section,
      variants: { indiana, inside: { template: duplicate } },
    };
    await extractor.loadForms(shot, shot);
    for (const result of [
      await extractor.locateOnScreenshot(shot, config),
      await extractor.extractElement(config, { locateOnly: true }),
    ]) {
      expect(result.location.x).toBe(235);
      expect(result.variant).toBeUndefined();
      expect(result.variantRejection).toContain('Ambiguous');
    }
  } finally {
    await extractor.dispose();
  }
});

for (const scenario of ['clipped padding', 'small section', 'oversized section'] as const) {
  test(`field lookup agrees with extraction for ${scenario}`, async ({ page }, info) => {
    await ensureCvReady();
    const extractor = new FieldExtractor(new OCRUtil());
    try {
      const src = 'data:image/png;base64,' + readFileSync(indiana.template).toString('base64');
      await page.setViewportSize({ width: 200, height: 100 });
      await page.setContent(`<img src="${src}" style="position:absolute;left:71px;top:20px">`);
      const shot = info.outputPath('edge.png');
      await page.screenshot({ path: shot });
      const config: ElementConfig = {
        name: 'state', type: ElementType.FIELD, ocrRect: region, variants: { indiana },
      };
      const padded = { template: info.outputPath('padded.png') };
      if (scenario === 'small section') {
        config.sectionTemplatePath = info.outputPath('label.png');
        await page.screenshot({ path: config.sectionTemplatePath, clip: { x: 71, y: 20, width: 43, height: 36 } });
      } else if (scenario === 'oversized section') {
        await page.setViewportSize({ width: 220, height: 100 });
        config.sectionTemplatePath = info.outputPath('large.png');
        await page.screenshot({ path: config.sectionTemplatePath });
      } else {
        await page.setViewportSize({ width: 220, height: 100 });
        await page.screenshot({ path: padded.template, clip: { x: 71, y: 20, width: 149, height: 36 } });
      }
      await extractor.loadForms(shot, shot);
      const orders = scenario !== 'clipped padding' ? [{ indiana }] : [{ indiana, padded }, { padded, indiana }];
      for (const variants of orders) {
        config.variants = variants;
        for (const result of [
          await extractor.locateOnScreenshot(shot, config),
          await extractor.extractElement(config, { locateOnly: true }),
        ]) {
          expect(result.confidence).toBeGreaterThan(0.99);
          expect(result.location.x).toBe(71);
          if (scenario !== 'clipped padding') expect(result.variant).toBe('indiana');
          else expect(result.variantRejection).toContain('Ambiguous');
        }
      }
    } finally {
      await extractor.dispose();
    }
  });
}

test('variant selection preserves whole-template OCR for a changed label', async () => {
  await ensureCvReady();
  const extractor = new FieldExtractor(new OCRUtil(), false, {
    name: 'label reader', languages: ['eng'], supportsCharset: true,
    create: () => ({ read: () => 'Indiana' }),
  });
  try {
    await extractor.loadForms(asset(''), asset('-in'));
    for (const type of [undefined, ElementType.LABEL]) {
      const result = await extractor.extractElement({
        name: 'state', type, read: 'ocr', charset: 'text', variants: { indiana },
      });
      expect(result).toMatchObject({ variant: 'indiana', value: 'Indiana', isEmpty: false });
    }
  } finally {
    await extractor.dispose();
  }
});

test('an action rectangle cannot turn a shared label into proof of button state', async ({ page }, info) => {
  await ensureCvReady();
  await page.setViewportSize({ width: 320, height: 120 });
  const extractor = new FieldExtractor(new OCRUtil());
  try {
    const render = (color: string) => page.setContent(
      `<div style="width:180px;height:48px;background:${color}"><div style="width:80px;height:48px;background:#888;color:white">Status</div></div>`,
    );
    await render('black');
    const template = info.outputPath('on.png');
    await page.screenshot({ path: template, clip: { x: 8, y: 8, width: 180, height: 48 } });
    await render('white');
    const shot = info.outputPath('off.png');
    await page.screenshot({ path: shot });
    const config = {
      name: 'status', type: ElementType.BUTTON, variants: { on: { template } },
      ocrRect: { x: 80, y: 0, width: 100, height: 48 },
    };
    await extractor.loadForms(shot, shot);
    for (const result of [
      await extractor.locateOnScreenshot(shot, config),
      await extractor.extractElement(config, { locateOnly: true }),
    ]) {
      expect(result.variant).toBeUndefined();
      expect(result.variantRejection).toContain('Weak');
    }
  } finally {
    await extractor.dispose();
  }
});

test('alternate images preserve default label reads and explicit control OCR', async ({ page }, info) => {
  await ensureCvReady();
  const extractor = new FieldExtractor(new OCRUtil(), false, {
    name: 'label reader', languages: ['eng'], supportsCharset: true,
    create: () => ({ read: () => 'Indiana' }),
  });
  try {
    await extractor.loadForms(asset(''), asset('-in'));
    for (const type of [ElementType.LABEL, ElementType.MESSAGE]) {
      for (const read of [undefined, 'ocr'] as const) {
        const result = await extractor.extractElement({
          name: 'state', type, read, templatePath: [asset('-il'), asset('-in')],
        });
        expect(result).toMatchObject({ value: 'Indiana', isEmpty: false });
      }
    }
    const src = 'data:image/png;base64,' + readFileSync(asset('-in')).toString('base64');
    await page.setContent(`<body style="margin:0"><img src="${src}"></body>`);
    const screen = ScreenResult.bind(page, extractor, {
      name: 'controls', blankScreenPath: asset(''),
      elementConfigs: [ElementType.BUTTON, ElementType.ICON].map(type => ({
        name: type, type, read: 'ocr', templatePath: [asset('-il'), asset('-in')],
      })),
    }, info.outputDir);
    await screen.refresh();
    for (const type of [ElementType.BUTTON, ElementType.ICON]) {
      await screen.element(type).toHaveText('Indiana', { timeout: 0 });
    }
  } finally {
    await extractor.dispose();
  }
});
