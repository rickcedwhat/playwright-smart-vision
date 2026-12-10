import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const fixture = new URL('../../packages/core/tests/fixtures/contact-preferences.html', import.meta.url);
const viewport = { width: 1000, height: 620 };

function replace(source, before, after) {
  assert.equal(source.split(before).length, 2, 'Fixture changed: ' + before);
  return source.replace(before, after);
}

export async function writeCases(dir) {
  const original = await readFile(fixture, 'utf8');
  const redesign = replace(replace(original, '>Country</p>', '>Shipping country</p>'), '</style>',
    '#country-label { color: #533282; }\n#country-trigger { border: 2px solid #6945a0; border-radius: 9px; background: #f4ecff; color: #39205e; }\n</style>');
  const wrongSelection = replace(original, 'if (!option) return;', "if (!option || option.dataset.value === 'CA') return;");
  const wrongCode = html => replace(html, 'const values = new FormData(form);',
    "const values = new FormData(form);\n    if (values.get('country') === 'CA') values.set('country', 'MX');");
  const cases = {
    original, redesign, 'wrong-selection': wrongSelection,
    'original-wrong-code': wrongCode(original), 'wrong-code': wrongCode(redesign),
  };
  await mkdir(dir, { recursive: true });
  for (const [name, html] of Object.entries(cases)) {
    await writeFile(path.join(dir, name + '.html'), html, { flag: 'wx' });
  }
}

export async function captureEvidence(cases, visual, phase) {
  const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
  const { chromium } = require('@playwright/test');
  await mkdir(visual, { recursive: true });
  const video = path.join(visual, '.recording');
  const browser = await chromium.launch();
  try {
    const targets = phase === 'creation' ? ['original'] : ['original', 'redesign', 'wrong-code'];
    for (const target of targets) {
      const context = await browser.newContext({
        viewport, deviceScaleFactor: 1,
        ...(phase === 'creation' && { recordVideo: { dir: video, size: viewport } }),
      });
      const page = await context.newPage();
      const shot = name => page.screenshot({ path: path.join(visual, target + '-' + name + '.png') });
      await page.goto(pathToFileURL(path.join(cases, target + '.html')).href);
      await shot('start');
      await page.waitForTimeout(550);
      await page.getByRole('textbox', { name: 'Full name' }).fill('Ada');
      await page.locator('#country-trigger').click();
      await shot('menu');
      await page.waitForTimeout(550);
      await page.locator('#country-menu').getByRole('button', { name: 'Canada' }).click();
      assert.equal(await page.locator('input[name=country]').inputValue(), 'CA');
      await shot('selected');
      await page.waitForTimeout(550);
      await page.getByRole('button', { name: 'Save details' }).click();
      assert.equal(await page.locator('output').innerText(), target === 'wrong-code' ? 'Saved Ada (MX)' : 'Saved Ada (CA)');
      await shot('submitted');
      await page.waitForTimeout(650);
      await context.close();
      if (phase === 'creation') {
        execFileSync('ffmpeg', ['-loglevel', 'error', '-i', await page.video().path(), '-c:v', 'libx264',
          '-pix_fmt', 'yuv420p', path.join(visual, 'flow.mp4')]);
        await rm(video, { recursive: true });
      }
    }
  } finally {
    await browser.close();
  }
}
