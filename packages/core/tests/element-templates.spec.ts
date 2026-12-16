import { expect, test } from '@playwright/test';
import { mkdir, stat } from 'node:fs/promises';
import { FieldExtractor } from '../src/field-extractor.js';
import { defineScreen } from '../src/screen-config.js';
import { ScreenResult } from '../src/screen-result.js';
import { ElementType } from '../src/types.js';
import { ensureCvReady } from '../src/utils/vision.js';
import { OCRUtil } from '../src/utils/ocr.js';

test('one Lab element finds either wording in a single capture and rejects Save', async ({ page }, info) => {
  await ensureCvReady();
  await mkdir(info.outputPath('templates'));
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  // Author and control the fixture. Runtime interactions below only use the screen.
  await page.mouse.click(400, 230);
  const clip = { x: 800, y: 520, width: 180, height: 48 };
  await page.screenshot({ path: info.outputPath('missing.png') });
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
    expect(captures).toBe(1);
    expect(saving.info().location).toEqual({ ...clip, x: 936, y: 592 });
    expect(saving.info().variant).toBeUndefined();
    await page.mouse.click(256 + 60, 152 + 210);
    captures = 0;
    await saving.toBeVisible();
    expect(captures).toBe(1);
    expect(saving.info().confidence).toBeGreaterThan(0.99);
    await page.mouse.click(256 + 200, 152 + 450);
    await saving.toBeHidden();

    const single = define('classic.png').elementConfigs[0]!;
    const both = config.elementConfigs[0]!;
    expect((await extractor.locateOnScreenshot(moved, single)).confidence).toBeLessThan(0.7);
    expect((await extractor.locateOnScreenshot(moved, both)).confidence).toBeGreaterThan(0.99);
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
