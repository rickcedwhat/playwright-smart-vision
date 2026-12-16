import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';

function dotColor(bytes: Buffer) {
  const { data, width } = PNG.sync.read(bytes);
  const offset = (7 * width + 7) * 4;
  const [r, g, b] = data.subarray(offset, offset + 3);
  return { rgb: [r, g, b], gray: Math.round(0.299 * r + 0.587 * g + 0.114 * b) };
}

// Fixture wiring checks only. Crop the preview to exclude the selected controls.
test('Appearance Lab isolates alternate labels, states and missing loading feedback', async ({ page }, info) => {
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  const desktop = await page.screenshot();
  await page.mouse.click(400, 230);
  const click = (x: number, y: number) => page.mouse.click(120 + x, 80 + y);
  const button = () => page.screenshot({ clip: { x: 800, y: 520, width: 180, height: 48 } });
  const ready = await button();
  await click(760, 460);
  const classic = await button();
  expect(classic.equals(ready)).toBe(false);
  await page.screenshot({ path: info.outputPath('classic.png') });
  await click(200, 210);
  const modern = await button();
  expect(modern.equals(classic)).toBe(false);
  expect(modern.equals(ready)).toBe(false);
  await page.screenshot({ path: info.outputPath('modern.png') });
  await click(200, 450);
  expect((await button()).equals(ready)).toBe(true);
  await click(60, 410);
  expect((await button()).equals(modern)).toBe(true);
  await click(60, 325);
  const disabled = await button();
  expect(disabled.equals(ready)).toBe(false);
  await click(760, 460);
  expect((await button()).equals(disabled)).toBe(true);
  await click(200, 325);
  const locked = await button();
  expect(locked.equals(disabled)).toBe(false);
  await click(760, 460);
  expect((await button()).equals(locked)).toBe(true);
  await click(840, 30);
  expect((await page.screenshot()).equals(desktop)).toBe(true);
});

test('Appearance Lab preserves shared pixels, isolates defects and resets after moving', async ({ page }, info) => {
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  await page.mouse.click(400, 230);
  const click = (x: number, y: number) => page.mouse.click(120 + x, 80 + y);
  const crop = (x: number, y: number, width: number, height: number) =>
    page.screenshot({ clip: { x: x + 120, y: y + 80, width, height } });
  const field = () => crop(352, 228, 508, 48);
  const badge = () => crop(352, 444, 110, 40);
  const dot = () => crop(352, 366, 14, 14);
  const preview = () => crop(320, 88, 572, 444);
  const original = await page.screenshot();
  const light = await field();
  const shared = await badge();
  await click(200, 125);
  const dark = await preview();
  const green = dotColor(await dot());
  expect((await field()).equals(light)).toBe(false);
  expect((await badge()).equals(shared)).toBe(true);
  await page.screenshot({ path: info.outputPath('dark.png') });
  await click(60, 450);
  expect((await field()).equals(light)).toBe(true);
  await page.screenshot({ path: info.outputPath('defect.png') });
  await click(200, 410);
  const red = dotColor(await dot());
  expect(green.rgb).toEqual([0, 139, 105]);
  expect(red.rgb).toEqual([187, 51, 51]);
  expect(Math.abs(red.gray - green.gray)).toBeLessThanOrEqual(2);
  await click(60, 410);
  expect((await preview()).equals(dark)).toBe(true);
  const star = () => crop(790, 112, 58, 54);
  const checkbox = () => crop(352, 307, 22, 22);
  const emptyStar = await star();
  const checked = await checkbox();
  await click(810, 138);
  const filledStar = await star();
  expect(filledStar.equals(emptyStar)).toBe(false);
  expect((await checkbox()).equals(checked)).toBe(true);
  await click(365, 318);
  const changed = await preview();
  expect((await star()).equals(filledStar)).toBe(true);
  expect((await checkbox()).equals(checked)).toBe(false);
  await click(650, 30);
  expect((await crop(456, 160, 572, 444)).equals(changed)).toBe(true);
  await page.mouse.click(256 + 740, 152 + 30);
  expect((await page.screenshot()).equals(original)).toBe(true);
});
