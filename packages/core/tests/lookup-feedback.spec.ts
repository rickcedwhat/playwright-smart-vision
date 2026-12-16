import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { ElementType } from '../src/types.js';
import { OCRUtil } from '../src/utils/ocr.js';
import { ensureCvReady } from '../src/utils/vision.js';

test('a failed click and a hidden wait preserve separate frames and restore the app', async ({ page }, info) => {
  await page.setContent(`<style>button{width:190px;height:48px;font:bold 18px sans-serif;border:0;background:#eee}</style>
    <h1>Customer lookup</h1><button onclick="this.remove()">Search customers</button>`);
  const button = page.locator('button');
  const blankScreenPath = info.outputPath('blank.png');
  const templatePath = info.outputPath('customers.png');
  await page.screenshot({ path: blankScreenPath });
  await button.screenshot({ path: templatePath });
  const alternate = info.outputPath('clients.png');
  await button.evaluate(el => { el.textContent = 'Find clients'; });
  await button.screenshot({ path: alternate });
  await ensureCvReady();
  const extractor = new FieldExtractor(new OCRUtil());
  try {
    const screen = ScreenResult.bind(page, extractor, {
      name: 'crm', blankScreenPath,
      elementConfigs: [{ name: 'searchCustomers', templatePath: [templatePath, alternate], type: ElementType.BUTTON }],
    }, info.outputDir);
    const target = screen.element('searchCustomers');
    await button.evaluate(el => { el.textContent = 'Search by VIN'; });
    const pages = page.context().pages();
    await page.evaluate(() => {
      new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) {
          if (node instanceof HTMLIFrameElement && node.srcdoc) document.body.dataset.sawFeedback = 'yes';
        }
      }).observe(document.documentElement, { childList: true, subtree: true });
    });
    const before = await page.screenshot();
    await expect(target.click({ timeout: 400 })).rejects.toThrow(/searchCustomers.*visible.*\nSee render feedback/);
    expect(await page.screenshot()).toEqual(before);
    expect(await page.locator('body').getAttribute('data-saw-feedback')).toBeNull();
    expect(page.context().pages()).toEqual(pages);
    await expect(page.locator('iframe')).toHaveCount(0);
    const attachments = (suffix: string) => info.attachments.filter(a => a.name.endsWith(suffix));
    const html = attachments('visual lookup.html')[0]!.body!.toString();
    expect(html).toContain('Best candidate in final frame');
    expect(html).toContain('Download candidate PNG');
    expect(attachments('visual lookup')[0]!.contentType).toBe('image/png');
    const details = () => attachments('lookup details').map(a => JSON.parse(a.body!.toString()));
    const [first] = details();
    expect(first.templates.map((entry: { file: string }) => entry.file)).toEqual([templatePath, alternate]);
    expect(html).toContain('Appearance 1');
    expect(html).toContain('Appearance 2');
    expect(first.candidate.confidence).toBeLessThan(first.threshold);
    await button.evaluate(el => { el.textContent = 'Search customers'; });
    await expect(target.waitFor({ visible: false, timeout: 400 })).rejects.toThrow(/not hidden/);
    const second = details()[1];
    expect(second.expected).toBe('hidden');
    expect(second.screenshot).not.toBe(first.screenshot);
    expect(await readFile(first.screenshot)).toEqual(before);
    expect(await readFile(second.screenshot)).toEqual(await page.screenshot());
    await expect(page.locator('iframe')).toHaveCount(0);
    await target.click();
    await expect(button).toHaveCount(0);
    expect(details()).toHaveLength(2);
  } finally {
    extractor.cleanup();
  }
});
