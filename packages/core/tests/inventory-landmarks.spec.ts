import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { ensureOcrRuntime } from '../src/screen.js';
import { cleanupOCR, getOCRUtil } from '../src/utils/ocr.js';
import { ElementType } from '../src/types.js';

test('chains matched Inventory landmarks from one frame and shares the lookup deadline', async ({ page }, info) => {
  const profile = process.env.PSV_LANDMARK_PROFILE;
  if (profile) test.setTimeout(180_000);
  await page.setViewportSize(profile === 'large' ? { width: 1920, height: 1080 } : { width: 1200, height: 800 });
  await page.addInitScript(() => { Math.random = () => 0.25; });
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  await page.mouse.click(190, 240);
  const blank = info.outputPath('inventory.png');
  const sku = info.outputPath('sku.png');
  const details = info.outputPath('details.png');
  await page.screenshot({ path: blank });
  await page.screenshot({ path: sku, clip: { x: 105, y: 222, width: 40, height: 18 } });
  await page.screenshot({ path: details, clip: { x: 584, y: 151, width: 132, height: 28 } });

  await ensureOcrRuntime();
  const ocr = await getOCRUtil();
  const extractor = new FieldExtractor(ocr);
  const config = {
    name: 'inventory', blankScreenPath: blank, elementConfigs: [
      { name: 'skuHeader', type: ElementType.LABEL, templatePath: sku },
      { name: 'detailsHeading', type: ElementType.LABEL, templatePath: details },
    ],
  };
  let captures = 0;
  let reads = 0;
  const matches: Array<{ shot: string; name: string }> = [];
  const screenshot = page.screenshot.bind(page);
  page.screenshot = async options => {
    captures++;
    return screenshot(options);
  };
  const extractPageWords = ocr.extractPageWords.bind(ocr);
  ocr.extractPageWords = async (...args) => {
    reads++;
    return extractPageWords(...args);
  };
  const locate = extractor.locateOnScreenshot.bind(extractor);
  let delayFirst = false;
  let missingAnchor = false;
  extractor.locateOnScreenshot = async (shot, anchor, options) => {
    matches.push({ shot, name: anchor.name });
    if (delayFirst) await new Promise(resolve => setTimeout(resolve, 500));
    const result = await locate(shot, anchor, options);
    return missingAnchor && anchor.name === 'detailsHeading' ? { ...result, confidence: 0 } : result;
  };

  const metrics = [];
  const misses = [];
  const memory: Array<{ stage: string; rss: number; heapUsed: number; arrayBuffers: number; peakKiB: number }> = [];
  const sample = (stage: string) => {
    global.gc?.();
    const { rss, heapUsed, arrayBuffers } = process.memoryUsage();
    memory.push({ stage, rss, heapUsed, arrayBuffers, peakKiB: process.resourceUsage().maxRSS });
  };
  let sampledPeakRss = process.memoryUsage().rss;
  try {
    const inventory = ScreenResult.bind(page, extractor, config, info.outputDir);
    const below = inventory.below('skuHeader');
    const rows = below.leftOf('detailsHeading');
    const reverse = inventory.leftOf('detailsHeading').below('skuHeader');
    const repeated = rows.below('skuHeader').leftOf('detailsHeading');
    expect({ captures, reads, matches: matches.length }).toEqual({ captures: 0, reads: 0, matches: 0 });
    for (const seed of [0.25, 0.75]) {
      if (seed !== 0.25) {
        await page.evaluate(value => { Math.random = () => value; }, seed);
        await page.mouse.click(950, 85);
        await page.mouse.click(190, 240);
      }
      const x = 10 + Math.floor(seed * 240);
      const y = 10 + Math.floor(seed * 190);
      await page.mouse.click(x + 90, y + 125);
      await page.keyboard.type('LT240');
      await page.mouse.click(x + 70, y + 220);
      await screenshot({ path: info.outputPath(`inventory-${seed}.png`) });
      const modes = [
        { name: 'unscoped', lookup: inventory, count: 3, landmarks: 0 },
        { name: 'below', lookup: below, count: 2, landmarks: 1 },
        { name: 'chain', lookup: rows, count: 1, landmarks: 2 },
        { name: 'repeated', lookup: repeated, count: 1, landmarks: 2 },
      ];
      if (profile && seed === 0.25) {
        await rows.getAllByText('LT240');
        sample('warm');
      }
      for (let repeat = 0; repeat < 5; repeat++) {
        for (const mode of modes) {
          const before = { captures, reads, matches: matches.length };
          const started = performance.now();
          const found = await mode.lookup.getAllByText('LT240');
          const elapsedMs = Math.round(performance.now() - started);
          // At 1080p sparse OCR can omit the search-box copy. Record that
          // observation separately while requiring both lower copies.
          if (profile === 'large' && mode.name === 'unscoped') {
            expect(found.filter(item => item.bounds().y >= y + 180)).toHaveLength(2);
          } else expect(found).toHaveLength(mode.count);
          if (mode.count === 1) {
            const row = found[0]!.bounds();
            expect(row.x).toBeLessThan(x + 490);
            expect(row.y).toBeGreaterThan(y + 180);
          }
          const resolved = matches.slice(before.matches);
          expect(resolved).toHaveLength(mode.landmarks);
          expect(new Set(resolved.map(entry => entry.shot)).size).toBe(mode.landmarks ? 1 : 0);
          expect(captures - before.captures).toBe(1);
          expect(reads - before.reads).toBe(1);
          sampledPeakRss = Math.max(sampledPeakRss, process.memoryUsage().rss);
          metrics.push({ seed, mode: mode.name, hits: found.length, elapsedMs, screenshots: 1, ocrPasses: 1, landmarkMatches: resolved.length });
        }
      }
      if (profile) {
        sample('after successes ' + seed);
        for (let trial = 0; trial < 3; trial++) {
          for (const mode of modes) {
            const before = { captures, reads, matches: matches.length };
            const start = performance.now();
            await expect(mode.lookup.getByText(/ABSENT999/, { timeout: 500 })).rejects.toThrow('within 500ms');
            misses.push({ seed, mode: mode.name, elapsedMs: Math.round(performance.now() - start),
              screenshots: captures - before.captures, ocrPasses: reads - before.reads,
              landmarkMatches: matches.length - before.matches });
          }
        }
        sample('after misses ' + seed);
      }
      const target = await rows.getByText('LT240', { timeout: 0, strict: true });
      expect((await reverse.getByText('LT240', { timeout: 0 })).bounds()).toEqual(target.bounds());
      const prior = { captures, reads, matches: matches.length };
      await target.click();
      expect(captures - prior.captures).toBe(1);
      // Strict strings cross-check both native layouts and the enhanced
      // read without recapturing the page or repeating the landmarks.
      expect(reads - prior.reads).toBe(3);
      expect(matches.slice(prior.matches).map(entry => entry.name)).toEqual(['skuHeader', 'detailsHeading']);
    }
    const retained = await rows.getByText('LT240', { timeout: 0 });
    missingAnchor = true;
    await expect(rows.getAllByText('LT240')).rejects.toThrow('anchor "detailsHeading" is not visible');
    await expect(rows.getByText('LT240', { timeout: 0 })).rejects.toThrow(/anchor "detailsHeading" is not visible.*skuHeader/);
    missingAnchor = false;
    delayFirst = true;
    const before = { captures, reads, matches: matches.length };
    const started = performance.now();
    await expect(rows.getByText('LT240', { timeout: 350, strict: true })).rejects.toThrow('within 350ms');
    const elapsedMs = Math.round(performance.now() - started);
    expect(captures - before.captures).toBe(1);
    expect(matches.slice(before.matches).map(entry => entry.name)).toEqual(['skuHeader']);
    expect(reads - before.reads).toBe(0);
    const assertionStart = matches.length;
    await expect(retained.toHaveText('LT240', { timeout: 350 })).rejects.toThrow();
    expect(matches.slice(assertionStart).map(entry => entry.name)).toEqual(['skuHeader']);
    expect(reads).toBe(before.reads);
    await fs.writeFile(info.outputPath('landmark-cost.json'), JSON.stringify({
      viewport: page.viewportSize(), metrics, sampledPeakRss, misses, memory, forcedGc: !!global.gc,
      sharedDeadline: { timeoutMs: 350, elapsedMs, captures: 1, landmarkMatches: 1, ocrPasses: 0 },
    }, null, 2) + '\n');
  } finally {
    ocr.extractPageWords = extractPageWords;
    extractor.cleanup();
    await cleanupOCR();
  }
});

for (const deviceScaleFactor of [1, 2]) {
  test.describe(`device scale ${deviceScaleFactor}`, () => {
    test.use({ deviceScaleFactor });

    test('finds OCR text in screenshot pixels and clicks in CSS pixels', async ({ page, browserName }, info) => {
      await page.setViewportSize({ width: 800, height: 600 });
      await page.setContent('<canvas width="800" height="600"></canvas><style>body{margin:0}</style>');
      await page.evaluate(() => {
        const context = document.querySelector('canvas')!.getContext('2d')!;
        context.fillStyle = 'white';
        context.fillRect(0, 0, 800, 600);
        context.fillStyle = 'black';
        context.font = '24px Arial';
        context.fillText('Product header', 100, 370);
        context.fillText('LT240', 100, 430);
        context.canvas.addEventListener('click', event => {
          context.canvas.dataset.targetClicked = String(
            event.offsetX >= 100 && event.offsetX <= 180 &&
            event.offsetY >= 405 && event.offsetY <= 435,
          );
        });
      });
      const blank = info.outputPath('blank.png');
      const templatePath = info.outputPath('header.png');
      await page.screenshot({ path: blank });
      await page.screenshot({ path: templatePath, clip: { x: 94, y: 342, width: 185, height: 42 } });
      await ensureOcrRuntime();
      const extractor = new FieldExtractor(await getOCRUtil());
      try {
        const screen = ScreenResult.bind(page, extractor, {
          name: 'inventory', blankScreenPath: blank,
          elementConfigs: [{ name: 'header', type: ElementType.LABEL, templatePath }],
        }, info.outputDir);
        const matches = await screen.below('header').getAllByText('LT240');
        expect(matches).toHaveLength(1);
        expect(matches[0]!.bounds().y).toBeGreaterThan(400 * deviceScaleFactor);
        const canvas = page.locator('canvas');
        await matches[0]!.click();
        await expect(canvas).toHaveAttribute('data-target-clicked', 'true');

        await canvas.evaluate(element => element.removeAttribute('data-target-clicked'));
        const text = await screen.getByText('LT240', { timeout: 0 });
        await text.click();
        await expect(canvas).toHaveAttribute('data-target-clicked', 'true');

        if (deviceScaleFactor === 2 && browserName === 'chromium') {
          // A cached text match still describes the screenshot taken at DPR 2.
          const cdp = await page.context().newCDPSession(page);
          const setDeviceScale = (scale: number) => cdp.send('Emulation.setDeviceMetricsOverride', {
            width: 800, height: 600, deviceScaleFactor: scale, mobile: false,
          });
          await setDeviceScale(1);
          expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1);
          await canvas.evaluate(element => element.removeAttribute('data-target-clicked'));
          await text.click();
          await expect(canvas).toHaveAttribute('data-target-clicked', 'true');

          await setDeviceScale(2);
          const locate = extractor.locateOnScreenshot.bind(extractor);
          extractor.locateOnScreenshot = async (...args) => {
            const result = await locate(...args);
            // The scoped click's screenshot is already captured at DPR 2.
            await setDeviceScale(1);
            return result;
          };
          await canvas.evaluate(element => element.removeAttribute('data-target-clicked'));
          await matches[0]!.click();
          expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1);
          await expect(canvas).toHaveAttribute('data-target-clicked', 'true');
        }
      } finally {
        extractor.cleanup();
        await cleanupOCR();
      }
    });
  });
}

test('above and rightOf use strict matched edges after a footer moves', async ({ page }, info) => {
  await page.setViewportSize({ width: 960, height: 700 });
  await page.setContent('<canvas width="960" height="700"></canvas><style>body{margin:0}</style>');
  const draw = (offset: { x: number; y: number; extra?: number }) => page.evaluate(({ x, y, extra = 0 }) => {
    const ctx = document.querySelector('canvas')!.getContext('2d')!;
    ctx.resetTransform();
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 960, 700);
    ctx.translate(x, y);
    ctx.fillStyle = '#15283f';
    ctx.font = 'bold 24px Arial';
    ctx.fillText('Notification area', 45, 70);
    ctx.fillText('Settings saved', 45, 135);
    ctx.fillText('Activity log', 45, 205 + extra);
    ctx.fillText('Settings saved', 45, 270 + extra);
  }, offset);

  await draw({ x: 70, y: 100 });
  const blank = info.outputPath('notifications.png');
  const heading = info.outputPath('notification-heading.png');
  const footer = info.outputPath('activity-log.png');
  await page.screenshot({ path: blank });
  await page.screenshot({ path: heading, clip: { x: 107, y: 146, width: 225, height: 33 } });
  await page.screenshot({ path: footer, clip: { x: 107, y: 281, width: 156, height: 34 } });

  await ensureOcrRuntime();
  const ocr = await getOCRUtil();
  const extractor = new FieldExtractor(ocr);
  try {
    const notifications = ScreenResult.bind(page, extractor, {
      name: 'notifications',
      blankScreenPath: blank,
      elementConfigs: [
        { name: 'notificationHeading', templatePath: heading },
        { name: 'activityLog', templatePath: footer },
      ],
    }, info.outputDir);
    const alternatives = ScreenResult.bind(page, extractor, {
      name: 'alternatives', blankScreenPath: blank,
      elementConfigs: [{ name: 'boundary', templatePath: [heading, footer] }],
    }, info.outputDir);
    const query = 'Settings saved';
    await expect(alternatives.below('boundary').getAllByText(query)).rejects.toThrow(/Ambiguous landmark "boundary"/);
    const inside = notifications.below('notificationHeading').above('activityLog');
    const reverse = notifications.above('activityLog').below('notificationHeading');
    for (const offset of [{ x: 70, y: 100 }, { x: 300, y: 250 }]) {
      await draw(offset);
      await page.screenshot({ path: info.outputPath(`notifications-${offset.x}.png`) });
      expect(await notifications.below('notificationHeading').getAllByText(query)).toHaveLength(2);
      const matches = await inside.getAllByText(query);
      expect(matches).toHaveLength(1);
      expect(matches[0]!.bounds().y).toBeLessThan(offset.y + 181);
      expect((await reverse.getByText(query, { timeout: 0 })).bounds()).toEqual(matches[0]!.bounds());
    }
    const current = info.outputPath('current.png');
    await page.screenshot({ path: current });
    const { location: { x: leftEdge, width: landmarkWidth, y: topEdge } } = await extractor.locateOnScreenshot(current, {
      name: 'activityLog',
      templatePath: footer,
    });
    const extractPageWords = ocr.extractPageWords;
    try {
      const width = page.viewportSize()!.width;
      ocr.extractPageWords = async image => {
        // Preserve the same physical word positions on the 2× retry.
        const scale = image.readUInt32BE(16) / width;
        const word = (text: string, y: number) => ({
          text, confidence: 99, x: 400 * scale, y: y * scale, width: 80 * scale, height: 20 * scale,
        });
        const edge = leftEdge + landmarkWidth;
        return [
          word('Contained', topEdge - 20), word('Straddling', topEdge - 10),
          { ...word('Adjacent', topEdge + 50), x: edge * scale },
          { ...word('Overlap', topEdge + 80), x: (edge - 1) * scale },
        ];
      };
      const above = notifications.above('activityLog');
      expect(await above.getAllByText('Contained')).toHaveLength(1);
      expect(await above.getAllByText('Straddling')).toHaveLength(0);
      const right = notifications.rightOf('activityLog');
      expect(await right.getAllByText('Adjacent')).toHaveLength(1);
      expect(await right.getAllByText('Overlap')).toHaveLength(0);
    } finally {
      ocr.extractPageWords = extractPageWords;
    }
    await draw({ x: 70, y: 100, extra: 70 });
    const lower = notifications.below('notificationHeading').below('activityLog');
    const reversed = notifications.below('activityLog').below('notificationHeading');
    const last = await lower.getByText(query, { strict: true, timeout: 0 });
    expect(last.bounds().y).toBeGreaterThan(375);
    expect((await reversed.getByText(query, { strict: true, timeout: 0 })).bounds()).toEqual(last.bounds());
    const empty = notifications.below('activityLog').above('notificationHeading');
    await expect(empty.getAllByText(query)).rejects.toThrow(/Empty text scope.*activityLog.*notificationHeading.*top.*bottom/);
    // A second copy of the heading invalidates the scope, even with a unique text hit.
    await page.evaluate(() => {
      const canvas = document.querySelector('canvas')!;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(canvas, 107, 146, 225, 33, 507, 146, 225, 33);
      canvas.onclick = () => { canvas.dataset.clicked = 'true'; };
    });
    const ambiguous = /Ambiguous landmark "notificationHeading".*activityLog.*Candidate bounds.*"x".*"x"/;
    await expect(inside.getAllByText(query)).rejects.toThrow(ambiguous);
    await expect(inside.getByText(query, { timeout: 0 })).rejects.toThrow(ambiguous);
    await expect(inside.toContainText(query, { timeout: 0 })).rejects.toThrow(ambiguous);
    await expect(last.click()).rejects.toThrow(ambiguous);
    expect(await page.locator('canvas').getAttribute('data-clicked')).toBeNull();
  } finally {
    extractor.cleanup();
    await cleanupOCR();
  }
});

test('reads the live stock count in Item details without a value crop', async ({ page }, info) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.setContent('<body style="margin:0"><canvas width="1200" height="800"></canvas></body>');
  const show = async (quantity: number) => {
    const file = new URL(`../../../benchmarks/results/inventory-maintenance/theme/stock-${quantity}.png`, import.meta.url);
    await page.evaluate(async src => {
      const image = new Image();
      image.src = src;
      await image.decode();
      document.querySelector('canvas')!.getContext('2d')!.drawImage(image, 0, 0);
    }, 'data:image/png;base64,' + (await fs.readFile(file)).toString('base64'));
  };
  await show(24);
  // Author only stable labels on the reference frame. No SKU, quantity or read region.
  const blankScreenPath = info.outputPath('reference.png');
  await page.screenshot({ path: blankScreenPath });
  const elementConfigs = [];
  for (const [name, clip] of Object.entries({
    detailsHeading: { x: 584, y: 151, width: 132, height: 28 },
    availability: { x: 580, y: 284, width: 130, height: 30 },
  })) {
    const templatePath = info.outputPath(name + '.png');
    await page.screenshot({ path: templatePath, clip });
    elementConfigs.push({ name, templatePath, type: ElementType.LABEL });
  }
  await ensureOcrRuntime();
  const extractor = new FieldExtractor(await getOCRUtil());
  try {
    const inventory = ScreenResult.bind(page, extractor, {
      name: 'inventory', blankScreenPath, elementConfigs,
    }, info.outputDir);
    const stock = inventory.below('detailsHeading').rightOf('detailsHeading').above('availability');
    const quantity = await stock.getByText(/^\d+ units$/, { strict: true, timeout: 0 });
    await quantity.toHaveText('24 units', { timeout: 0 });
    await show(0);
    await expect(quantity.toHaveText('24 units', { timeout: 0 })).rejects.toThrow(/got "0 units"/);
    await quantity.toHaveText('0 units', { timeout: 0 });
    await stock.toContainText('0 units', { timeout: 0 });
    await expect(stock.getAllByText('LT240')).resolves.toHaveLength(0);
    await expect(inventory.rightOf('availability').leftOf('detailsHeading').getAllByText('units'))
      .rejects.toThrow('Empty text scope');
  } finally {
    extractor.cleanup();
    await cleanupOCR();
  }
});

test('a clipped scalar field can anchor text with its visible label', async ({ page }, info) => {
  await page.setViewportSize({ width: 600, height: 180 });
  await page.setContent('<style>body{margin:0}</style><canvas width="600" height="180"></canvas>');
  await page.evaluate(() => {
    const ctx = document.querySelector('canvas')!.getContext('2d')!;
    ctx.font = '24px Arial';
    ctx.fillText('Warehouse', 8, 32);
    ctx.fillText('Inventory', 8, 110);
  });
  const templatePath = info.outputPath('field.png');
  await page.screenshot({ path: templatePath, clip: { x: 0, y: 0, width: 500, height: 48 } });
  await page.setViewportSize({ width: 240, height: 180 });
  const blankScreenPath = info.outputPath('clipped.png');
  await page.screenshot({ path: blankScreenPath });
  await ensureOcrRuntime();
  const extractor = new FieldExtractor(await getOCRUtil());
  try {
    const field = { name: 'warehouse', templatePath, ocrRect: { x: 160, y: 0, width: 340, height: 48 } };
    const screen = ScreenResult.bind(page, extractor, {
      name: 'inventory', blankScreenPath, elementConfigs: [field],
    }, info.outputDir);
    const hits = await screen.below('warehouse').getAllByText('Inventory');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.bounds().y).toBeGreaterThan(48);
    const strict = await extractor.locateOnScreenshot(blankScreenPath, field, { strictAppearance: true });
    expect(strict.confidence).toBe(0);
  } finally {
    extractor.cleanup();
    await cleanupOCR();
  }
});
