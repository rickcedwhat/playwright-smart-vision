// Benchmark scheduling separately from recognition. Only a screenshot can match.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { FieldExtractor } from '../../packages/core/dist/field-extractor.js';
import { VISIBLE_CONFIDENCE } from '../../packages/core/dist/element.js';
import { ensureOcrRuntime } from '../../packages/core/dist/screen.js';
import { cleanupOCR, getOCRUtil } from '../../packages/core/dist/utils/ocr.js';
import { notificationControl } from './fixture.mjs';
import { installReplay, watchSurfaces } from './surfaces.mjs';
import { checkRetry } from './retry-checks.mjs';
import { lifecycle, replay, replayModes, saveInputs } from './handoff.mjs';
import { runCost } from './cost.mjs';

const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const { chromium, firefox, webkit } = require('@playwright/test');
const engines = { chromium, firefox, webkit };
const handoff = process.argv[3] === '--handoff';
const crossEngine = handoff || process.argv[3]?.startsWith('--engine=');
const engine = crossEngine && !handoff ? process.argv[3].slice('--engine='.length) : 'chromium';
assert(Object.hasOwn(engines, engine), 'Expected chromium, firefox or webkit');
assert(process.argv.length <= 4 && (!process.argv[3] || crossEngine ||
  ['--surfaces', '--cost', '--limits', '--per-canvas'].includes(process.argv[3])), 'Unknown retry benchmark option');
const { PNG } = require('pngjs');
const output = path.resolve(process.argv[2] ?? 'retry-results');
await fs.mkdir(output);
const html = await fs.readFile(new URL('../../packages/demo-app/index.html', import.meta.url), 'utf8');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-retry-'));
const config = { name: 'toast', type: 'label', templatePath: path.join(temp, 'toast.png') };
const shot = path.join(temp, 'frame.png');
const clip = { x: 150, y: 432, width: 434, height: 60 };
const presets = [1000, 250, 100, 50];
const perCanvas = process.argv[3] === '--per-canvas';
const limits = perCanvas || process.argv[3] === '--limits';
const cost = limits || process.argv[3] === '--cost';
const surfaces = cost || process.argv[3] === '--surfaces';
const methods = surfaces ? ['poll150', 'first350', 'all350', 'all150'] : ['poll150', 'poll40', 'dedup150', crossEngine ? 'all150' : 'signal'];
const modes = surfaces ? ['normal', 'second', 'overlay', 'replaced', 'unsupported', 'blocked', 'missing']
  : ['normal', 'missing', 'wrong', 'duplicate', 'busy', ...(handoff ? replayModes : [])];
const budget = 700;
const now = () => performance.now();
const summary = [];

function summarize(group) {
  const frames = group.flatMap(row => row.frames);
  const mean = values => values.length
    ? Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)) : null;
  return {
    mode: group[0].mode, duration: group[0].duration, method: group[0].method,
    trials: group.length, trialsWithExactFrame: group.filter(r => r.frames.some(f => f.exact)).length,
    caught: group.filter(r => r.caught).length,
    falseAccepts: group.filter(r => r.accepted && !r.caught).length,
    frameWakes: frames.filter(f => f.reason === 'frame' || f.reason === 'replacement-frame').length,
    screenshots: frames.length, duplicates: frames.filter(f => f.duplicate).length,
    searches: frames.filter(f => f.confidence !== undefined).length,
    ...(crossEngine && {
      sampledWindows: group.filter(r => r.renderWindowMs !== null).length,
      meanRenderWindowMs: mean(group.map(r => r.renderWindowMs).filter(ms => ms !== null)),
      meanTotalMs: mean(group.map(r => r.totalMs)),
      subscriptions: group.reduce((n, r) => n + (r.subscriptions ?? 0), 0),
      playbackErrors: group.flatMap(r => r.observer?.playbackErrors ?? []),
    }),
    meanPaintMs: mean(group.map(r => r.paintedMs).filter(ms => ms !== null)),
    meanWallMs: mean(group.map(r => r.elapsedMs)),
    meanNodeCpuMs: mean(group.map(r => r.cpuMs)),
    meanNodeRssDeltaBytes: mean(group.map(r => r.rssDelta)),
    meanCaptureMs: mean(frames.map(f => f.captureMs)),
    meanMatchMs: mean(frames.filter(f => f.confidence !== undefined).map(f => f.matchMs)),
    meanIntervalMs: mean(group.flatMap(r => r.frames.slice(1).map((f, i) => f.at - r.frames[i].at))),
  };
}


function crop(bytes) {
  const region = new PNG(clip);
  PNG.bitblt(PNG.sync.read(bytes), region, clip.x, clip.y, clip.width, clip.height, 0, 0);
  return region.data;
}

// Instrument only the fixture. Neither the scheduler nor matcher sees this clock.
function instrument(sampleFrames) {
  Math.random = () => 0.5;
  window.paints = [];
  if (sampleFrames) {
    // Sample the last draw at rendering opportunities, independently of
    // stream delivery. This is not evidence that a monitor presented it.
    window.renderSamples = [];
    function sample() {
      const visible = window.paints.at(-1)?.visible ?? false;
      if (visible !== (window.renderSamples.at(-1)?.visible ?? false)) {
        window.renderSamples.push({ visible, time: performance.now() });
      }
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  }
  const fill = CanvasRenderingContext2D.prototype.fillRect;
  CanvasRenderingContext2D.prototype.fillRect = function (x, y, ...args) {
    if ((x === 32 && y === 320) || (x === 40 && y === 328)) {
      window.paints.push({ visible: y === 328, time: performance.now() });
    }
    return fill.call(this, x, y, ...args);
  };
}

// Keep a signal that arrives during screenshot capture or matching until consumed.
async function arm() {
  const video = document.createElement('video');
  const canvas = document.querySelector('canvas');
  const stream = canvas.captureStream();
  let pending = false, callback, wake;
  window.disposeSignal = () => {
    if (callback !== undefined) video.cancelVideoFrameCallback(callback);
    stream.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    delete window.waitForFrame;
    delete window.disposeSignal;
  };
  video.srcObject = stream;
  video.muted = true;
  // Idle canvases may never publish a first frame. Repaint an opaque pixel
  // identically before timing, and bound startup even if playback fails.
  const playing = video.play();
  const ctx = canvas.getContext('2d');
  ctx.putImageData(ctx.getImageData(0, 0, 1, 1), 0, 0);
  let startup;
  try {
    await Promise.race([playing, new Promise((_, reject) => {
      startup = setTimeout(() => reject(new Error('No canvas stream during setup')), 2000);
    })]);
  } finally {
    clearTimeout(startup);
  }
  const next = () => {
    pending = true;
    wake?.();
    callback = video.requestVideoFrameCallback(next);
  };
  callback = video.requestVideoFrameCallback(next);
  window.waitForFrame = ms => new Promise(resolve => {
    const timer = setTimeout(() => { wake = undefined; resolve('fallback'); }, ms);
    wake = () => {
      clearTimeout(timer);
      pending = false;
      wake = undefined;
      resolve('frame');
    };
    if (pending) wake();
  });
}

async function measure(page, extractor, method, offset, minGap = 0) {
  const frames = [];
  const signal = method === 'signal' || method === 'all150' || (surfaces && !['poll150', 'dedup150'].includes(method));
  const dedup = method === 'dedup150' || signal;
  const store = process.memoryUsage().rss;
  const cpu = process.cpuUsage();
  const start = now();
  let triggerAt;
  const click = sleep(offset).then(async () => {
    triggerAt = now() - start;
    await page.mouse.click(200, 299);
  }).then(() => ({ ok: true }), error => ({ ok: false, error }));
  let reason = 'initial';
  try {
    do {
      const at = now();
      const bytes = await page.screenshot({ path: shot, timeout: 2000 });
      const captured = now();
      const skip = dedup && bytes.equals(frames.at(-1)?.bytes ?? Buffer.alloc(0));
      const match = skip ? undefined : await extractor.locateOnScreenshot(shot, config);
      const end = now();
      frames.push({ bytes, reason, at: at - start, captureMs: captured - at,
        matchMs: skip ? 0 : end - captured, confidence: match?.confidence });
      if (match && match.confidence >= VISIBLE_CONFIDENCE) break;
      const remaining = budget - (now() - start);
      if (remaining <= 0) break;
      if (signal) {
        const fallback = method.endsWith('350') || method === 'signal' ? 350 : 150;
        // The observer holds one pending wake. Count work already done toward
        // the start-to-start gap and never add the gap to the fallback timer.
        const deadline = Math.min(start + budget, end + fallback);
        const earliest = Math.min(at + minGap, deadline);
        while (now() < earliest) await sleep(Math.ceil(earliest - now()));
        if (now() >= start + budget) break;
        reason = await page.evaluate(ms => window.waitForFrame(ms), Math.max(0, deadline - now()));
      } else {
        reason = 'timer';
        await sleep(Math.min(remaining, method === 'poll40' ? 40 : 150));
      }
    } while (now() - start < budget);
  } catch (error) {
    // The click resolves to an outcome even on failure. Drain it before teardown.
    await click;
    throw error;
  }
  const outcome = await click;
  if (!outcome.ok) throw outcome.error;
  const elapsedMs = now() - start;
  const usage = process.cpuUsage(cpu);
  return { frames, elapsedMs, triggerAt, cpuMs: (usage.user + usage.system) / 1000,
    rssDelta: process.memoryUsage().rss - store };
}

async function run(page, extractor, expected, mode, duration, offset, method, metrics) {
  if (surfaces || replayModes.includes(mode)) await page.evaluate(ms => { window.duration = ms; }, duration);
  else await page.mouse.click(170 + presets.indexOf(duration) * 110, 234);
  await page.evaluate(() => { window.paints = []; window.renderSamples = []; });
  let result, subscriptions, observer;
  const watch = crossEngine ? method === 'all150' : surfaces && !['poll150', 'dedup150'].includes(method);
  const rendererStart = await metrics?.read();
  const start = now();
  let setupMs, teardownMs;
  try {
    if (watch) {
      subscriptions = await page.evaluate(watchSurfaces, {
        firstOnly: method === 'first350', follow: method === 'follow150' || method === 'quiet100' || !!metrics?.minGap,
        quietMs: method === 'quiet100' ? 100 : 0,
      });
      const supported = !['blocked', 'unsupported'].includes(mode);
      const multiple = mode === 'second' && method !== 'first350';
      if (!crossEngine) assert.equal(subscriptions, metrics?.count ?? (supported ? (multiple ? 2 : 1) : 0));
    }
    if (method === 'signal') await page.evaluate(arm);
    setupMs = now() - start;
    result = await measure(page, extractor, method, offset, metrics?.minGap);
  } finally {
    const closing = now();
    if (watch || method === 'signal') {
      const cleanup = await page.evaluate(() => window.disposeSignal?.());
      if (watch) {
        observer = cleanup;
        assert(cleanup.ended, 'Stream tracks must stop after every search');
        if (!crossEngine) assert.deepEqual(cleanup.playbackErrors, []);
      }
    }
    teardownMs = now() - closing;
  }
  const measurement = crossEngine ? { observer, setupMs, teardownMs, totalMs: now() - start } : metrics && {
    count: metrics.count, minGap: metrics.minGap, observer, setupMs, teardownMs, totalMs: now() - start,
    rendererTaskMs: await metrics.read() - rendererStart,
  };
  const visible = !['missing', 'duplicate', 'emptySwap'].includes(mode);
  if (visible) await page.waitForFunction(() => {
    return window.paints.some(p => p.visible) && !window.paints.at(-1).visible;
  }, undefined, { timeout: 2500 });
  const paints = await page.evaluate(() => window.paints);
  if (crossEngine) {
    const samples = await page.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => resolve(window.renderSamples))));
    measurement.renderWindowMs = samples.length >= 2 ? samples[1].time - samples[0].time : null;
  }
  const shown = paints.find(p => p.visible);
  const hidden = shown && paints[paints.findLastIndex(p => p.visible) + 1];
  assert.equal(Boolean(shown), visible);
  const { frames, ...stats } = result;
  // Decode and validate the entire message crop outside the timed search.
  const observations = frames.map(({ bytes, ...frame }, i) => ({
    ...frame, duplicate: i > 0 && bytes.equals(frames[i - 1].bytes),
    exact: crop(bytes).equals(expected),
  }));
  if (handoff) await saveInputs(output, frames, observations);
  const last = observations.at(-1);
  const accepted = last.confidence >= VISIBLE_CONFIDENCE;
  if (method === 'follow150' && accepted && last.exact) {
    const name = limits ? metrics.mode + '-' + duration : mode;
    await fs.writeFile(path.join(output, name + '-caught.png'), frames.at(-1).bytes);
  }
  if (mode === 'wrong' && accepted) {
    await fs.writeFile(path.join(output, method + '-wrong.png'), frames.at(-1).bytes);
  }
  return { mode, duration, offset, method, subscriptions, ...measurement, ...stats, paintedMs: hidden ? hidden.time - shown.time : null,
    accepted, caught: accepted && last.exact, frames: observations };
}

let browser, extractor;
try {
  browser = await engines[engine].launch();
  await ensureOcrRuntime();
  extractor = new FieldExtractor(await getOCRUtil());
  for (const mode of modes) {
    const boundary = replayModes.includes(mode);
    const ordinary = boundary || (surfaces ? mode !== 'missing' : mode === 'normal' || mode === 'busy');
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    if (boundary) {
      await page.addInitScript(instrument, true);
      await replay(page, output, mode);
    } else if (!surfaces || mode === 'normal') {
      const file = path.join(temp, mode + '.html');
      await fs.writeFile(file, ordinary ? html : notificationControl(html, mode));
      await page.addInitScript(instrument, !!crossEngine);
      await page.goto(pathToFileURL(file).href);
      await page.mouse.click(290, 240);
      await page.mouse.click(240, 372);
    }
    if (mode === 'normal') {
      const before = await page.screenshot({ path: path.join(output, 'before.png') });
      await page.mouse.click(200, 299);
      const reference = await page.screenshot({ path: path.join(output, 'saved.png') });
      assert(!crop(reference).equals(crop(before)), 'Calibration missed the toast');
      await fs.writeFile(config.templatePath, PNG.sync.write({ ...clip, data: crop(reference) }));
      const check = await extractor.locateOnScreenshot(path.join(output, 'saved.png'), config);
      assert(check.confidence >= VISIBLE_CONFIDENCE && check.location.x === clip.x && check.location.y === clip.y);
    }
    let expected = PNG.sync.read(await fs.readFile(config.templatePath)).data;
    if (boundary) {
      await page.evaluate(() => window.calibrate(true));
      const reference = crop(await page.screenshot());
      if (mode === 'video') {
        // Video color conversion is lossy. Verify its reference against the
        // original independently before checking exact replay bytes.
        const delta = reference.reduce((sum, v, i) => sum + Math.abs(v - expected[i]), 0);
        assert(delta / reference.length < 5, 'Video reference drifted from the saved toast');
      } else assert(reference.equals(expected), 'Replay changed reference pixels: ' + mode);
      expected = reference;
      await page.evaluate(() => window.calibrate(false));
      assert(!crop(await page.screenshot()).equals(expected));
    }
    if (cost) {
      await page.close();
      const trial = (page, ...args) => run(page, extractor, expected, ...args);
      summary.push(...await runCost(browser, output, trial, summarize, limits, perCanvas));
      break;
    }
    if (mode === 'busy') await page.evaluate(() => {
      const ctx = document.querySelector('canvas').getContext('2d');
      let n = 0;
      setInterval(() => {
        ctx.fillStyle = ++n % 2 ? 'red' : 'blue';
        ctx.fillRect(2, 2, 24, 24);
      }, 40);
    });
    if (surfaces) {
      await page.goto('about:blank');
      const png = async name => 'data:image/png;base64,' + await fs.readFile(path.join(output, name + '.png'), 'base64');
      await page.evaluate(installReplay, { mode, before: await png('before'), saved: await png('saved') });
      for (const show of [true, false]) {
        await page.evaluate(value => window.calibrate(value), show);
        const frame = await page.screenshot();
        assert.equal(crop(frame).equals(expected), show, 'Unexpected replay pixels: ' + mode);
      }
    }
    const durations = boundary ? [50, 100, 250] : surfaces
      ? (ordinary ? [100, 500] : [100])
      : mode === 'normal' ? [50, 100, 250] : mode === 'busy' ? [100] : [250];
    for (const duration of durations) {
      const rows = [];
      for (const offset of ordinary && duration !== 500 ? [25, 75, 125, 175, 225] : [75]) {
        const first = (rows.length / methods.length) % methods.length;
        for (const method of methods.slice(first).concat(methods.slice(0, first))) {
          const row = await run(page, extractor, expected, mode, duration, offset, method);
          if (crossEngine) checkRetry(row, VISIBLE_CONFIDENCE);
          if (mode === 'tainted' && method === 'all150') assert.equal(row.subscriptions, 0);
          rows.push(row);
          await fs.appendFile(path.join(output, 'runs.jsonl'), JSON.stringify(row) + '\n');
        }
      }
      for (const method of methods) {
        const group = rows.filter(row => row.method === method);
        const stats = summarize(group);
        console.log(mode, duration, method, stats.caught, 'caught,', stats.falseAccepts, 'false accepts');
        summary.push(stats);
      }
    }
    await page.close();
  }
  if (handoff) {
    const result = await lifecycle(browser);
    await fs.writeFile(path.join(output, 'lifecycle.json'), JSON.stringify(result, null, 2) + '\n');
  }
  await fs.writeFile(path.join(output, 'summary.json'), JSON.stringify({
    [engine]: browser.version(), threshold: VISIBLE_CONFIDENCE, budget, summary,
  }, null, 2) + '\n');
  if (!cost) assert(summary.some(r => r.mode === 'normal' && r.caught), 'No positive control matched');
  assert(summary.every(r => !['missing', 'wrong', 'duplicate'].includes(r.mode) || !r.trialsWithExactFrame),
    'A negative control contained the exact target');
  if (crossEngine) {
    for (const r of summary.filter(r => r.mode === 'normal' && r.duration === 250)) {
      assert(r.caught > 0, r.method + ' missed every 250 ms control');
    }
  } else assert(summary.some(r => r.frameWakes > 0), 'No video frame callbacks observed');
  if (surfaces && !cost) {
    for (const r of summary) {
      if (['blocked', 'unsupported'].includes(r.mode)) assert.equal(r.frameWakes, 0);
      const observesTarget = r.mode === 'normal' && r.method !== 'poll150'
        || r.mode === 'second' && r.method.startsWith('all');
      if (observesTarget && r.duration === 100) {
        assert(r.frameWakes > 0, r.mode + ' ' + r.method + ' never woke on a frame');
      }
      assert.equal(r.falseAccepts, 0);
      if (r.duration === 500) assert.equal(r.caught, r.trials, r.mode + ' ' + r.method + ' missed long control');
    }
  }
} finally {
  try {
    extractor?.cleanup();
  } finally {
    await Promise.all([browser?.close(), cleanupOCR(), fs.rm(temp, { recursive: true, force: true })]);
  }
}
