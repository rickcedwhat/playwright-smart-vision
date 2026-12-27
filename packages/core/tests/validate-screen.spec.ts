import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { validateScreen } from '../src/author/index.js';

test('Inventory validation follows the window and distinguishes duplicate, missing and clipped targets', async ({ page }, info) => {
  const storageRoot = info.outputPath('screens');
  const directory = path.join(storageRoot, 'inventory');
  const templates = path.join(directory, 'templates');
  await fs.mkdir(templates, { recursive: true });
  await page.setViewportSize({ width: 1200, height: 800 });
  const open = async (seed: number) => {
    await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
    await page.evaluate(value => { Math.random = () => value; }, seed);
    await page.mouse.click(190, 240);
  };
  await open(0.25);
  const header = { x: 105, y: 222, width: 40, height: 18 };
  const details = { x: 584, y: 151, width: 132, height: 28 };
  await page.screenshot({ path: path.join(directory, 'blank.png') });
  await page.screenshot({ path: path.join(templates, 'sku.png'), clip: header });
  await page.screenshot({ path: path.join(templates, 'details.png'), clip: details });
  const index = JSON.stringify({ ready: 'skuHeader', elements: [
    { ...header, name: 'skuHeader', filename: 'sku.png', type: 'label', ocrSource: 'live',
      parts: [{ name: 'firstRow', x: 0, y: 45, width: 90, height: 24 }] },
    { ...details, name: 'details', type: 'label', variants: { normal: { filename: 'details.png' } } },
  ] });
  await fs.writeFile(path.join(directory, 'index.json'), index);
  await open(0.75);
  const screenshots = ['moved', 'duplicate', 'covered', 'clipped'].map(name => info.outputPath(name + '.png'));
  await page.screenshot({ path: screenshots[0] });
  const moved = { ...header, x: header.x + 120, y: header.y + 95 };
  await page.screenshot({ path: screenshots[3], clip: { x: 0, y: 0, width: 1200, height: moved.y + 21 } });
  await page.evaluate(({ x, y, width, height }) => {
    const ctx = document.querySelector('canvas')!.getContext('2d')!;
    ctx.putImageData(ctx.getImageData(x, y, width, height), 25, 30);
  }, moved);
  await page.screenshot({ path: screenshots[1] });
  await page.evaluate(({ x, y, width, height }) => {
    const ctx = document.querySelector('canvas')!.getContext('2d')!;
    ctx.fillStyle = '#334455';
    for (const [left, top] of [[x, y], [25, 30]]) ctx.fillRect(left - 5, top - 5, width + 10, height + 10);
  }, moved);
  await page.screenshot({ path: screenshots[2] });

  const result = await validateScreen({ storageRoot, screen: 'inventory', screenshots, timings: true, includeReport: true });
  await info.attach('Inventory validation', { body: result.reportHtml!, contentType: 'text/html' });
  expect(result.status).toBe('invalid');
  expect(result.captures.map(c => c.targets[0]?.status)).toEqual(['matched', 'ambiguous', 'unmatched', 'invalid']);
  expect(result.captures.every(c => c.targets[1]?.status === 'matched')).toBe(true);
  expect(result.captures[0]!.targets[0]!.regions[0]).toMatchObject({
    part: 'firstRow', fits: true, bounds: { x: moved.x, y: moved.y + 45 },
  });
  expect(result.captures[1]!.targets[0]!.candidates).toHaveLength(2);
  expect(result.captures[3]!.targets[0]!.regions[0]!.fits).toBe(false);
  expect(result.captures[0]!.targets[0]!.elapsedMs).toBeGreaterThan(0);
  expect(await fs.readFile(path.join(directory, 'index.json'), 'utf8')).toBe(index);
  await page.setContent(result.reportHtml!);
  await expect(page.locator('svg')).toHaveCount(4);
  await expect(page.locator('table').getByText('ambiguous', { exact: false })).toHaveCount(1);
});
