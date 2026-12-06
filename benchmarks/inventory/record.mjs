import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const [destination, baseURL = 'http://localhost:3456'] = process.argv.slice(2);
if (!destination) throw new Error('Usage: node benchmarks/inventory/record.mjs <output.mp4> [base URL]');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-inventory-recording-'));
const size = { width: 1200, height: 800 };
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: size, recordVideo: { dir: directory, size } });
  const page = await context.newPage();
  // Fix the window placement for recording. Trial executions use normal translation.
  await page.addInitScript(() => { Math.random = () => 0.5; });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(baseURL);
  const pause = () => page.waitForTimeout(1400);
  await pause();
  await page.mouse.click(190, 240);
  await pause();
  await page.mouse.click(260, 231);
  await page.keyboard.type('LT240', { delay: 160 });
  await pause();
  await page.mouse.click(230, 328);
  await pause();
  await page.mouse.click(692, 390);
  await pause();
  await page.mouse.click(693, 468);
  await pause();
  await page.mouse.click(728, 564);
  await page.waitForTimeout(2200);
  if (errors.length) throw new Error(errors.join('\n'));
  await context.close();
  execFileSync('ffmpeg', ['-n', '-loglevel', 'error', '-i', await page.video().path(),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', destination]);
} finally {
  await browser.close();
  await fs.rm(directory, { recursive: true, force: true });
}
