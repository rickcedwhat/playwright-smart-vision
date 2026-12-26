// Live assertions on the demo. By default the runner owns timing. --poll uses native retries.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { FieldExtractor } from '../../packages/core/dist/field-extractor.js';
import { ScreenResult } from '../../packages/core/dist/screen-result.js';
import { ensureOcrRuntime } from '../../packages/core/dist/screen.js';
import { getOCRUtil, cleanupOCR } from '../../packages/core/dist/utils/ocr.js';
import { notificationControl } from './fixture.mjs';

const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const { PNG } = require('pngjs');
const output = path.resolve(process.argv[2] ?? 'assertion-results');
await fs.mkdir(output);
const html = await fs.readFile(new URL('../../packages/demo-app/index.html', import.meta.url), 'utf8');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-assertions-'));
const blank = path.join(output, 'before.png');
const saved = path.join(output, 'saved.png');
const failed = path.join(output, 'failed.png');
const area = path.join(output, 'area.png');
const clip = { x: 150, y: 432, width: 434, height: 60 };
const durations = [1000, 250, 100, 50];
const once = { timeout: 0 };
const now = () => performance.now();
const rows = [];

function crop(bytes) {
  const region = new PNG(clip);
  PNG.bitblt(PNG.sync.read(bytes), region, clip.x, clip.y, clip.width, clip.height, 0, 0);
  return region.data;
}

async function open(browser, mode) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.addInitScript(() => { Math.random = () => 0.5; });
  const file = path.join(temp, mode + '.html');
  await fs.writeFile(file, mode === 'saved' ? html : notificationControl(html, mode === 'failed' ? 'wrong' : mode));
  await page.goto(pathToFileURL(file).href);
  await page.mouse.click(290, 240);
  await page.mouse.click(240, 372);
  return page;
}

function checks(page, extractor) {
  const bind = config => ScreenResult.bind(page, extractor, {
    name: 'notifications', blankScreenPath: blank, elementConfigs: [config],
  }, temp);
  const toast = bind({ name: 'toast', type: 'label', templatePath: saved }).element('toast');
  const states = bind({ name: 'toast', type: 'label', variants: {
    saved: { template: saved }, failed: { template: failed },
  } }).element('toast');
  const scope = bind({ name: 'area', type: 'label', templatePath: area }).below('area');
  const visible = () => toast.toBeVisible(once);
  const text = () => scope.toContainText('Settings saved', once);
  return {
    visible, variant: (options = once) => states.toHaveVariant('saved', options),
    appearance: () => toast.toHaveAppearance('saved.png', once),
    text, sequential: async () => { await visible(); await text(); },
  };
}

const mismatches = [
  /^Element "toast" not visible within/,
  /^Element "toast" does not have variant/,
  /^Element "toast" expected appearance "saved\.png"\.(?! (?:Use a unique|No configured|No template|Matched bounds))/,
  /^Screen does not contain text Settings saved within/,
];

async function attempt(check) {
  try {
    await check();
    return true;
  } catch (error) {
    // Reject ordinary assertion mismatches only. Surface configuration and OCR errors.
    if (error.cause || !mismatches.some(pattern => pattern.test(error.message))) throw error;
    return false;
  }
}

async function trial(page, check, duration, pause, frames) {
  await page.mouse.click(170 + durations.indexOf(duration) * 110, 234);
  const trigger = () => page.mouse.click(200, 299);
  const start = now();
  if (!pause) await trigger();
  let accepted = false;
  const attempts = [];
  // For the retry cases, deliberately miss on a blank frame before scheduling
  // the toast 75 ms into the retry window. Keep that trigger independent of OCR.
  const observe = async () => {
    const first = frames.length;
    accepted = await attempt(check);
    assert(frames.length > first, 'Assertion did not take a fresh screenshot');
    attempts.push({ first, count: frames.length - first, accepted });
  };
  await observe();
  if (pause) {
    assert(!accepted, 'Blank screen passed before the trigger');
    const deadline = now() + 700;
    const outcomes = await Promise.allSettled([
      sleep(75).then(trigger),
      (async () => {
        while (!accepted && now() < deadline) {
          await sleep(Math.min(pause, deadline - now()));
          if (now() >= deadline) break;
          await observe();
        }
      })(),
    ]);
    for (const outcome of outcomes) if (outcome.status === 'rejected') throw outcome.reason;
  }
  return { accepted, attempts, elapsedMs: now() - start };
}

let browser, extractor;
try {
  browser = await chromium.launch();
  await ensureOcrRuntime();
  extractor = new FieldExtractor(await getOCRUtil());
  const samples = {};
  for (const mode of ['saved', 'failed']) {
    const page = await open(browser, mode);
    if (mode === 'saved') {
      samples.blank = crop(await page.screenshot({ path: blank }));
      await page.screenshot({ path: area, clip: { x: 140, y: 377, width: 190, height: 34 } });
    }
    await page.mouse.click(200, 299);
    samples[mode] = crop(await page.screenshot({ path: path.join(output, mode + '-screen.png') }));
    await fs.writeFile(path.join(output, mode + '.png'), PNG.sync.write({ ...clip, data: samples[mode] }));
    await page.close();
  }
  assert.equal(new Set(Object.values(samples).map(bytes => bytes.toString('base64'))).size, 3);

  if (process.argv[3] === '--poll') await compareIntervals(browser, extractor, samples);
  else await compareAssertions(browser, extractor, samples);
} finally {
  try { extractor?.cleanup(); } finally {
    await Promise.all([browser?.close(), cleanupOCR(), fs.rm(temp, { recursive: true, force: true })]);
  }
}

async function compareAssertions(browser, extractor, samples) {
  for (const mode of ['saved', 'failed']) {
    const page = await open(browser, mode);
    const methods = checks(page, extractor);
    const screenshot = page.screenshot.bind(page);
    let frames;
    page.screenshot = async options => {
      const at = now();
      const bytes = await screenshot(options);
      frames?.push({ at, bytes });
      return bytes;
    };
    for (const duration of durations) {
      for (const pause of [0, 40, 150]) {
        for (const [method, check] of Object.entries(methods)) {
          frames = [];
          const result = await trial(page, check, duration, pause, frames);
          const evidence = frames.map(({ at, bytes }) => {
            const pixels = crop(bytes);
            const label = Object.keys(samples).find(key => samples[key].equals(pixels));
            assert(label === mode || label === 'blank', 'Unrecognized toast pixels: ' + label);
            return { ms: Math.round(at - frames[0].at), label };
          });
          for (const { first, count, accepted } of result.attempts) {
            if (accepted) assert.equal(evidence[first + count - 1].label, mode, 'Accepted a blank frame');
          }
          const seen = evidence.some(f => f.label === mode);
          // The two-step check only reads text in its second screenshot.
          // A toast seen solely by the visibility gate isn't an OCR rejection.
          const checked = result.attempts.some(({ first, count }) =>
            (method !== 'sequential' || count === 2) && evidence[first + count - 1].label === mode);
          const row = { mode, duration, pause, method, ...result, seen, checked, evidence };
          rows.push(row);
          await fs.appendFile(path.join(output, 'trials.jsonl'), JSON.stringify(row) + '\n');
        }
        console.log(mode, duration, pause, rows.slice(-5).map(r => r.accepted ? 'pass' : r.checked ? 'reject' : 'miss'));
      }
    }
    await page.close();
  }
  assert.equal(rows.length, 120);
  const summary = [];
  for (const method of new Set(rows.map(r => r.method))) {
    for (const mode of ['saved', 'failed']) {
      const group = rows.filter(r => r.method === method && r.mode === mode);
      summary.push({ method, mode, trials: group.length,
        accepted: group.filter(r => r.accepted).length,
        checked: group.filter(r => r.checked).length,
        missed: group.filter(r => !r.checked).length });
    }
  }
  await fs.writeFile(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  for (const row of rows.filter(r => r.duration === 1000 && !r.pause)) {
    assert(row.checked, 'Long control missed by ' + row.method);
    if (row.mode === 'saved') assert(row.accepted, row.method + ' failed the long positive control');
  }
}

// Exercise the library's own retry loop. The earlier comparison above schedules
// single-shot assertions externally, so it cannot verify pollInterval.
async function compareIntervals(browser, extractor, samples) {
  const trials = [];
  for (const mode of ['saved', 'failed', 'missing', 'duplicate']) {
    const page = await open(browser, mode);
    const { variant } = checks(page, extractor);
    const screenshot = page.screenshot.bind(page);
    let frames;
    page.screenshot = async options => {
      const at = now();
      const bytes = await screenshot(options);
      frames.push({ at, bytes });
      return bytes;
    };
    for (const duration of mode === 'saved' ? durations : [1000]) {
      const offsets = duration === 1000 ? [75] : [25, 75, 125, 175, 225];
      for (const [index, offset] of offsets.entries()) {
        for (const interval of index % 2 ? [40, undefined] : [undefined, 40]) {
          // Selecting the preset clears any previous toast.
          await page.mouse.click(170 + durations.indexOf(duration) * 110, 234);
          frames = [];
          const start = now();
          const [accepted] = await Promise.all([
            attempt(() => variant(interval === undefined ? { timeout: 700 } : { timeout: 700, pollInterval: interval })),
            sleep(offset).then(() => page.mouse.click(200, 299)),
          ]);
          const elapsed = Math.round(now() - start);
          const evidence = frames.map(({ at, bytes }) => {
            const pixels = crop(bytes);
            const label = Object.keys(samples).find(key => samples[key].equals(pixels));
            assert(label === 'blank' || (label && label === mode), 'Unexpected notification pixels');
            return { ms: Math.round(at - start), label };
          });
          assert(evidence.length, 'Missing screenshot');
          trials.push({ mode, duration, offset, interval: interval ?? 'default', accepted, elapsed, evidence });
          await fs.appendFile(path.join(output, 'trials.jsonl'), JSON.stringify(trials.at(-1)) + '\n');
          if (accepted) assert.equal(evidence.at(-1).label, 'saved', 'Accepted a non-success frame');
          if (duration === 1000) {
            assert.equal(accepted, mode === 'saved', 'Unexpected long control outcome');
            if (mode === 'failed') assert(evidence.some(f => f.label === 'failed'), 'Missed wrong-message control');
          }
        }
      }
    }
    await page.close();
  }
  for (const interval of ['default', 40]) {
    for (const duration of durations) {
      const group = trials.filter(t => t.mode === 'saved' && t.duration === duration && t.interval === interval);
      console.log(interval, duration, 'ms:', group.filter(t => t.accepted).length, '/', group.length,
        'caught in', group.reduce((n, t) => n + t.evidence.length, 0), 'screenshots');
    }
  }
  console.log('Verified', trials.length, 'variant polling trials');
}
