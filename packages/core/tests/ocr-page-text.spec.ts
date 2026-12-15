import { ensureOcrRuntime } from '../src/screen.js';
import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { PNG } from 'pngjs';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { cleanupOCR, getOCRUtil } from '../src/utils/ocr.js';

test('finds and clicks Save when sparse full-screen OCR omits the bright button label', async ({ page }, info) => {
  const image = await fs.readFile(new URL('./fixtures/crm-save-ocr.png', import.meta.url));
  const source = PNG.sync.read(image);
  const crop = new PNG({ width: 102, height: 38 });
  PNG.bitblt(source, crop, 370, 532, 102, 38, 0, 0);
  const ocr = await getOCRUtil();
  const extractor = new FieldExtractor(ocr);
  try {
    const sparse = await ocr.extractPageWords(image);
    expect(sparse.some(word => /^save$/i.test(word.text))).toBe(false);
    const originalAda = sparse.find(word => /^ada$/i.test(word.text));
    expect(originalAda).toBeDefined();
    expect((await ocr.extractPageWords(PNG.sync.write(crop))).some(word => /^save$/i.test(word.text))).toBe(true);

    await page.setViewportSize({ width: source.width, height: source.height });
    await page.setContent(`<style>body{margin:0}img{display:block}</style><img src="data:image/png;base64,${image.toString('base64')}">`);
    await page.evaluate(() => {
      document.addEventListener('click', event => {
        if (event.clientX >= 370 && event.clientX <= 471 && event.clientY >= 532 && event.clientY <= 569) {
          document.body.dataset.saveClicked = 'yes';
        }
      });
    });
    const screen = ScreenResult.bind(page, extractor, {
      name: 'crm-save', blankScreenPath: info.outputPath('crm-save-text-live.png'), elementConfigs: [],
    }, info.outputDir);
    const save = await screen.getByText('Save', { timeout: 0 });
    await save.click();
    await expect(page.locator('body')).toHaveAttribute('data-save-clicked', 'yes');
    await expect(screen.getAllByText('Save')).resolves.toHaveLength(1);
    await screen.toContainText('Save', { timeout: 0 });

    const ada = await screen.getByText('Ada', { timeout: 0 });
    expect(originalAda).toMatchObject(ada.bounds());
  } finally {
    extractor.cleanup();
    await cleanupOCR();
  }
});

test('reads the exact VIN below the header from the CRM trial and rechecks before clicking', async ({ page }, info) => {
  const image = await fs.readFile(new URL('./fixtures/crm-vin.png', import.meta.url));
  const source = PNG.sync.read(image);
  await ensureOcrRuntime();
  const vin = '1HGBH41JXMN109186';
  const ocr = await getOCRUtil();
  try {
    await page.setViewportSize({ width: source.width, height: source.height });
    await page.setContent(`<style>body{margin:0}</style><img src="data:image/png;base64,${image.toString('base64')}">`);
    const header = info.outputPath('vin-header.png');
    await page.screenshot({ path: header, clip: { x: 524, y: 231, width: 29, height: 15 } });
    await page.evaluate(() => {
      document.addEventListener('click', event => {
        if (event.clientX >= 529 && event.clientX < 666 && event.clientY >= 272 && event.clientY < 282) {
          document.body.dataset.hit = 'vin';
        }
      });
    });
    const screen = ScreenResult.bind(page, new FieldExtractor(ocr), {
      name: 'crm', blankScreenPath: info.outputPath('blank.png'),
      elementConfigs: [{ name: 'vinHeader', templatePath: header }],
    }, info.outputDir);
    const rows = screen.below('vinHeader');
    const result = await rows.getByText(vin, { strict: true, timeout: 0 });
    expect(result.text()).toBe(vin);
    await result.click();
    await expect(page.locator('body')).toHaveAttribute('data-hit', 'vin');
    expect(await rows.getAllByText(vin.slice(0, -1) + '7')).toHaveLength(0);
    expect(await screen.above('vinHeader').getAllByText(vin)).toHaveLength(0);
  } finally { await cleanupOCR(); }
});
