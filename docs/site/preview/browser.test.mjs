import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { stage } from './site.mjs';

test('preview opens at the requested page and scrolls with production', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'psv-compare-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  stage(root, 'dist', 'production');
  stage(root, 'dist', 'preview', '17');
  const url = 'http://localhost/playwright-smart-vision/';
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.route('**/*', (route) => {
    const path = route.request().url();
    if (!path.startsWith(url)) return route.abort();
    const name = path.slice(url.length).split('?')[0];
    return route.fulfill({ path: join(root, name) });
  });
  await page.goto(url + 'pr-preview/pr-17/compare.html#guide.html');
  const panes = page.frames().slice(1);
  assert.deepEqual(panes.map((frame) => frame.url()).sort(), [
    url + 'guide.html',
    url + 'pr-preview/pr-17/guide.html',
  ]);
  await page.mouse.move(200, 200);
  await page.mouse.wheel(0, 340);
  await panes[1].waitForFunction(() => scrollY > 0);
  await page.uncheck('input');
  const before = await panes[1].evaluate(() => scrollY);
  await page.mouse.move(200, 200);
  await page.mouse.wheel(0, 340);
  await panes[0].waitForFunction((y) => scrollY > y, before);
  assert.equal(await panes[1].evaluate(() => scrollY), before);
  await page.selectOption('select', 'index.html');
  await page.frameLocator('iframe[title="Preview docs"]').locator('#code > div').first().waitFor();
});
