import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { FieldExtractor } from '../../packages/core/dist/field-extractor.js';
import { ScreenResult } from '../../packages/core/dist/screen-result.js';
import { ensureOcrRuntime } from '../../packages/core/dist/screen.js';
import { getOCRUtil, cleanupOCR } from '../../packages/core/dist/utils/ocr.js';
import { notificationControl } from './fixture.mjs';

const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const { PNG } = require('pngjs');
const output = path.resolve(process.argv[2] ?? 'notification-results');
await fs.mkdir(output);
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-notifications-'));
const html = await fs.readFile(new URL('../../packages/demo-app/index.html', import.meta.url), 'utf8');
const x = 110, y = 104;
const durations = [1000, 250, 100, 50];

await ensureOcrRuntime();
const extractor = new FieldExtractor(await getOCRUtil());
const browser = await chromium.launch();
async function open(mode = 'normal') {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.addInitScript(() => {
    Math.random = () => 0.5;
    window.toastPaints = [];
    const fillRect = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function (x, y, w, h) {
      if ((x === 32 && y === 320) || (x === 40 && y === 328)) {
        window.toastPaints.push({ visible: y === 328, time: performance.timeOrigin + performance.now() });
      }
      return fillRect.call(this, x, y, w, h);
    };
  });
  const file = path.join(temp, mode + '.html');
  await fs.writeFile(file, mode === 'normal' ? html : notificationControl(html, mode));
  await page.goto(pathToFileURL(file).href);
  await page.mouse.click(290, 240);
  await page.mouse.click(x + 130, y + 268);
  return page;
}

const results = [];
try {
  const reference = await open();
  const blank = path.join(temp, 'blank.png');
  const anchor = path.join(temp, 'area.png');
  const toast = path.join(temp, 'toast.png');
  await reference.screenshot({ path: blank });
  await reference.screenshot({ path: anchor, clip: { x: x + 30, y: y + 273, width: 190, height: 34 } });
  await reference.mouse.click(x + 90, y + 195);
  await reference.screenshot({ path: toast, clip: { x: x + 40, y: y + 328, width: 434, height: 60 } });
  await reference.screenshot({ path: path.join(output, 'visible.png') });
  await reference.close();
  const config = { name: 'notifications', blankScreenPath: blank, elementConfigs: [
    { name: 'notificationArea', type: 'label', templatePath: anchor },
    { name: 'toast', type: 'label', templatePath: toast },
  ] };

  for (const mode of ['normal', 'missing', 'wrong', 'duplicate']) {
    const page = await open(mode);
    let captures;
    const screenshot = page.screenshot.bind(page);
    page.screenshot = async options => {
      const requestedAt = Date.now();
      const image = await screenshot(options);
      if (captures) {
        const frame = PNG.sync.read(image);
        const offset = ((y + 334) * frame.width + x + 45) * 4;
        const visible = frame.data[offset] === 23 && frame.data[offset + 1] === 98 && frame.data[offset + 2] === 81;
        captures.push({ requestedAt, returnedAt: Date.now(), toastPixels: visible });
      }
      return image;
    };
    const screen = ScreenResult.bind(page, extractor, config, temp);
    const methods = ['template', 'scoped OCR'];
    const cases = mode === 'normal'
      ? durations.flatMap((duration, index) => methods.flatMap(method => [
          ...['after click', 'armed before click'].flatMap(order =>
            [1, 2, 3].map(repeat => ({ duration, index, method, order, repeat }))),
          { duration, index, method, order: '150 ms after click', repeat: 1 },
        ]))
      : [...methods, ...(mode === 'duplicate' ? ['unscoped OCR'] : [])].map(method =>
          ({ duration: 1000, index: 0, method, order: 'after click', repeat: 1 }));
    for (const scenario of cases) {
      await page.mouse.click(x + 60 + scenario.index * 110, y + 130);
      await page.evaluate(() => { window.toastPaints.length = 0; });
      const assertToast = () => scenario.method === 'template'
        ? screen.element('toast').toBeVisible({ timeout: 1200 })
        : (scenario.method === 'scoped OCR' ? screen.below('notificationArea') : screen)
          .toContainText('Settings saved', { timeout: 1200 });
      const trigger = () => page.mouse.click(x + 90, y + 195);
      captures = [];
      let outcome = 'passed';
      try {
        if (scenario.order === 'armed before click') await Promise.all([assertToast(), trigger()]);
        else {
          await trigger();
          if (scenario.order === '150 ms after click') await page.waitForTimeout(150);
          await assertToast();
        }
      } catch (error) {
        if (!/not visible|does not contain text/i.test(error.message)) throw error;
        outcome = 'missed';
      }
      const frames = captures;
      captures = undefined;
      await page.waitForTimeout(scenario.duration + 20);
      const paints = await page.evaluate(() => window.toastPaints);
      const shown = paints.find(paint => paint.visible);
      const hidden = shown && paints.find(paint => !paint.visible && paint.time > shown.time);
      results.push({
        ...scenario, mode, outcome: frames.length ? outcome : 'capture-failure', visibleMs: hidden ? Math.round(hidden.time - shown.time) : null,
        captures: frames.map(({ requestedAt, returnedAt, toastPixels }) => ({
          requestMsFromPaint: shown ? Math.round(requestedAt - shown.time) : null,
          returnMsFromPaint: shown ? Math.round(returnedAt - shown.time) : null,
          toastPixels,
        })),
      });
    }
    await page.close();
  }
  await fs.writeFile(path.join(output, 'runtime.json'), JSON.stringify(results, null, 2) + '\n');
  for (const row of results) {
    assert.notEqual(row.outcome, 'capture-failure', `No successful assertion capture: ${JSON.stringify(row)}`);
    if (row.mode === 'normal' && row.duration === 1000) assert.equal(row.outcome, 'passed', JSON.stringify(row));
    if (row.order === '150 ms after click' && row.duration <= 100) {
      assert.equal(row.outcome, 'missed', JSON.stringify(row));
      assert(row.captures.every(capture => !capture.toastPixels));
    }
    if (row.mode !== 'normal' && row.method !== 'template') {
      assert.equal(row.outcome, row.method === 'unscoped OCR' ? 'passed' : 'missed', JSON.stringify(row));
    }
  }
  console.log(`Recorded ${results.length} notification assertions.`);
} finally {
  extractor.cleanup();
  await cleanupOCR();
  await browser.close();
  await fs.rm(temp, { recursive: true, force: true });
}
