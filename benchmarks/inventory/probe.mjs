import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { renderProbeReport } from './probe-report.mjs';
import { probeElement } from '../../packages/core/dist/author/index.js';

const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const [storageRoot, output, baseURL = 'http://localhost:3456'] = process.argv.slice(2);
if (!storageRoot || !output) throw new Error('Usage: node benchmarks/inventory/probe.mjs <authored-library> <new-output-dir> [base-url]');
await fs.mkdir(output);
const checks = [];
const browser = await chromium.launch();
try {
  for (const seed of [0.25, 0.75]) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    // Controlled placements for this evaluator, which exercises the ordinary launch action.
    await page.addInitScript(value => { Math.random = () => value; }, seed);
    await page.goto(baseURL);
    await page.mouse.click(190, 240);
    async function check(name, status) {
      const file = `${name}-${seed}.png`;
      const screenshot = path.join(output, file);
      await page.screenshot({ path: screenshot });
      const result = await probeElement({ screenshot, storageRoot, screen: 'inventory', element: 'skuHeader' });
      checks.push({ name, seed, file, ...result });
      assert.equal(result.status, status, name);
      console.log(name, seed, result.status, result.candidates.map(match => match.confidence.toFixed(3)));
      return result;
    }
    const moved = await check('moved', 'likely match');
    const [best] = moved.candidates;
    assert(best);
    const windowX = 10 + Math.floor(seed * 240);
    const windowY = 10 + Math.floor(seed * 190);
    assert(Math.abs(best.bounds.x - (windowX + 38)) < 12 && Math.abs(best.bounds.y - (windowY + 174)) < 18,
      'The probe should locate the visible SKU header in the translated window');
    await page.evaluate(({ x, y, width, height }) => {
      const ctx = document.querySelector('canvas').getContext('2d');
      // Add an identical candidate outside the window to simulate an indistinguishable lookalike.
      const copy = ctx.getImageData(x, y, width, height);
      ctx.putImageData(copy, 25, 30);
    }, best.bounds);
    const lookalike = await check('lookalike', 'ambiguous');
    assert(lookalike.candidates.some(({ bounds }) => bounds.x === 25 && bounds.y === 30));
    await page.reload();
    await page.mouse.click(190, 240);
    await page.evaluate(({ x, y, width, height }) => {
      const ctx = document.querySelector('canvas').getContext('2d');
      ctx.fillStyle = '#334455';
      ctx.fillRect(x - 10, y - 10, width + 20, height + 20);
    }, best.bounds);
    await check('obscured', 'insufficient evidence');
    await page.close();
  }
} finally {
  await browser.close();
  await fs.writeFile(path.join(output, 'probe.json'), JSON.stringify(checks, null, 2) + '\n');
}

await renderProbeReport(output, path.join(storageRoot, 'inventory/templates/sku-header.png'));
