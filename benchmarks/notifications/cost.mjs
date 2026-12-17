import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { installReplay } from './surfaces.mjs';

// Keep extra surfaces small, visible and outside the toast. Every animated
// canvas draws at the same cadence, independently of the screenshot loop.
function addWidgets({ count, mode }) {
  const canvases = [document.querySelector('canvas')];
  for (let i = 1; i < count; i++) {
    const tile = document.createElement('canvas');
    tile.width = 92;
    tile.height = 44;
    tile.style.cssText = 'position:fixed;top:8px;left:' + (i * 100) + 'px';
    document.body.append(tile);
    canvases.push(tile);
  }
  let tick = 0;
  const draw = () => {
    tick++;
    for (const [i, canvas] of canvases.entries()) {
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#172f46';
      ctx.fillRect(0, 0, 92, 44);
      ctx.fillStyle = '#70d8ba';
      for (let j = 0; j < 12; j++) {
        const height = 4 + ((tick + i + j * 7) % 30);
        ctx.fillRect(6 + j * 7, 39 - height, 4, height);
      }
    }
  };
  // Reserve the main canvas for the toast except in the original idle/motion controls.
  if (mode !== 'idle' && mode !== 'motion') canvases.shift();
  draw();
  if (['motion', 'busyMiss', 'busyToast'].includes(mode)) setInterval(draw, 40);
}

async function costMetrics(page) {
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  return async () => {
    const { metrics } = await session.send('Performance.getMetrics');
    const task = metrics.find(m => m.name === 'TaskDuration');
    assert(task, 'Missing renderer task time');
    return task.value * 1000;
  };
}

const gaps = new Map([['cap75', 75], ['cap100', 100]]);

function validateCost(rows, limits) {
  for (const row of rows) {
    assert.equal(row.accepted, row.caught, 'False acceptance');
    if (row.duration === 0) assert(!row.frames.some(f => f.exact), 'Unexpected toast');
    if (row.method === 'dedup150') continue;
    if (row.minGap) {
      for (let i = 1; i < row.frames.length; i++) {
        const delta = row.frames[i].at - row.frames[i - 1].at;
        assert(delta >= row.minGap - 0.001, 'Screenshot started before the minimum interval');
      }
    }
    if (row.mode === 'motion') {
      assert.equal(row.observer.deliveringSources, row.count, 'Missing animated source');
    }
    const swapped = ['replaced', 'delayed', 'emptySwap'].includes(row.mode);
    const follows = swapped && (row.method === 'follow150' || gaps.has(row.method));
    assert.equal(row.observer.started, row.count + Number(follows));
    assert.equal(row.observer.changes, Number(follows));
    assert.equal(row.observer.stopped, row.observer.started);
  }
  if (limits) {
    for (const method of ['follow150', ...gaps.keys()]) {
      const group = rows.filter(r => r.method === method);
      assert(group.filter(r => r.mode === 'busyMiss').every(r => r.observer.deliveringSources === 11),
        'All animated charts must be active');
      // The main canvas can wake the search on its own. Require callbacks
      // from all 12 canvases on each busy page during a late trigger trial.
      for (const duration of [50, 100, 250]) {
        assert(group.some(r => r.mode === 'busyToast' && r.duration === duration &&
          r.offset >= 165 && r.observer.deliveringSources === r.count),
          'Missing chart activity for ' + method + ' at ' + duration + ' ms');
      }
      assert(group.some(r => r.mode === 'busyToast' && r.caught && r.frames.at(-1).reason === 'frame'),
        'No signal-driven match under load: ' + method);
      assert(group.some(r => r.mode === 'delayed' && r.caught && r.frames.at(-1).reason === 'replacement-frame'),
        'No catch from a replacement frame: ' + method);
      assert(group.some(r => r.mode === 'stillToast' && r.caught && r.frames.at(-1).reason === 'frame'),
        'No signal-driven match on a still page: ' + method);
    }
    return;
  }
  for (const mode of ['replaced', 'delayed']) {
    const group = rows.filter(r => r.mode === mode && r.method === 'follow150');
    const reason = mode === 'delayed' ? 'replacement-frame' : 'canvas-change';
    assert(group.some(r => r.caught && r.frames.at(-1).reason === reason),
      'No accepted screenshot triggered by ' + reason);
  }
}

function* cases(limits) {
  if (limits) {
    for (const mode of ['stillMiss', 'busyMiss']) yield { mode, count: 12, duration: 0, replay: 'missing' };
    for (const duration of [50, 100, 250]) {
      for (const mode of ['stillToast', 'busyToast']) yield { mode, count: 12, duration, replay: 'normal' };
    }
    yield { mode: 'delayed', count: 12, duration: 100, replay: 'delayed' };
    return;
  }
  for (const mode of ['idle', 'motion']) {
    for (const count of [1, 4, 12]) yield { mode, count, duration: 0, replay: 'missing' };
  }
  for (const mode of ['replaced', 'delayed', 'emptySwap']) {
    yield { mode, count: 12, duration: mode === 'emptySwap' ? 0 : 100, replay: mode };
  }
}

export async function runCost(browser, output, trial, summarize, limits) {
  const summary = [];
  const png = async name => 'data:image/png;base64,' + await fs.readFile(path.join(output, name + '.png'), 'base64');
  const before = await png('before');
  const saved = await png('saved');
  const rows = [];
  const orders = limits ? ['dedup150', 'follow150', ...gaps.keys()] : ['dedup150', 'all150', 'follow150'];
  for (const { mode, count, duration, replay } of cases(limits)) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    await page.evaluate(installReplay, { mode: replay, before, saved });
    await page.evaluate(addWidgets, { count, mode });
    const read = await costMetrics(page);
    // Two complete rotations. A 29 ms step avoids sampling only two phases
    // of a 100 ms cap, as the original 50 ms offset steps would do.
    const clicks = limits ? [20, 49, 78, 107, 136, 165, 194, 223] : [25, 75, 125, 175, 225];
    const offsets = duration ? clicks : orders.map(() => 75);
    if (count === 12) await page.screenshot({ path: path.join(output, mode + '.png') });
    for (const [i, offset] of offsets.entries()) {
      const first = i % orders.length;
      for (const method of orders.slice(first).concat(orders.slice(0, first))) {
        const row = await trial(page, replay, duration, offset, method, { count, read, mode, minGap: gaps.get(method) });
        row.mode = mode;
        rows.push(row);
        await fs.appendFile(path.join(output, 'runs.jsonl'), JSON.stringify(row) + '\n');
      }
    }
    for (const method of orders) {
      const group = rows.filter(r => r.mode === mode && r.duration === duration && r.count === count && r.method === method);
      const mean = key => group.reduce((sum, r) => sum + r[key], 0) / group.length;
      const stats = { ...summarize(group), count, meanSetupMs: mean('setupMs'),
        meanTeardownMs: mean('teardownMs'), meanTotalMs: mean('totalMs'), meanRendererTaskMs: mean('rendererTaskMs') };
      summary.push(stats);
      console.log(mode, duration, count, method, stats.caught, 'caught,', stats.screenshots, 'shots');
    }
    await page.close();
  }
  validateCost(rows, limits);
  return summary;
}
