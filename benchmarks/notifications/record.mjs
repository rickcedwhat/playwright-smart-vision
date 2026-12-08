import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const output = process.argv[2];
if (!output) throw new Error('Usage: record.mjs <new-output.mp4>');
const frames = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-toast-record-'));
const size = { width: 1200, height: 800 };
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: size, recordVideo: { dir: frames, size } });
  const page = await context.newPage();
  await page.addInitScript(() => { Math.random = () => 0.5; });
  await page.goto(new URL('../../packages/demo-app/index.html', import.meta.url).href);
  await page.waitForTimeout(850);
  await page.mouse.click(290, 240);
  await page.waitForTimeout(850);
  await page.mouse.click(240, 372);
  await page.waitForTimeout(850);
  await page.mouse.click(200, 299);
  await page.waitForTimeout(1400);
  await page.mouse.click(305, 234);
  await page.waitForTimeout(550);
  await page.mouse.click(200, 299);
  await page.waitForTimeout(900);
  await context.close();
  execFileSync('ffmpeg', ['-n', '-loglevel', 'error', '-i', await page.video().path(),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output]);
} finally {
  await browser.close();
  await fs.rm(frames, { recursive: true, force: true });
}
