import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { identifyScreen } from '../../packages/core/dist/author/index.js';

const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const [storageRoot, output, baseURL = 'http://localhost:3456'] = process.argv.slice(2);
if (!storageRoot || !output) throw new Error('Usage: node benchmarks/inventory/identify.mjs <authored-library> <new-output-dir> [base-url]');
await fs.mkdir(output);
const checks = [];
const browser = await chromium.launch();
let lookalikes;
try {
  for (const seed of [0.25, 0.75]) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    // Repeatable placement for this evaluator-owned input driver.
    await page.addInitScript(value => { Math.random = () => value; }, seed);
    await page.goto(baseURL);

    async function check(name, status, best, library = storageRoot) {
      const file = `${name}-${seed}.png`;
      const screenshot = path.join(output, file);
      await page.screenshot({ path: screenshot });
      const result = await identifyScreen({ screenshot, storageRoot: library });
      checks.push({ name, seed, file, ...result });
      assert.equal(result.status, status, name);
      if (best) assert.equal(result.candidates[0]?.name, best, name);
      console.log(name, seed, result.status, result.candidates[0]?.name);
    }

    await check('desktop', 'insufficient evidence', 'desktop');
    await page.mouse.click(190, 240);
    await check('inventory', 'likely match', 'inventory');
    const x = 10 + Math.floor(seed * 240);
    const y = 10 + Math.floor(seed * 190);
    await page.mouse.click(x + 120, y + 126);
    await page.keyboard.type('LT240');
    await page.mouse.click(x + 120, y + 223);
    await check('item-details', 'likely match', 'item-details');
    if (seed === 0.25) {
      lookalikes = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-identify-lookalikes-'));
      for (const name of ['item-details', 'item-details-copy']) {
        await fs.cp(path.join(storageRoot, 'item-details'), path.join(lookalikes, name), { recursive: true });
      }
      await check('lookalike', 'ambiguous', undefined, lookalikes);
    }
    // Hide everything except the title row and prove one visible anchor is insufficient.
    await page.evaluate(top => {
      const ctx = document.querySelector('canvas').getContext('2d');
      ctx.fillStyle = '#334455';
      ctx.fillRect(0, top + 56, 1200, 800);
    }, y);
    await check('partial', 'insufficient evidence');
    await page.evaluate(() => {
      const ctx = document.querySelector('canvas').getContext('2d');
      ctx.fillStyle = '#334455';
      ctx.fillRect(0, 0, 1200, 800);
    });
    await check('unknown', 'insufficient evidence');
    await page.close();
  }
} finally {
  await browser.close();
  if (lookalikes) await fs.rm(lookalikes, { recursive: true, force: true });
  await fs.writeFile(path.join(output, 'identification.json'), JSON.stringify(checks, null, 2) + '\n');
}

const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const cards = checks.map(check => {
  const boxes = (check.candidates[0]?.targets ?? []).filter(target => target.outcome === 'matched' && target.bounds).map(target => {
    const { x, y, width, height } = target.bounds;
    return `<span class="box" style="left:${x / 12}%;top:${y / 8}%;width:${width / 12}%;height:${height / 8}%"
      title="${escape(target.name)}"></span>`;
  }).join('');
  const ranks = check.candidates.map(candidate => `<li><strong>${escape(candidate.name)}</strong>
    · score ${candidate.score.toFixed(2)} · ${candidate.distinctiveMatches} distinctive matches
    <ul>${candidate.targets.map(target => `<li>${escape(target.name)} · ${escape(target.outcome)}
    · confidence ${target.confidence.toFixed(2)}${target.shared ? ' · shared' : ''}</li>`).join('')}</ul></li>`).join('');
  return `<section><h2>${escape(check.name)} · ${check.seed}</h2><p>${escape(check.status)}</p>
    <div class="shot"><img src="${escape(check.file)}" alt="Inventory capture for ${escape(check.name)}">${boxes}</div>
    <details><summary>Ranked candidates and target evidence</summary><ol>${ranks}</ol></details></section>`;
}).join('');
await fs.writeFile(path.join(output, 'review.html'), `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Inventory screen identification</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;margin:40px auto;padding:0 20px;max-width:900px;color:#17283c;background:#f6f8fb}
section{margin-bottom:24px;padding:20px;background:white;border:1px solid #d8e1e8}
h2{margin:0}.shot{position:relative}.shot img{display:block;width:100%}
.box{position:absolute;box-sizing:border-box;border:2px solid #25c496;box-shadow:0 0 0 1px #173454}
details{margin-top:12px}summary{cursor:pointer}
</style><h1>Inventory screen identification</h1>
<p>Green boxes show the leading candidate's consistent matches. Open the evidence for other candidates, missing targets and confidence scores.</p>
<p><a href="identification.json">Full identification evidence</a></p>${cards}</html>`);
