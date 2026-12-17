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
  // In swap trials the main canvas is replaced, so only decorate the others.
  if (mode !== 'idle' && mode !== 'motion') canvases.shift();
  draw();
  if (mode === 'motion') setInterval(draw, 40);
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

function validateCost(rows) {
  for (const row of rows) {
    assert.equal(row.accepted, row.caught, 'False acceptance');
    if (row.duration === 0) assert(!row.frames.some(f => f.exact), 'Unexpected toast');
    if (row.method === 'dedup150') continue;
    if (row.mode === 'motion') assert(row.observer.callbacks > 0, 'No animation frames');
    const swapped = ['replaced', 'delayed', 'emptySwap'].includes(row.mode);
    const follows = swapped && row.method === 'follow150';
    assert.equal(row.observer.started, row.count + Number(follows));
    assert.equal(row.observer.changes, Number(follows));
    assert.equal(row.observer.stopped, row.observer.started);
  }
  for (const mode of ['replaced', 'delayed']) {
    const group = rows.filter(r => r.mode === mode && r.method === 'follow150');
    assert(group.some(r => r.caught), 'No positive match for ' + mode);
    assert(group.some(r => r.frames.some(f => f.reason === 'canvas-change')), 'No replacement wake for ' + mode);
    if (mode === 'delayed') assert(group.some(r => r.observer.replacementCallbacks > 0), 'No frames after swap');
  }
}

export async function runCost(browser, output, trial, summarize) {
  const summary = [];
  const png = async name => 'data:image/png;base64,' + await fs.readFile(path.join(output, name + '.png'), 'base64');
  const before = await png('before');
  const saved = await png('saved');
  const rows = [];
  const orders = ['dedup150', 'all150', 'follow150'];
  for (const mode of ['idle', 'motion', 'replaced', 'delayed', 'emptySwap']) {
    const active = mode === 'replaced' || mode === 'delayed';
    const counts = active || mode === 'emptySwap' ? [12] : [1, 4, 12];
    for (const count of counts) {
      const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
      const replay = mode === 'idle' || mode === 'motion' ? 'missing' : mode;
      await page.evaluate(installReplay, { mode: replay, before, saved });
      await page.evaluate(addWidgets, { count, mode });
      const read = await costMetrics(page);
      const offsets = active ? [25, 75, 125, 175, 225] : [75, 75, 75];
      if (count === 12) await page.screenshot({ path: path.join(output, mode + '.png') });
      for (const [i, offset] of offsets.entries()) {
        const first = i % orders.length;
        for (const method of orders.slice(first).concat(orders.slice(0, first))) {
          const row = await trial(page, replay, active ? 100 : 0, offset, method, { count, read });
          row.mode = mode;
          rows.push(row);
          await fs.appendFile(path.join(output, 'runs.jsonl'), JSON.stringify(row) + '\n');
        }
      }
      for (const method of orders) {
        const group = rows.filter(r => r.mode === mode && r.count === count && r.method === method);
        const mean = key => group.reduce((sum, r) => sum + r[key], 0) / group.length;
        const stats = { ...summarize(group), count, meanSetupMs: mean('setupMs'),
          meanTeardownMs: mean('teardownMs'), meanTotalMs: mean('totalMs'), meanRendererTaskMs: mean('rendererTaskMs') };
        summary.push(stats);
        console.log(mode, count, method, stats.caught, 'caught,', stats.screenshots, 'shots');
      }
      await page.close();
    }
  }
  validateCost(rows);
  return summary;
}
