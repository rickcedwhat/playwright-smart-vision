import { expect } from '@playwright/test';
import { createFixture } from '@rickcedwhat/playwright-smart-vision';
import { validateRead } from '@rickcedwhat/playwright-smart-vision/author';
import fs from 'node:fs';
import path from 'node:path';
import { rapid, rapidLocator } from './rapid.js';

const test = createFixture();
test.use({ ocrReader: rapid, ocrLocator: rapidLocator, viewport: { width: 1200, height: 800 } });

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

test('word bounds select the Inventory row and reveal the expected details', async ({
  page,
  vision,
}, info) => {
  // Fix the demo window position for a reproducible screenshot.
  await page.addInitScript(() => {
    Math.random = () => 0.25;
  });
  await page.goto(new URL('./index.html', import.meta.url).href);
  const blankScreenPath = info.outputPath('inventory.png');
  const config = { name: 'inventory', blankScreenPath, elementConfigs: [] };
  const desktop = vision.screen(config);
  await (await desktop.getByText('Inventory', { strict: true, timeout: 0 })).click();
  await page.screenshot({ path: blankScreenPath });
  // Save a landmark from this screen without hand-entering coordinates.
  const heading = await desktop.getByText('Item details', { strict: true, timeout: 0 });
  const templatePath = info.outputPath('heading.png');
  await page.screenshot({ path: templatePath, clip: heading.bounds() });
  const inventory = vision.screen({ ...config, elementConfigs: [{ name: 'details', templatePath }] });
  const rows = inventory.leftOf('details');
  const target = await rows.getByText('LT240', { strict: true, timeout: 0 });
  await target.click();
  await inventory.toContainText('24 units', { timeout: 0 });
  await expect(inventory.getByText('LT240', { strict: true, timeout: 0 })).rejects.toThrow(/Ambiguous text/);
  expect(await rows.getAllByText('LT240')).toHaveLength(1);
  expect(await inventory.getAllByText('Refund')).toHaveLength(0);
});

test('repeated Email labels are ambiguous', async ({ page, vision }) => {
  const blankScreenPath = path.resolve('images/dropdowns-menu.png');
  const png = fs.readFileSync(blankScreenPath).toString('base64');
  await page.setContent(`<style>body{margin:0}</style><img src="data:image/png;base64,${png}">`);
  const menu = vision.screen({ name: 'menu', blankScreenPath, elementConfigs: [] });
  expect(await menu.getAllByText('Email')).toHaveLength(6);
  await expect(menu.getByText('Email', { strict: true, timeout: 0 })).rejects.toThrow(/6 matches/);
});
