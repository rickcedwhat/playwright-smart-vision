import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';
import { PNG } from 'pngjs';
import { bindOcrScreen, createOcrExtractor } from '../src/screen.js';
import { cleanupOCR, getOCRUtil } from '../src/utils/ocr.js';

test('reads live Inventory cells by SKU through moves, data changes, and row reordering', async ({ page }, info) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.addInitScript(() => { Math.random = () => 0.25; });
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  await page.mouse.click(190, 240);

  // These clips author the reusable header templates on the known demo fixture.
  // The table declaration and every later query use the template names.
  const headerClips = {
    skuHeader: { x: 105, y: 222, width: 40, height: 18 },
    itemHeader: { x: 214, y: 222, width: 47, height: 18 },
    detailsHeading: { x: 584, y: 151, width: 132, height: 28 },
  };
  const blankScreenPath = info.outputPath('inventory-before.png');
  await page.screenshot({ path: blankScreenPath });
  const oversized = info.outputPath('larger-layout.png');
  const larger = new PNG({ width: 1201, height: 18 });
  await fs.writeFile(oversized, PNG.sync.write(larger));
  const elementConfigs = [];
  for (const [name, clip] of Object.entries(headerClips)) {
    const templatePath = info.outputPath(name + '.png');
    await page.screenshot({ path: templatePath, clip });
    elementConfigs.push({ name, templatePath: name === 'skuHeader' ? [oversized, templatePath] : templatePath });
  }

  const extractor = await createOcrExtractor();
  const screen = bindOcrScreen(page, { name: 'inventory', blankScreenPath, elementConfigs }, extractor, info.outputDir);
  const table = screen.table({ columns: { SKU: 'skuHeader', Item: 'itemHeader' }, rightBoundary: 'detailsHeading' });
  const item = table.getRow({ SKU: 'LT240' }).getCell('Item');
  const ocr = await getOCRUtil();
  const capture = page.screenshot.bind(page);
  const readWords = ocr.extractPageWords.bind(ocr);
  let captures = 0;
  let reads = 0;
  page.screenshot = async options => {
    captures++;
    return capture(options);
  };
  ocr.extractPageWords = async (...args) => {
    reads++;
    return readWords(...args);
  };

  try {
    const before = await table.snapshot();
    expect(captures).toBe(1);
    expect(reads).toBe(1);
    expect(before.rows.map(row => row.cells.map(cell => cell.text))).toEqual([
      ['BX120', 'Packing Boxes'], ['LT240', 'Label Tape'], ['WR310', 'Stretch Wrap'],
    ]);
    expect(before.warnings).toEqual([]);
    const original = await item.read();
    expect(original.text).toBe('Label Tape');
    expect(original.confidence).toBeGreaterThan(0.65);
    expect(original.bounds.x).toBe(before.columns[1]!.headerBounds.x);
    await expect(table.getRow({ SKU: 'MISSING' }).read()).rejects.toThrow('found 0');

    // A second copy of LT240 in the details panel must not become a row.
    await page.evaluate('inventory.selected = inventoryItems[1]; render();');
    await expect(item.innerText()).resolves.toBe('Label Tape');

    // Set up a controlled app mutation. Reads below still consume screenshots only.
    await page.evaluate(`inventoryItems.unshift(inventoryItems.splice(1, 1)[0]);
      inventoryItems[0].name = 'Blue Tape';
      inventoryWindow.x += 80;
      inventoryWindow.y += 60;
      render();`);
    await capture({ path: info.outputPath('inventory-after.png') });
    const changed = await item.read();
    expect(changed.text).toBe('Blue Tape');
    expect(changed.bounds.x - original.bounds.x).toBe(80);
    expect(Math.abs(changed.bounds.y - original.bounds.y - (60 - 58))).toBeLessThan(5);
    const after = await table.snapshot();
    expect(after.rows[0]?.cells.map(cell => cell.text)).toEqual(['LT240', 'Blue Tape']);
    await fs.writeFile(info.outputPath('table-snapshots.json'), JSON.stringify({ before, after }, null, 2));

    await page.evaluate(`inventoryItems[1].sku = 'LT240'; render();`);
    await expect(item.innerText()).rejects.toThrow('found 2');

    // A partial OCR cell must not satisfy an exact filter or a text assertion.
    const readLiveWords = ocr.extractPageWords;
    const edge = after.columns[1]!.headerBounds.x - after.bounds.x;
    ocr.extractPageWords = async () => [
      { text: 'LT240', x: 8, y: 20, width: 36, height: 13, confidence: 95 },
      { text: 'Blue', x: edge - 4, y: 20, width: 14, height: 13, confidence: 95 },
      { text: 'Tape', x: edge + 16, y: 20, width: 34, height: 13, confidence: 90 },
    ];
    try {
      const uncertain = await table.snapshot();
      expect(uncertain.warnings).toContain('OCR text crosses the boundary of "Item" in visible row 1.');
      expect(uncertain.rows[0]?.cells[1]).toMatchObject({ text: '', confidence: null });
      await expect(table.getRow({ Item: 'Tape' }).read()).rejects.toThrow('found 0');
      await expect(item.innerText()).rejects.toThrow('found 0');
      // With a readable key and nothing read in Item, reading the cell must still fail.
      ocr.extractPageWords = async () => [
        { text: 'LT240', x: 8, y: 20, width: 36, height: 13, confidence: 95 },
      ];
      await expect(item.innerText()).rejects.toThrow('No reliable text read');
    } finally {
      ocr.extractPageWords = readLiveWords;
    }

    await page.evaluate(({x, y, width, height}) => {
      const canvas = document.querySelector('canvas')!;
      const context = canvas.getContext('2d')!;
      context.drawImage(canvas, x + 80, y + 60, width, height, 600, 650, width, height);
    }, headerClips.skuHeader);
    await expect(table.snapshot()).rejects.toThrow('Table landmark "skuHeader" is ambiguous');

    await page.evaluate(({x, y, width, height}) => {
      const context = document.querySelector('canvas')!.getContext('2d')!;
      context.clearRect(x + 80, y + 60, width, height);
      context.clearRect(600, 650, width, height);
    }, headerClips.skuHeader);
    await expect(table.snapshot()).rejects.toThrow('Table landmark "skuHeader" is missing or uncertain');
  } finally {
    page.screenshot = capture;
    ocr.extractPageWords = readWords;
    extractor.cleanup();
    await cleanupOCR();
  }
});
