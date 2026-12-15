import { expect } from '@playwright/test';
import { createFixture } from '@rickcedwhat/playwright-smart-vision';
import { validateRead } from '@rickcedwhat/playwright-smart-vision/author';
import fs from 'node:fs';
import path from 'node:path';
import { rapid } from './rapid.js';

const test = createFixture();
test.use({ ocrReader: rapid, viewport: { width: 1200, height: 800 } });

for (const units of [24, 0]) {
  test(`Inventory shows ${units} units`, async ({ page, vision }, info) => {
    const library = info.outputPath('screens');
    const dir = path.join(library, 'inventory');
    const source = path.resolve('images', 'stock-' + units + '.png');
    const template = path.join(dir, 'templates', 'title.png');
    fs.mkdirSync(path.dirname(template), { recursive: true });
    fs.copyFileSync('images/warehouse-title-gold.png', template);
    fs.copyFileSync('images/stock-24.png', path.join(dir, 'blank.png'));
    // This fixture's saved value region is relative to the matched Inventory title.
    const target = {
      name: 'units',
      filename: 'title.png',
      ocrSource: 'live' as const,
      ocrRect: { x: 657, y: 154, width: 102, height: 42 },
    };
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ elements: [target] }));
    const png = fs.readFileSync(source).toString('base64');
    await page.setContent(`<style>body{margin:0}</style><img src="data:image/png;base64,${png}">`);
    const inventory = vision.screen({
      name: 'inventory',
      blankScreenPath: path.join(dir, 'blank.png'),
      elementConfigs: [{ ...target, templatePath: template }],
    });
    const quantity = inventory.element('units');
    await quantity.toHaveValue(`${units} units`, { timeout: 0 });
    if (units === 0) {
      await expect(quantity.toHaveValue('24 units', { timeout: 0 })).rejects.toThrow(
        /Actual: "0 units".*RapidOCR.*"0 units"/,
      );
    }
    const evidence = await validateRead({
      storageRoot: library,
      screen: 'inventory',
      screenshot: source,
      element: 'units',
      reader: rapid,
      expected: '24 units',
    });
    expect(evidence).toMatchObject({
      status: 'read',
      value: `${units} units`,
      comparison: { matches: units === 24 },
      reads: [{ reader: 'RapidOCR', rawText: `${units} units` }],
    });
  });
}
