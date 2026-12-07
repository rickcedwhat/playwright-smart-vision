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
  const elementConfigs: ElementConfig[] = [];
  for (const [name, left, top] of [
    ['typeToSelect', 32, 142], ['arrowKeys', 510, 142], ['pointerMenu', 32, 360], ['disabled', 510, 360],
  ] as const) {
    const templatePath = info.outputPath(name + '.png');
    await page.screenshot({ path: templatePath, clip: { x: x + left - 2, y: y + top - 13, width: 240, height: 53 } });
    elementConfigs.push({
      name, templatePath, type: ElementType.DROPDOWN, options: order,
      ocrSource: 'live', ocrRect: { x: 10, y: 67, width: 190, height: 24 },
    });
  }
  await ensureOcrRuntime();
  const extractor = new FieldExtractor(await getOCRUtil());
  try {
    const screen = ScreenResult.bind(page, extractor, {
      name: 'dropdowns', blankScreenPath: blank, elementConfigs,
    }, root);
    const type = screen.element('typeToSelect');
    const arrows = screen.element('arrowKeys');
    const pointer = screen.element('pointerMenu');
    const disabled = screen.element('disabled');
    const keyboard = Strategies.SelectOption.keyboard();
    const arrowKeys = Strategies.SelectOption.arrowKeys(order);

    await type.selectOption('Phone', { strategy: keyboard });
    await expect(arrows.selectOption('Phone', { strategy: keyboard, timeout: 0 })).rejects.toThrow(/Actual: "Email"/i);
    await page.keyboard.press('Escape');
    await arrows.selectOption('Mail', { strategy: arrowKeys });
    await arrows.selectOption('Phone', { strategy: arrowKeys });
    await pointer.selectOption('Phone', { strategy: Strategies.SelectOption.visualMenu({ x: -10, y: 32, width: 280, height: 90 }) });
    await expect(disabled.selectOption('Mail', { strategy: arrowKeys, timeout: 0 })).rejects.toThrow(/Actual: "Email"/i);
    await disabled.toHaveValue('Email');
    await page.screenshot({ path: info.outputPath('dropdowns-after.png') });

    await page.mouse.click(x + 820, y + 27);
    for (const element of [type, arrows, pointer, disabled]) await element.toHaveValue('Email');
    await page.mouse.click(x + 50, y + 27);
    await page.mouse.click(x + 918, y + 27);
    // Reopen at a different position and reuse the original visual assets.
    await page.evaluate(() => { Math.random = () => 0.75; });
    await page.mouse.click(290, 240);
    await page.mouse.click(250, 321);
    await screen.refresh();
    await arrows.toHaveValue('Email');
    await arrows.selectOption('Mail', { strategy: arrowKeys });
  } finally {
    extractor.cleanup();
    await cleanupOCR();
  }
});
