import { expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { createFixture, ElementType } from '../src/index.js';

const test = createFixture();
const frame = (name: string) => readFileSync(fileURLToPath(new URL(
  '../../../benchmarks/paired/frames/' + name + '.png', import.meta.url,
)));

test('measure RGB budgets on the same correctly located button', async ({ page, vision }, info) => {
  const original = frame('classic');
  const button = new PNG({ width: 180, height: 48 });
  PNG.bitblt(PNG.sync.read(original), button, 360, 352, 180, 48, 0, 0);
  const templatePath = info.outputPath('saving.png');
  writeFileSync(templatePath, PNG.sync.write(button));
  writeFileSync(info.outputPath('blank.png'), original);
  const preview = vision.screen({
    name: 'preview', blankScreenPath: info.outputPath('blank.png'),
    elementConfigs: [{ name: 'save', type: ElementType.BUTTON, templatePath }],
  }, { scale: 1.25 });
  const save = preview.element('save');
  await page.setViewportSize({ width: 840, height: 640 });
  await page.setContent('<body style="margin:0"><canvas width="840" height="640"></canvas></body>');

  // Fixture authoring only. The assertion sees the same PNGs and screenshots
  // as the runtime scale replay, with no expected position passed to PSV.
  const bounds = { x: 482, y: 472, width: 225, height: 60 };
  async function compare(target: typeof save, file: string) {
    let count = 0;
    try {
      await target.toHaveAppearance(file, { timeout: 0 });
    } catch (error) {
      const result = error instanceof Error && error.message.match(/(\d+) of 13500 pixels differ in RGB/);
      if (!result) throw error;
      count = Number(result[1]);
    }
    expect(target.info().location).toEqual(bounds);
    return count;
  }

  const samples = [];
  for (const renderer of ['frozen', 'canvas'] as const) {
    const source = renderer === 'frozen' ? frame('scaled-frame') : original;
    const paint = async (offset: number, change: string) => {
      await page.evaluate(async ({ src, renderer, change, offset }) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const ctx = document.querySelector('canvas')!.getContext('2d')!;
        ctx.fillStyle = '#2c5aa0';
        ctx.fillRect(0, 0, 840, 640);
        if (renderer === 'frozen') ctx.drawImage(image, offset - 32, offset - 32);
        else ctx.drawImage(image, offset, offset, 715, 555);
        ctx.fillStyle = 'red';
        if (change === 'speck') ctx.fillRect(490, 490, 2, 2);
        if (change === 'patch') ctx.fillRect(490, 490, 8, 8);
        // Copy nearby solid blue over the last period of the ellipsis.
        if (change === 'missing-dot') ctx.drawImage(ctx.canvas, 631, 490, 7, 9, 631, 501, 7, 9);
      }, { src: 'data:image/png;base64,' + source.toString('base64'), renderer, change, offset });
    };
    async function author(offset: number) {
      await paint(offset, 'none');
      const file = renderer + '-' + offset + '.png';
      const blankScreenPath = info.outputPath(renderer + '-' + offset + '-blank.png');
      await page.screenshot({ path: blankScreenPath });
      const clip = { ...bounds, x: 450 + offset, y: 440 + offset };
      await page.screenshot({ clip, path: info.outputPath(file) });
      const target = vision.screen({
        name: renderer, blankScreenPath,
        elementConfigs: [{ name: 'save', type: ElementType.BUTTON, templatePath: info.outputPath(file) }],
      }).element('save');
      return () => compare(target, file);
    }
    const fromOrigin = await author(0);
    const fromSamePosition = await author(32);
    for (const change of ['none', 'speck', 'patch', 'missing-dot'] as const) {
      await paint(32, change);
      const scaled = await compare(save, 'saving.png');
      const moved = await fromOrigin();
      const native = await fromSamePosition();
      if (change === 'none') expect(native).toBe(0);
      else if (change === 'missing-dot') expect(native).toBeGreaterThan(0);
      else expect(native).toBe(change === 'speck' ? 4 : 64);
      await page.screenshot({ clip: bounds, path: info.outputPath(renderer + '-' + change + '.png') });
      samples.push({ renderer, change, scaled, moved, native });
    }
  }
  // Simulate allowances on the observed RGB counts. Production remains strict.
  const budget = Math.max(...samples.filter(s => s.change === 'none').map(s => s.scaled));
  const rows = samples.map(sample => ({ ...sample, acceptedAtScaledBudget: sample.scaled <= budget }));
  writeFileSync(info.outputPath('tolerance.json'), JSON.stringify({
    chromium: page.context().browser()?.version(), budget, rows,
  }, null, 2));
  console.table(rows);
});
