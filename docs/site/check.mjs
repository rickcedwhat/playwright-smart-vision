import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { get } from 'node:http';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';

const server = serve();
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port + '/playwright-smart-vision/';
let browser;
try {
  // Send the raw request target without client-side URL normalization.
  const request = get({ host: '127.0.0.1', port: server.address().port, path: '//[' });
  const [response] = await once(request, 'response');
  response.resume();
  assert.equal(response.statusCode, 404);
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
  const root = new URL(base);
  for (const link of links) {
    const url = new URL(link);
    if (url.origin !== root.origin) continue;
    assert(url.pathname.startsWith(root.pathname), link);
    const file = url.pathname.slice(root.pathname.length) || 'index.html';
    assert(ids.has(file), link);
    if (url.hash) assert(ids.get(file).has(decodeURIComponent(url.hash.slice(1))), link);
  }
  assert.deepEqual(errors, []);
  console.log(ids.size + ' pages checked for local links, anchors, media and overflow');
  await p.goto(base + 'records.html');
  for (const [name, image] of [
    ['Discarded', 'discard'],
    ['Wrong customer', 'wrong'],
    ['Both changed', 'both'],
    ['Correct', 'reloaded'],
  ]) {
    await p.getByRole('button', { name, exact: true }).click();
    const visible = p.locator('.outcomes img:visible');
    assert.equal(await visible.count(), 1);
    assert.equal(await visible.getAttribute('src'), 'accounts-' + image + '.png');
  }
  await p.goto(base + 'customer.html');
  const videos = await p
    .locator('article video')
    .evaluateAll((items) =>
      items.map((video) => [video.src, video.poster, video.querySelector('track').src]),
    );
  assert.equal(videos.length, 2);
  for (const files of videos) {
    for (const [index, url] of files.entries()) {
      assert(url.startsWith(base), url);
      const response = await p.request.get(url);
      assert(response.ok(), url);
      assert.equal(response.headers()['content-type'], ['video/mp4', 'image/png', 'text/vtt'][index]);
    }
  }
  const walkthrough = await p.locator('article pre code').allTextContents();
  await p.goto(base + 'guide.html');
  const example = await p.locator('article pre code').first().textContent();
  assert(walkthrough.includes(example), 'Customer walkthrough and guide examples differ');
  const spec = readFileSync('../../packages/demo-tests/customer-walkthrough/customer.spec.mjs', 'utf8');
  assert(spec.includes(example), 'The executable customer test differs from the walkthrough');
  const lines = p.locator('#code > div');
  async function openDemo(linkText, url) {
    await p.locator('article a', { hasText: linkText }).click();
    // The HTML controls exist before the demo script renders the code and binds the buttons.
    await lines.first().waitFor();
    assert.equal(p.url(), url);
  }
  await openDemo('interactive example', base);
  assert.equal((await lines.allTextContents()).join('\n'), example);
  async function run(expected) {
    await p.locator('#run').click();
    await p.locator('#run:enabled').waitFor();
    assert.equal(await p.locator('#title').innerText(), expected);
  }
  await run('Test passed');
  await p.goto(base + 'guide.html');
  await openDemo('playground', base + '?playground');
  await p.getByRole('button', { name: 'Coordinates', exact: true }).click();
  for (const width of [1280, 375, 1024]) {
    await p.setViewportSize({ width, height: 800 });
    const canvas = await p.locator('#desktop').boundingBox();
    const target = await p.locator('#target').boundingBox();
    const pointer = await p.locator('#pointer').boundingBox();
    const scale = canvas.height / 376;
    assert(Math.abs(target.y - canvas.y - 261 * scale) < 1, 'target top');
    assert(Math.abs(target.height - 38 * scale) < 1, 'target height');
    assert(Math.abs(pointer.y - canvas.y - 280 * scale) < 1, 'pointer top');
  }
  await p.getByRole('button', { name: 'Smart Vision', exact: true }).click();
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
