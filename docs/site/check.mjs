import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';

const server = serve();
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port + '/playwright-smart-vision/';
let browser;
try {
  browser = await chromium.launch();
  const p = await browser.newPage({ reducedMotion: 'reduce' });
  p.setDefaultTimeout(10000);
  const errors = [],
    links = new Set(),
    ids = new Map();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('response', (r) => {
    if (!r.ok()) errors.push(r.url());
  });
  for (const file of readdirSync('dist').filter((file) => file.endsWith('.html'))) {
    await p.goto(base + file);
    const info = await p.evaluate(() => ({
      ids: Array.from(document.querySelectorAll('[id]'), (e) => e.id),
      links: Array.from(document.links, (a) => a.href),
      images: Array.from(document.images, (img) => img.naturalWidth),
    }));
    assert(info.images.every(Boolean), file + ' missing image');
    ids.set(file, new Set(info.ids));
    info.links.forEach((link) => links.add(link));
    for (const width of [375, 768, 1280]) {
      await p.setViewportSize({ width, height: 800 });
      assert(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        file + ' overflows at ' + width,
      );
    }
  }
  for (const link of links) {
    if (!link.startsWith(new URL(base).origin)) continue;
    assert(link.startsWith(base), link);
    const url = new URL(link);
    const file = url.pathname.split('/').pop() || 'index.html';
    assert(ids.has(file), link);
    if (url.hash) assert(ids.get(file).has(decodeURIComponent(url.hash.slice(1))), link);
  }
  assert.deepEqual(errors, []);
  console.log(ids.size + ' pages checked for local links, anchors, media and overflow');
  await p.goto(base + 'guide.html');
  const example = await p.locator('article pre code').first().textContent();
  await p.locator('article a', { hasText: 'interactive example' }).click();
  assert.equal(p.url(), base);
  assert.equal(await p.evaluate(() => fillExample.join('\n')), example);
  async function run(expected) {
    await p.locator('#run').click();
    await p.locator('#run:enabled').waitFor();
    assert.equal(await p.locator('#title').innerText(), expected);
  }
  await run('Test passed');
  await p.goto(base + 'guide.html');
  await p.locator('article a', { hasText: 'playground' }).click();
  assert.equal(p.url(), base + '?playground');
  await p.locator('#moveBtn').click();
  await run('Test passed');
  await p.locator('#skip').check({ force: true });
  await run('Expected “Saving…” · saw “Saved”');
  assert.deepEqual(errors, []);
  console.log('Form, moved window and missing Saving state verified');
} finally {
  await browser?.close();
  server.close();
}
