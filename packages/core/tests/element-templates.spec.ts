import { expect, test } from '@playwright/test';
import { mkdir, stat } from 'node:fs/promises';
import { FieldExtractor } from '../src/field-extractor.js';
import { defineScreen } from '../src/screen-config.js';
import { ScreenResult } from '../src/screen-result.js';
import { ElementType, LiveValueUnavailableError, ValueReadConfigurationError } from '../src/types.js';
import { ensureCvReady } from '../src/utils/vision.js';
import { OCRUtil } from '../src/utils/ocr.js';

test('one Lab element finds either wording in a single capture and rejects Save', async ({ page }, info) => {
  await ensureCvReady();
  await mkdir(info.outputPath('templates'));
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  // Author and control the fixture. Runtime interactions below only use the screen.
  await page.mouse.click(400, 230);
  const clip = { x: 800, y: 520, width: 180, height: 48 };
  const missing = info.outputPath('missing.png');
  await page.screenshot({ path: missing });
  await page.screenshot({ path: info.outputPath('templates/flat.png'), clip: { x: 10, y: 10, width: 20, height: 20 } });
  await page.mouse.click(870, 540);
  await page.screenshot({ path: info.outputPath('blank.png') });
  await page.screenshot({ clip, path: info.outputPath('templates/classic.png') });
  await page.mouse.click(320, 290);
  await page.screenshot({ clip, path: info.outputPath('templates/modern.png') });
  await page.mouse.click(770, 110);
  const moved = info.outputPath('moved.png');
  await page.screenshot({ path: moved });

  const define = (template: string | readonly string[]) => defineScreen({
    name: 'lab', baseDir: info.outputDir,
    elements: [{ name: 'saving', type: ElementType.BUTTON, template }],
  });
  const config = define(['classic.png', 'modern.png']);
  const extractor = new FieldExtractor(new OCRUtil());
  const screen = ScreenResult.bind(page, extractor, config, info.outputDir);
  const saving = screen.element('saving');
  const screenshot = page.screenshot.bind(page);
  let captures = 0;
  page.screenshot = async options => {
    captures++;
    return screenshot(options);
  };
  try {
    await saving.toBeVisible();
    expect(saving.info().appearance?.matched?.file).toBe(info.outputPath('templates/modern.png'));
    expect(saving.info().appearance?.candidates).toHaveLength(2);
    expect(captures).toBe(1);
    expect(saving.info().location).toEqual({ ...clip, x: 936, y: 592 });
    expect(saving.info().variant).toBeUndefined();
    await page.mouse.click(256 + 60, 152 + 210);
    captures = 0;
    await saving.toBeVisible();
    expect(saving.info().appearance?.matched?.file).toBe(info.outputPath('templates/classic.png'));
    expect(saving.info().appearance?.candidates).toHaveLength(2);
    expect(captures).toBe(1);
    expect(saving.info().confidence).toBeGreaterThan(0.99);
    await page.mouse.click(256 + 200, 152 + 450);
    await saving.toBeHidden();
    expect(saving.info().appearance?.matched).toBeUndefined();

    const single = define('classic.png').elementConfigs[0]!;
    const both = config.elementConfigs[0]!;
    expect((await extractor.locateOnScreenshot(moved, single)).confidence).toBeLessThan(0.7);
    expect((await extractor.locateOnScreenshot(moved, both)).confidence).toBeGreaterThan(0.99);
    const flat = define(['modern.png', 'flat.png']).elementConfigs[0]!;
    await expect(extractor.locateOnScreenshot(missing, flat)).rejects.toThrow(/saving.*constant-color.*flat/);
    const broken = define(['modern.png', 'missing-file.png']).elementConfigs[0]!;
    await expect(extractor.locateOnScreenshot(moved, broken)).rejects.toThrow(/saving.*missing-file/);

    for (const element of [single, both]) {
      const files = typeof element.templatePath === 'string' ? [element.templatePath] : element.templatePath!;
      const bytes = (await Promise.all(files.map(file => stat(file)))).reduce((sum, file) => sum + file.size, 0);
      const samples = [];
      for (let i = 0; i < 7; i++) {
        const start = performance.now();
        await extractor.locateOnScreenshot(moved, element);
        samples.push(performance.now() - start);
      }
      console.log('Offline lookup', { count: files.length, bytes, medianMs: samples.sort((a, b) => a - b)[3] });
    }
  } finally {
    await extractor.dispose();
  }
});

test('a scoped click ignores a perfect match outside the preview and uses the winning image size', async ({ page }, info) => {
  await ensureCvReady();
  await mkdir(info.outputPath('templates'));
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  await page.mouse.click(400, 230);
  const capture = (name: string, x: number, y: number, width: number, height: number) =>
    page.screenshot({ path: info.outputPath('templates', name), clip: { x, y, width, height } });
  // The left panel provides an exact decoy. Only the star is inside the preview.
  await capture('decoy.png', 148, 270, 128, 34);
  const original = await capture('star.png', 910, 192, 58, 54);
  await capture('preview.png', 440, 168, 572, 444);
  // Deliberately smaller than the section. Live matching must stay scoped.
  await page.screenshot({ path: info.outputPath('blank.png'), clip: { x: 910, y: 192, width: 58, height: 54 } });
  const config = defineScreen({
    name: 'project', baseDir: info.outputDir, elements: [{
      name: 'favorite', type: ElementType.ICON, section: 'preview.png',
      template: ['decoy.png', 'star.png'],
    }],
  });
  const extractor = new FieldExtractor(new OCRUtil());
  try {
    const screen = ScreenResult.bind(page, extractor, config, info.outputDir);
    const single = (template: string, section?: string) => ScreenResult.bind(page, extractor, defineScreen({
      name: 'single', baseDir: info.outputDir, elements: [{ name: 'target', template, ...(section && { section }) }],
    }), info.outputDir).element('target');
    await single('decoy.png').toHaveAppearance('decoy.png', { timeout: 0 });
    for (const section of ['preview.png', 'star.png']) {
      await expect(single('decoy.png', section).toHaveAppearance('decoy.png', { timeout: 0 }))
        .rejects.toThrow(/expected appearance/);
    }
    await capture('flat.png', 1, 1, 1, 1);
    await expect(single('flat.png').toHaveAppearance('flat.png', { timeout: 0 })).rejects.toThrow(/constant-color/);
    const favorite = screen.element('favorite');
    await favorite.toHaveAppearance('star.png', { timeout: 0 });
    await favorite.toBeVisible();
    expect(favorite.info().location).toEqual({ x: 910, y: 192, width: 58, height: 54 });
    await page.mouse.click(770, 110);
    const before = await capture('before.png', 1046, 264, 58, 54);
    expect(before.equals(original)).toBe(true);
    await favorite.click({ timeout: 0 });
    const toggled = await capture('toggled.png', 1046, 264, 58, 54);
    expect(toggled.equals(original)).toBe(false);
  } finally {
    await extractor.dispose();
  }
});

test('changing an anchor across frames keeps separate reference and live locations', async ({ page }, info) => {
  await ensureCvReady();
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  await page.mouse.click(400, 230);
  await page.mouse.click(870, 540);
  const blank = info.outputPath('classic.png');
  const live = info.outputPath('modern.png');
  const first = info.outputPath('first.png');
  const second = info.outputPath('second.png');
  await page.screenshot({ path: blank });
  await page.screenshot({ path: first, clip: { x: 800, y: 520, width: 180, height: 48 } });
  await page.mouse.click(320, 290);
  await page.mouse.click(770, 110);
  await page.screenshot({ path: live });
  await page.screenshot({ path: second, clip: { x: 936, y: 592, width: 180, height: 48 } });
  const extractor = new FieldExtractor(new OCRUtil());
  try {
    await extractor.loadForms(blank, live);
    const result = await extractor.extractElement({
      name: 'project', type: ElementType.FIELD, templatePath: [first, second],
      ocrRect: { x: -328, y: -212, width: 508, height: 48 },
    });
    expect(result.blankLocation).toMatchObject({ x: 800, y: 520 });
    expect(result.location).toMatchObject({ x: 936, y: 592 });
    expect(result.value).toBe('');
  } finally {
    await extractor.dispose();
  }
});

test('resized controls ignore inherited field reads and compare only configured parts', async ({ page }, info) => {
  await ensureCvReady();
  const blankScreenPath = info.outputPath('blank.png');
  const live = info.outputPath('live.png');
  const small = info.outputPath('small.png');
  const large = info.outputPath('large.png');
  await page.setContent('<div style="width:100px;height:40px;background:#ddd;border:2px solid black">Ada</div>');
  const box = page.locator('div');
  await page.screenshot({ path: blankScreenPath });
  await box.screenshot({ path: small });
  await box.evaluate(node => { node.style.width = '160px'; node.style.height = '65px'; node.style.background = '#ccc'; });
  await page.screenshot({ path: live });
  await box.screenshot({ path: large });
  const templatePath = [small, large];
  const extractor = new FieldExtractor(new OCRUtil(), false, {
    name: 'test', languages: ['eng'], supportsCharset: true, create: () => ({ read: () => 'Ada' }),
  });
  try {
    for (const initRead of ['ocr', 'clipboard'] as const) {
      const screen = ScreenResult.bind(page, extractor, {
        name: 'form', blankScreenPath,
        elementConfigs: [ElementType.BUTTON, ElementType.ICON, ElementType.LABEL].map(type => ({ name: type, type, templatePath })),
      }, info.outputDir, { initRead });
      await screen.refresh();
      expect(screen.element(ElementType.LABEL).info().valueState).toBe('unavailable');
      for (const name of [ElementType.BUTTON, ElementType.ICON]) {
        expect(screen.element(name).info().location.width).toBe(164);
      }
    }
    await extractor.loadForms(blankScreenPath, live);
    const heading = { name: 'heading', type: ElementType.LABEL, templatePath };
    await expect(extractor.extractElement(heading)).rejects.toThrow(LiveValueUnavailableError);
    const comparison = await extractor.extractElements([heading]);
    expect(comparison).toMatchObject({ totalElements: 1, emptyElements: 0, filledElements: 0 });
    expect(comparison.elements[0]).toMatchObject({
      valueState: 'unavailable', location: { width: 164 }, blankLocation: { width: 104 },
      appearance: { matched: { file: large } },
    });
    await expect(extractor.extractElement({ ...heading, read: 'ocr' })).rejects.toThrow(LiveValueUnavailableError);
    await expect(extractor.extractElement({ ...heading, ocrSource: 'changes' })).rejects.toThrow(ValueReadConfigurationError);
    const field = { name: 'customer', type: ElementType.FIELD, templatePath };
    await expect(extractor.extractElement(field)).rejects.toThrow(ValueReadConfigurationError);
    const result = await extractor.extractElement({ ...field, parts: [
      { name: 'name', x: 2, y: 2, width: 60, height: 25, ocrSource: 'live' },
      { name: 'unchanged', x: 65, y: 2, width: 25, height: 25 },
    ] });
    expect(result.parts?.map(part => part.value)).toEqual(['Ada', '']);

    // The wider live image has room for this part, the blank reference does not.
    await extractor.loadForms(small, live);
    const extra = { name: 'extra', x: 110, y: 2, width: 25, height: 25 };
    await expect(extractor.extractElement({ ...field, parts: [extra] }))
      .rejects.toThrow(/extra.*blank reference screenshot/);
    await expect(extractor.extractElement({ ...field, parts: [{ ...extra, ocrSource: 'live' }] }))
      .resolves.toMatchObject({ parts: [{ name: 'extra' }] });
  } finally {
    await extractor.dispose();
  }
});
