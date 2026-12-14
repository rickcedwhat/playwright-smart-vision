import { expect, test } from '@playwright/test';
import { mkdir, writeFile, symlink } from 'node:fs/promises';
import { configure, resetGlobalConfig } from '../src/configure.js';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { ElementType } from '../src/types.js';
import { OCRUtil } from '../src/utils/ocr.js';
import { ensureCvReady } from '../src/utils/vision.js';

for (const saved of [true, false]) {
  test(saved ? 'suggests VIN and only clicks it when requested' : 'rejects lookalikes and offers a candidate download', async ({ page }, info) => {
    const root = info.outputPath('screens');
    const template = (file: string) => info.outputPath('screens', 'crm', 'templates', file);
    await mkdir(info.outputPath('screens', 'crm', 'templates'), { recursive: true });
    await page.setContent(`<style>button{width:190px;height:48px;font:bold 18px sans-serif;border:0;background:#eee}</style>
      <h1>Customer lookup</h1><button onclick="this.remove()">Search customers</button>`);
    const button = page.locator('button');
    const blankScreenPath = info.outputPath('blank.png');
    await page.screenshot({ path: blankScreenPath });
    await button.screenshot({ path: template('customers.png') });
    await button.evaluate(el => { el.textContent = 'Search by ID'; });
    await button.screenshot({ path: template('id.png') });
    await button.evaluate(el => { el.textContent = ''; });
    await button.screenshot({ path: template('flat.png') });
    await button.evaluate(el => { el.textContent = 'Search by VIN'; });
    const vin = await button.screenshot({ path: template('vin.png') });
    await writeFile(info.outputPath('outside.png'), vin);
    await symlink(info.outputPath('outside.png'), template('escape.png'));
    await writeFile(info.outputPath('screens', 'crm', 'index.json'), JSON.stringify({ elements: [
      { name: 'searchCustomers', filename: 'customers.png', variants: { other: { filename: 'vin.png' } } },
      { name: 'searchById', filename: 'id.png' },
      { name: 'empty', filename: 'flat.png' },
      ...(!saved ? [{ name: 'escape', filename: 'escape.png' }] : []),
      ...(saved ? [{ name: 'searchByVin', variants: { enabled: { filename: 'vin.png' } } }] : []),
    ] }));
    await ensureCvReady();
    const extractor = new FieldExtractor(new OCRUtil());
    await configure({ storage: { root } });
    try {
      const screen = ScreenResult.bind(page, extractor, {
        name: 'crm', blankScreenPath,
        elementConfigs: [
          { name: 'searchCustomers', templatePath: template('customers.png'), type: ElementType.BUTTON },
          { name: 'searchByVin', templatePath: template('vin.png'), type: ElementType.BUTTON },
        ],
      }, info.outputDir);
      await expect(screen.element('searchCustomers').click({ timeout: 400 })).rejects.toThrow(
        saved ? /Possible saved match: crm.searchByVin/ : /searchCustomers.*not visible/);
      await expect(button).toHaveText('Search by VIN');
      const body = (suffix: string) => info.attachments.find(a => a.name.endsWith(suffix))!.body!.toString();
      const { suggestions } = JSON.parse(body('lookup details'));
      expect(suggestions.complete).toBe(saved); // Negative case skips an escaping symlink.
      expect(suggestions.matches.map((m: { element: string }) => m.element)).toEqual(saved ? ['searchByVin'] : []);
      const html = body('visual lookup.html');
      if (saved) {
        expect(html).toContain(vin.toString('base64'));
        expect(body('repair prompt')).toContain('crm.searchByVin (enabled)');
        expect(html).not.toContain('Download candidate');
        await screen.element('searchByVin').click();
        await expect(button).toHaveCount(0);
      } else {
        expect(html).toContain('Download candidate');
        expect(html).not.toContain('Possible saved match');
      }
    } finally {
      resetGlobalConfig();
      extractor.cleanup();
    }
  });
}
