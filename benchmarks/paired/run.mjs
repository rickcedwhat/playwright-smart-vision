import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { FieldExtractor } from '../../packages/core/dist/field-extractor.js';
import { ScreenResult } from '../../packages/core/dist/screen-result.js';
import { ensureOcrRuntime } from '../../packages/core/dist/screen.js';
import { getOCRUtil, cleanupOCR } from '../../packages/core/dist/utils/ocr.js';
import { findAllMatches } from '../../packages/core/dist/text-element.js';
import { assets, cases, fields, frames } from './cases.mjs';
import { applicable, score } from './score.mjs';

const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const { PNG } = require('pngjs');
const once = { timeout: 0 };
const file = key => fileURLToPath(new URL(frames[key], import.meta.url));
const elapsed = start => Math.round(performance.now() - start);

function prepare(dir) {
  const paths = {};
  for (const [name, [frame, x, y, w, h]] of Object.entries(assets)) {
    const image = new PNG({ width: w, height: h });
    PNG.bitblt(PNG.sync.read(fs.readFileSync(file(frame))), image, x, y, w, h, 0, 0);
    paths[name] = path.join(dir, name + '.png');
    fs.writeFileSync(paths[name], PNG.sync.write(image));
  }
  return paths;
}

async function show(page, frame) {
  const png = fs.readFileSync(file(frame));
  const { width, height, data } = PNG.sync.read(png);
  await page.setViewportSize({ width, height });
  await page.setContent('<body style="margin:0"><canvas></canvas></body>');
  await page.evaluate(async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.querySelector('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d').drawImage(image, 0, 0);
  }, 'data:image/png;base64,' + png.toString('base64'));
  assert.ok(PNG.sync.read(await page.screenshot()).data.equals(data), 'Rendered pixels differ for ' + frame);
}

async function run(method, browser, dir) {
  const paths = prepare(dir);
  const page = await browser.newPage();
  const rows = cases.filter(row => applicable(row, method));
  await show(page, rows[0].frame);
  const start = performance.now();
  await ensureOcrRuntime();
  const ocr = await getOCRUtil();
  const extractor = new FieldExtractor(ocr);
  const initMs = elapsed(start);
  let sample, query;
  const click = page.mouse.click.bind(page.mouse);
  page.mouse.click = (x, y, ...args) => {
    assert.ok(!sample.click);
    sample.click = [x, y];
    return click(x, y, ...args);
  };
  const screenshot = page.screenshot.bind(page);
  page.screenshot = (...args) => {
    if (sample) sample.captures++;
    return screenshot(...args);
  };
  const words = ocr.extractPageWords.bind(ocr);
  ocr.extractPageWords = async (image, layout = 'sparse') => {
    const result = await words(image, layout);
    sample.pages.push({ layout, width: image.readUInt32BE(16), matches: findAllMatches(result, query).map(m => m.location) });
    return result;
  };
  const text = ocr.extractText.bind(ocr);
  ocr.extractText = (...args) => {
    sample.reads++;
    return text(...args);
  };
  const locate = extractor.locateOnScreenshot.bind(extractor);
  extractor.locateOnScreenshot = async (...args) => {
    const result = await locate(...args);
    (sample.landmarks ??= []).push({ name: args[1].name, confidence: result.confidence, location: result.location });
    return result;
  };
  const extract = extractor.extractElements.bind(extractor);
  extractor.extractElements = async (...args) => {
    const result = await extract(...args);
    sample.matches = result.elements.map(({ name, confidence, location }) => ({ name, confidence, location }));
    return result;
  };
  const button = name => ({ name, type: 'button', templatePath: paths[name] });
  const field = name => ({ ...button(name), type: 'field', ocrRect: fields[name], ocrSource: 'live' });
  const bind = (frame, elementConfigs) => ScreenResult.bind(page, extractor, {
    name: 'paired', blankScreenPath: file(
      ['crm', 'inventory', 'toast'].includes(frame) ? frame :
      frame === 'zero' ? 'inventory' : frame === 'empty' ? 'toast' : 'light'
    ), elementConfigs,
  }, dir, { overlay: false });

  async function measure(action) {
    sample = { captures: 0, pages: [], reads: 0 };
    const before = performance.now();
    await action();
    const result = { ...sample, ms: elapsed(before) };
    sample = undefined;
    return result;
  }

  async function attempt(row) {
    query = row.query;
    const names = method === 'scoped' ? row.scope.map(([, name]) => name)
      : method === 'template' ? [row.target] : [];
    const configs = method === 'field' ? [field(row.field)] : names.map(button);
    const screen = bind(row.frame, configs);
    if (method === 'field') {
      const element = screen.element(row.field);
      sample.accepted = true;
      try {
        await element.toHaveValue(query, once);
      } catch (error) {
        if (!/does not have value/.test(error.message)) throw error;
        sample.accepted = false;
      }
      sample.read = element.info().value;
      sample.region = element.info().ocrLocation;
      return;
    }
    try {
      if (method === 'template') {
        await screen.element(row.target).click(once);
      } else {
        let scope = screen;
        if (method === 'scoped') {
          for (const [direction, name] of row.scope) scope = scope[direction](name);
        }
        const match = await scope.getByText(query, once);
        sample.text = match.text();
        await match.click();
      }
      assert.ok(sample.click, 'Successful action did not click');
    } catch (error) {
      if (error.cause && !/^Text scope anchor .* is not visible/.test(error.cause.message)) throw error;
      if (!/^(Text .* not found|Element .* not visible) within 0ms/.test(error.message)) throw error;
      sample.miss = (error.cause ?? error).message.split('\n')[0];
    }
  }

  const cold = await measure(() => attempt(rows[0]));
  const results = [];
  for (const row of rows) {
    await show(page, row.frame);
    const trials = [];
    for (let i = 0; i < 3; i++) trials.push(await measure(() => attempt(row)));
    const { ms, ...first } = trials[0];
    for (const { ms: time, ...repeat } of trials.slice(1)) assert.deepEqual(repeat, first, row.id);
    results.push({ id: row.id, ...score(row, first), ...first, ms: trials.map(t => t.ms) });
  }
  const controls = [];
  if (method === 'full') {
    await show(page, 'inventory');
    query = 'LT240';
    controls.push({ frame: 'inventory', label: 'strict', ...await measure(async () => {
      try {
        const item = await bind('inventory', []).getByText(query, { ...once, strict: true });
        await item.click();
      } catch (error) {
        if (!/^Ambiguous text LT240/.test(error.message)) throw error;
        sample.reason = error.message;
      }
    }) });
  }
  if (method === 'template') {
    const check = async (frame, label, config, action, rejection, extra = []) => {
      await show(page, frame);
      const element = bind(frame, [config, ...extra]).element(config.name);
      controls.push({ frame, label, ...await measure(async () => {
        try {
          await action(element);
          sample.passed = true;
        } catch (error) {
          if (!rejection?.test(error.message)) throw error;
          sample.passed = false;
          sample.reason = error.message.split('\n')[0];
        }
      }) });
    };
    const variant = (name, ...keys) => ({ name, type: 'button', variants: {
      [name]: { template: keys.map(key => paths[key]) },
    } });
    for (const frame of ['light', 'red']) {
      await check(frame, 'grayscale', variant('green', 'green'), e => e.toHaveVariant('green', once), /does not have variant/);
      await check(frame, 'RGB', variant('green', 'green'), e => e.toHaveAppearance('green.png', once), /pixels differ in RGB/);
    }
    for (const frame of ['classic', 'modern', 'scaled', 'light']) {
      await check(frame, 'grouped', variant('loading', 'saving', 'now'), e => e.toHaveVariant('loading', once), /does not have variant/);
    }
    await check('dark', 'dark crop', variant('title', 'title', 'darkTitle'), e => e.click(once));
    for (const extra of [[], [field('firstName')]]) {
      for (const [name, action] of Object.entries({
        visible: e => e.toBeVisible(once),
        variant: e => e.toHaveVariant('ready', once),
        appearance: e => e.toHaveAppearance('save.png', once),
      })) await check('crm', name + (extra.length ? '+field' : ''), variant('ready', 'save'), action, null, extra);
    }
  }
  return { method, initMs, cold, results, controls, browser: browser.version(),
    bytes: Object.fromEntries(Object.entries(paths).map(([key, p]) => [key, fs.statSync(p).size])) };
}

if (process.argv[2] === '--worker') {
  const browser = await chromium.launch();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paired-'));
  try {
    const result = await run(process.argv[3], browser, dir);
    const lines = values => '[\n' + values.map(value => JSON.stringify(value)).join(',\n') + '\n]';
    const { results, controls, ...metadata } = result;
    fs.writeFileSync(process.argv[4], JSON.stringify(metadata).slice(0, -1) +
      ',\n"results":' + lines(results) + ',\n"controls":' + lines(controls) + '}\n', { flag: 'wx' });
  } finally {
    await browser.close();
    await cleanupOCR();
    fs.rmSync(dir, { recursive: true, force: true });
  }
} else {
  const output = process.argv[2] ?? 'paired-results';
  fs.mkdirSync(output);
  for (const method of ['template', 'field', 'full', 'scoped']) {
    const dest = path.join(output, method + '.json');
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--worker', method, dest], { stdio: 'inherit' });
    if (child.status !== 0) throw child.error ?? new Error(method + ' failed');
    console.log(method, 'saved to', dest);
  }
}
