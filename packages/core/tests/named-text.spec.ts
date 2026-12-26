import { expect, test } from '@playwright/test';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { ensureOcrRuntime } from '../src/screen.js';
import { cleanupOCR, getOCRUtil } from '../src/utils/ocr.js';
import { ElementType } from '../src/types.js';

test('named text rejects extra words read by OCR and clipboard', async ({ page }, info) => {
  await page.goto('/');
  await page.setContent('<input style="font:32px Arial;width:420px;padding:12px;border:0" value="Settings saved twice">');
  const templatePath = info.outputPath('message.png');
  const blankScreenPath = info.outputPath('screen.png');
  await page.locator('input').screenshot({ path: templatePath });
  await page.screenshot({ path: blankScreenPath });
  await ensureOcrRuntime();
  const extractor = new FieldExtractor(await getOCRUtil());
  try {
    const screen = ScreenResult.bind(page, extractor, {
      name: 'notifications', blankScreenPath,
      elementConfigs: [{
        name: 'message', type: ElementType.LABEL, templatePath, ocrSource: 'live',
        ocrRect: { x: 0, y: 0, width: 420, height: 58 },
      }],
    }, info.outputDir);
    await screen.refresh();
    const message = screen.element('message');
    // Prove that the crop included the extra word before testing equality.
    expect(message.value()).toBe('Settings saved twice');
    await message.toContainText('Settings saved', { timeout: 0 });
    await message.toHaveText('Settings saved twice', { timeout: 0 });
    await expect(message.toHaveText('Settings saved', { timeout: 0 })).rejects.toThrow(/Actual: "Settings saved twice"/);

    // Trailing spaces change the clipboard read without changing the visible glyphs.
    await page.locator('input').fill('Settings saved twice  ');
    await message.toHaveText('Settings saved twice', { read: 'clipboard' });
    await page.keyboard.press('ArrowLeft'); // Clear the selection before matching the field again.
    await expect(message.toHaveText('Settings saved', { read: 'clipboard' }))
      .rejects.toThrow(/Actual: "Settings saved twice  "/);
  } finally {
    extractor.cleanup();
    await cleanupOCR();
  }
});
