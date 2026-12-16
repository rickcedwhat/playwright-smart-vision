import { expect, test } from '@playwright/test';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { FieldExtractor } from '../src/field-extractor.js';
import { defineScreen } from '../src/screen-config.js';
import { ScreenResult } from '../src/screen-result.js';
import { ensureCvReady } from '../src/utils/vision.js';
import { OCRUtil } from '../src/utils/ocr.js';

test('theme landmarks must agree on the same frame, while shared images stay reusable', async ({ page }, info) => {
  await ensureCvReady();
  await mkdir(info.outputPath('templates'));
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  await page.mouse.click(400, 230);
  // Capture fixtures only. All subsequent assertions use the public screen API.
  const crop = (file: string, x: number, y: number, width: number, height: number) =>
    page.screenshot({ path: info.outputPath('templates', file), clip: { x, y, width, height } });
  const capture = async (theme: string) => {
    await crop('heading.' + theme + '.png', 472, 194, 222, 46);
    await crop('project.' + theme + '.png', 472, 308, 508, 48);
    await page.screenshot({ path: info.outputPath(theme + '.png'), clip: { x: 440, y: 168, width: 572, height: 444 } });
  };
  await page.screenshot({ path: info.outputPath('blank.png') });
  await crop('brand.png', 472, 524, 110, 40);
  await capture('light');
  await page.mouse.click(320, 205);
  await capture('dark');
  const config = defineScreen({
    name: 'settings', baseDir: info.outputDir,
    elements: [
      { name: 'heading', template: ['heading.light.png', 'heading.dark.png'] },
      { name: 'project', template: ['project.light.png', 'project.dark.png'] },
      { name: 'brand', template: 'brand.png' },
    ],
    themes: { dark: { heading: 'dark', project: 'dark' }, light: { heading: 'light', project: 'light' } },
  });
  const extractor = new FieldExtractor(new OCRUtil());
  const screen = ScreenResult.bind(page, extractor, config, info.outputDir);
  const screenshot = page.screenshot.bind(page);
  let captures = 0;
  page.screenshot = async opts => { captures++; return screenshot(opts); };
  const once = { timeout: 0 };
  try {
    await screen.toHaveTheme('dark', once);
    expect(captures).toBe(1);
    await screen.element('brand').toHaveAppearance('brand', once);
    await expect(screen.toHaveTheme('unknown', once)).rejects.toThrow(/landmark/);
    await expect(screen.toHaveTheme('light', once)).rejects.toThrow(/heading/);

    const samples: Record<string, number[]> = { single: [], theme: [] };
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      await screen.element('heading').toHaveAppearance('dark', once);
      const middle = performance.now();
      await screen.toHaveTheme('dark', once);
      samples.single!.push(middle - start);
      samples.theme!.push(performance.now() - middle);
    }
    const sizes = await Promise.all(['heading.light', 'project.light', 'brand', 'heading.dark', 'project.dark']
      .map(async name => (await stat(info.outputPath('templates', name + '.png'))).size));
    console.log('Theme sample', JSON.stringify({ sizes, samples }));

    await page.mouse.click(180, 530); // one light field in an otherwise dark app
    await screenshot({ path: info.outputPath('partial.png'), clip: { x: 440, y: 168, width: 572, height: 444 } });
    const actualField = await screenshot({ clip: { x: 472, y: 308, width: 508, height: 48 } });
    expect(actualField.equals(await readFile(info.outputPath('templates/project.light.png')))).toBe(true);
    await screen.element('heading').toHaveAppearance('dark', once);
    const before = captures;
    await expect(screen.toHaveTheme('dark', once)).rejects.toThrow(/project/);
    expect(captures - before).toBe(1);
    expect(info.attachments.slice(-2).map(item => item.name)).toEqual(['dark / project expected', 'dark / project actual']);
    await page.mouse.click(180, 490);
    await page.mouse.click(180, 205);
    await screen.toHaveTheme('light', once);
    await screen.element('brand').toHaveAppearance('brand', once);
    await page.mouse.click(970, 110); // close the preview
    await expect(screen.toHaveTheme('dark', once)).rejects.toThrow(/heading/);
  } finally {
    page.screenshot = screenshot;
    await extractor.dispose();
  }
});
