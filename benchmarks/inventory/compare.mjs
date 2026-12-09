import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { compareScreen } from '../../packages/core/dist/author/index.js';

const { PNG } = createRequire(new URL('../../packages/core/package.json', import.meta.url))('pngjs');
const [storageRoot, evidence, output] = process.argv.slice(2);
assert(storageRoot && evidence && output, 'Usage: node benchmarks/inventory/compare.mjs <baseline screens> <maintenance evidence> <new output directory>');
await fs.mkdir(output);

async function compare(screen, screenshot) {
  return compareScreen({ screen, screenshot, storageRoot });
}

const movedCapture = path.join(evidence, '3457-inventory-before.png');
const moved = await compare('inventory', movedCapture);
const movedHeader = moved.targets.find(target => target.name === 'skuHeader');
assert.equal(movedHeader?.status, 'moved');
assert.equal(moved.translation?.anchors.length, 3);

const obscured = PNG.sync.read(await fs.readFile(movedCapture));
const covered = movedHeader.reviewBounds;
assert(covered);
for (let y = covered.y; y < covered.y + covered.height; y++) {
  for (let x = covered.x; x < covered.x + covered.width; x++) {
    obscured.data.writeUInt32BE(0x334455ff, (y * obscured.width + x) * 4);
  }
}
const obscuredCapture = path.join(output, 'obscured-capture.png');
await fs.writeFile(obscuredCapture, PNG.sync.write(obscured));

const cases = [
  { id: 'moved', title: 'Window moved', screen: 'inventory', element: 'skuHeader', screenshot: movedCapture, expected: 'moved', explanation: 'All three targets support the same shift. The SKU template still matches.' },
  { id: 'renamed', title: 'Header renamed', screen: 'inventory', element: 'skuHeader', screenshot: path.join(evidence, '3458-inventory-open.png'), expected: 'unmatched', explanation: 'The title and search controls still establish the layout. The old SKU template misses where Item code is now visible.' },
  { id: 'obscured', title: 'Header obscured', screen: 'inventory', element: 'skuHeader', screenshot: obscuredCapture, expected: 'unmatched', explanation: 'The same position is covered. The API reports an unmatched template in both cases. Inspect the crop before deciding whether an edit is needed.' },
  { id: 'stock', title: 'Stock count regressed', screen: 'item-details', element: 'units', screenshot: path.join(evidence, '3459-details.png'), expected: 'unmatched', explanation: 'The other detail targets still match. The saved units template includes the old value, so it misses. The Playwright assertion separately checks the value and rejects 0 units.' },
];
const normalDetails = await compare('item-details', path.join(evidence, '3458-details.png'));
assert.equal(normalDetails.targets.find(target => target.name === 'units')?.status, 'moved');

const results = [];
for (const entry of cases) {
  const result = await compare(entry.screen, entry.screenshot);
  const target = result.targets.find(row => row.name === entry.element);
  assert.equal(target?.status, entry.expected, entry.id);
  assert(result.translation && target.reviewBounds, `Keep a supported review crop for ${entry.id}`);
  if (entry.id === 'stock') assert.equal(result.translation.anchors.length, 4);
  const saved = target.templates.find(template => template.variant === target.candidates[0]?.variant);
  assert(saved);
  await fs.copyFile(path.join(storageRoot, saved.path), path.join(output, `${entry.id}-saved.png`));
  const image = PNG.sync.read(await fs.readFile(entry.screenshot));
  const { x, y, width, height } = target.reviewBounds;
  const cropWidth = Math.min(image.width - x, width + (entry.id === 'renamed' ? 56 : 0));
  const crop = new PNG({ width: cropWidth, height });
  PNG.bitblt(image, crop, x, y, cropWidth, height, 0, 0);
  await fs.writeFile(path.join(output, `${entry.id}-observed.png`), PNG.sync.write(crop));
  results.push({ case: entry.id, ...result });
  console.log(entry.id, target.status, target.candidates[0]?.confidence.toFixed(3), result.translation.anchors.join(', '));
}
await fs.writeFile(path.join(output, 'comparison.json'), JSON.stringify(results, null, 2) + '\n');

const sections = cases.map((entry, index) => {
  const target = results[index].targets.find(row => row.name === entry.element);
  const score = target.candidates[0]?.confidence.toFixed(3) ?? 'Unavailable';
  return `<section><h2>${entry.title}</h2><p>${entry.explanation}</p>
    <div class="images"><figure><img src="${entry.id}-saved.png" alt="Saved template"><figcaption>Saved template</figcaption></figure>
    <figure><img src="${entry.id}-observed.png" alt="Region on the new capture"><figcaption>New capture</figcaption></figure></div>
    <p class="evidence">${entry.element} · ${target.status} · best candidate score ${score} · ${results[index].translation.anchors.length} layout anchors</p>
  </section>`;
}).join('');
await fs.writeFile(path.join(output, 'review.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Inventory comparison review</title><style>
body{font:16px/1.5 system-ui,sans-serif;margin:32px auto;max-width:760px;padding:0 16px;color:#19273a}
h2{margin:0} section{padding:18px 0;border-top:1px solid #bdc8d8}
.images{display:flex;flex-wrap:wrap;gap:24px} figure{margin:0}
img{height:54px;max-width:100%;object-fit:contain;object-position:left;border:1px solid #bdc8d8}
figcaption,.evidence{color:#46556b;font-size:14px}
</style><h1>Inventory screen comparison</h1>
<p>Compare the saved targets with the changed capture. A match score measures template similarity. The test still decides whether the app behaved correctly.</p>
<p><a href="comparison.json">Full comparison evidence</a></p>${sections}</html>`);
