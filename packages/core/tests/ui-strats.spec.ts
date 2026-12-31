import { test, expect } from '@playwright/test';
import path from 'node:path';
import { ensureOcrRuntime } from '../src/screen.js';
import { getOCRUtil, cleanupOCR } from '../src/utils/ocr.js';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { Strategies } from '../src/strategies.js';
import { ElementType, type ElementConfig } from '../src/types.js';

test('UI Strats compares verified dropdown interactions on the canvas desktop', async ({ page }, info) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  // The evaluator makes a reference capture at one known position.
  await page.addInitScript(() => { Math.random = () => 0.5; });
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  await page.mouse.click(290, 240);
  await page.screenshot({ path: info.outputPath('launcher.png') });
  await page.mouse.click(150, 280);
  const blank = info.outputPath('dropdowns-before.png');
  await page.screenshot({ path: blank });

  const root = path.dirname(blank);
  const x = 110;
  const y = 104;
  const order = ['Email', 'Phone', 'Mail'];
  const strategies = {
    keyboard: Strategies.SelectOption.keyboard(),
    arrows: Strategies.SelectOption.arrowKeys(order),
    pointer: Strategies.SelectOption.visualMenu(),
  };
  const controls = [
    { name: 'typeToSelect', left: 32, top: 142, supports: ['keyboard'] },
    { name: 'arrowKeys', left: 350, top: 142, supports: ['arrows'] },
    { name: 'multiInput', left: 668, top: 142, supports: ['keyboard', 'arrows', 'pointer'] },
    { name: 'pointerMenu', left: 32, top: 360, supports: ['pointer'] },
    { name: 'disabled', left: 350, top: 360, supports: [] },
  ];
  const elementConfigs: ElementConfig[] = [];
  for (const { name, left, top } of controls) {
    const templatePath = info.outputPath(name + '.png');
    await page.screenshot({ path: templatePath, clip: { x: x + left - 2, y: y + top - 13, width: 240, height: 53 } });
    elementConfigs.push({
      name, templatePath, type: ElementType.DROPDOWN, options: order,
      // One text-only crop deliberately leaves out the right side of the field.
      ocrSource: 'live', ocrRect: { x: 10, y: 67, width: name === 'pointerMenu' ? 150 : 190, height: 24 },
    });
  }
  await ensureOcrRuntime();
  const extractor = new FieldExtractor(await getOCRUtil());
  try {
    const screen = ScreenResult.bind(page, extractor, {
      name: 'dropdowns', blankScreenPath: blank, elementConfigs,
    }, root);
    for (const { name, supports } of controls) {
      for (const [method, strategy] of Object.entries(strategies)) {
        await test.step(`${name} / ${method}`, async () => {
          const control = screen.element(name);
          await control.toHaveValue('Email');
          if (supports.includes(method)) {
            await control.selectOption('Phone', { strategy });
            await control.toHaveValue('Phone');
          } else {
            const failure = name === 'disabled' && method === 'pointer'
              ? /Expected one menu option "Phone".*found 0/
              : /Actual: "Email"/i;
            await expect(control.selectOption('Phone', { strategy, timeout: 0 })).rejects.toThrow(failure);
            await control.toHaveValue('Email');
          }
          await page.mouse.click(x + 820, y + 27);
          await control.toHaveValue('Email');
        });
      }
    }
    await page.mouse.click(x + 700, y + 208);
    await page.screenshot({ path: info.outputPath('dropdowns-menu.png') });
    await page.keyboard.press('Escape');

    await page.mouse.click(x + 50, y + 27);
    await page.mouse.click(x + 918, y + 27);
    // Reopen at a different position and reuse the original visual assets.
    await page.evaluate(() => { Math.random = () => 0.75; });
    await page.mouse.click(290, 240);
    await page.mouse.click(250, 321);
    await screen.refresh();
    const multi = screen.element('multiInput');
    await multi.toHaveValue('Email');
    await multi.selectOption('Mail', { strategy: strategies.arrows });

    // An uncertain option must leave the selected value alone.
    const ocr = await getOCRUtil();
    const read = ocr.extractPageWords;
    try {
      ocr.extractPageWords = async (...args) =>
        (await read.apply(ocr, args)).map(word => ({ ...word, confidence: 20 }));
      await expect(multi.selectOption('Phone', { strategy: strategies.pointer }))
        .rejects.toThrow(/insufficient OCR confidence/);
    } finally {
      ocr.extractPageWords = read;
    }
    await page.keyboard.press('Escape');
    await multi.toHaveValue('Mail');
  } finally {
    extractor.cleanup();
    await cleanupOCR();
  }
});

test('UI Strats reads checkbox states and keeps check and uncheck idempotent', async ({ page }, info) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.addInitScript(() => { Math.random = () => 0.5; });
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  await page.mouse.click(290, 240);
  await page.mouse.click(520, 280);

  const blank = info.outputPath('checkboxes-before.png');
  await page.screenshot({ path: blank });
  const controls = [
    { name: 'darkCheckmark', left: 32 },
    { name: 'blueFill', left: 350 },
    { name: 'whiteCheckmark', left: 668 },
  ];
  const hasCheckedPixels = (left: number) => page.evaluate(({ x, y }) => {
    const context = document.querySelector('canvas')!.getContext('2d')!;
    const { data } = context.getImageData(x, y, 14, 14);
    return data.some((value, index) => index % 4 === 0 && value < 180);
  }, { x: 110 + left + 3, y: 104 + 190 + 3 });
  const elementConfigs: ElementConfig[] = [];
  for (const { name, left } of controls) {
    const templatePath = info.outputPath(name + '.png');
    // Use the stable label as the template and read the checkbox just below it.
    await page.screenshot({ path: templatePath, clip: { x: 110 + left - 2, y: 104 + 143, width: 230, height: 30 } });
    elementConfigs.push({
      name, templatePath, type: ElementType.CHECKBOX,
      ocrRect: { x: 2, y: 47, width: 20, height: 20 },
    });
  }
  await ensureOcrRuntime();
  const extractor = new FieldExtractor(await getOCRUtil());
  try {
    const screen = ScreenResult.bind(page, extractor, {
      name: 'checkboxes', blankScreenPath: blank, elementConfigs,
    }, path.dirname(blank));
    for (const { name, left } of controls) {
      await test.step(name, async () => {
        const checkbox = screen.element(name);
        await checkbox.toBeUnchecked();
        await checkbox.uncheck();
        await checkbox.toBeUnchecked();

        await checkbox.check();
        await checkbox.check();
        expect(await hasCheckedPixels(left)).toBe(true);
        await checkbox.toBeChecked();
      });
    }
    await page.screenshot({ path: info.outputPath('checkboxes-checked.png') });

    for (const { name, left } of controls) {
      const checkbox = screen.element(name);
      await checkbox.uncheck();
      await screen.element(name).uncheck();
      expect(await hasCheckedPixels(left)).toBe(false);
      await checkbox.toBeUnchecked();
    }
    await screen.element('blueFill').check();
    await screen.element('blueFill').toBeChecked();
    await page.mouse.click(930, 131);
    await screen.refresh();
    await screen.element('blueFill').toBeUnchecked();
  } finally {
    extractor.cleanup();
    await cleanupOCR();
  }
});
