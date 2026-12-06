import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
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

const sections = checks.map(check => {
  const boxes = check.candidates.map(({ bounds, confidence }, index) =>
    `<span class="box candidate-${index}" style="left:${bounds.x / 12}%;top:${bounds.y / 8}%;width:${bounds.width / 12}%;height:${bounds.height / 8}%"
      title="Candidate ${index + 1}, confidence ${confidence.toFixed(3)}"></span>`).join('');
  return `<section><h2>${check.name} · ${check.seed}</h2><p>${check.status}</p>
    <div class="shot"><img src="${check.file}" alt="Inventory capture for ${check.name}">${boxes}</div>
    <p>${check.candidates.map((candidate, index) => `Candidate ${index + 1}: ${candidate.confidence.toFixed(3)}`).join(' · ')}</p></section>`;
}).join('');
await fs.writeFile(path.join(output, 'review.html'), `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Inventory element probe</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;margin:40px auto;padding:0 20px;max-width:900px;color:#17283c;background:#f6f8fb}
section{margin-bottom:24px;padding:20px;background:white;border:1px solid #d8e1e8}
h2{margin:0}.shot{position:relative}.shot img{display:block;width:100%}
.box{position:absolute;box-sizing:border-box;border:2px solid #25c496;box-shadow:0 0 0 1px #173454}
.candidate-1{border-color:#ffb956}
</style><h1>Inventory element probe</h1>
<p>Green marks the highest scoring candidate and amber marks the runner-up. A box shows a candidate, even when the evidence is insufficient.</p>
<p><a href="probe.json">Full probe evidence</a></p>${sections}</html>`);
