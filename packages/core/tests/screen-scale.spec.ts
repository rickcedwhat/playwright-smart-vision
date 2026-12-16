import { expect } from '@playwright/test';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { createFixture, ElementType } from '../src/index.js';

const test = createFixture();
const frame = (name: string) => fileURLToPath(new URL('../../../benchmarks/paired/frames/' + name + '.png', import.meta.url));

test('one authored size supports a 125% replay and a moved 100% window', async ({ page, vision }, info) => {
  await page.setViewportSize({ width: 840, height: 640 });
  const show = (name: string, width = 840, offset = 0) => page.setContent(
    `<body style="margin:0;background:#2c5aa0"><img style="position:absolute;left:${offset}px;top:${offset}px;width:${width}px"
    src="data:image/png;base64,${readFileSync(frame(name)).toString('base64')}">`,
  );
  // Author once from the 572 × 444 originals. The live replay is a different frame.
  mkdirSync(info.outputPath('references'), { recursive: true });
  const crop = (name: string, source: string, x: number, y: number, width: number, height: number) => {
    const image = new PNG({ width, height });
    PNG.bitblt(PNG.sync.read(readFileSync(frame(source))), image, x, y, width, height, 0, 0);
    const path = info.outputPath('references', name + '.png');
    writeFileSync(path, PNG.sync.write(image));
    return path;
  };
  const config = {
    name: 'preview', blankScreenPath: frame('original'), ready: 'title',
    elementConfigs: [
      { name: 'title', type: ElementType.LABEL, templatePath: crop('title', 'original', 24, 24, 208, 48) },
      { name: 'save', type: ElementType.BUTTON, variants: {
        ready: { template: crop('ready', 'original', 360, 352, 180, 48) },
        loading: { template: crop('loading', 'classic', 360, 352, 180, 48) },
      } },
      { name: 'project', type: ElementType.FIELD, templatePath: crop('project', 'original', 32, 104, 120, 24),
        ocrSource: 'live' as const, ocrRect: { x: 0, y: 36, width: 128, height: 48 } },
    ],
  };
  const references = () => readdirSync(info.outputPath('references')).map(name =>
    [name, readFileSync(info.outputPath('references', name))]);
  const before = references();
  const normal = vision.screen(config);
  const preview = vision.screen(config);
  const save = preview.element('save');
  const project = preview.element('project');
  const body = preview.below('title');
  await show('moved-frame');
  await save.toHaveVariant('loading', { timeout: 0 });
  expect(save.location()).toEqual({ x: 528, y: 456, width: 180, height: 48 });
  await project.toHaveValue('Atlas', { timeout: 0 });

  await show('scaled-frame');
  preview.setScale(1.25);
  expect(preview.count()).toBe(0);
  expect(save.location().width).toBe(0);
  expect(save.variant()).toBeUndefined();
  expect(() => project.value()).toThrow(/scale changed/);
  await preview.waitFor({ timeout: 3000 });
  await save.toHaveVariant('loading', { timeout: 0 });
  expect(save.info().location).toEqual({ x: 482, y: 472, width: 225, height: 60 });
  expect(save.info().appearance?.matched?.file).toBe(info.outputPath('references', 'loading.png'));
  preview.setScale(1.25);
  expect(() => preview.setScale(NaN)).toThrow(/positive/);
  expect(save.location().width).toBe(225);
  const connected = await body.getByText('Connected', { timeout: 0 });
  await project.toHaveValue('Atlas', { timeout: 0 });
  expect(project.info().ocrLocation).toEqual({ x: 72, y: 207, width: 160, height: 60 });

  await page.evaluate(() => document.addEventListener('click', event => {
    document.title = event.clientX + ',' + event.clientY;
  }, { once: true }));
  await save.click();
  expect(await page.title()).toMatch(/^59[45],502$/);

  await show('original', 715, 32);
  await expect(save.toHaveVariant('loading', { timeout: 0 })).rejects.toThrow(/ready/);
  await save.toHaveVariant('ready', { timeout: 0 });
  await show('moved-frame');
  preview.setScale(1);
  await expect(connected.click()).rejects.toThrow(/Repeat the text lookup/);
  await save.toHaveVariant('loading', { timeout: 0 });
  expect(save.location()).toEqual({ x: 528, y: 456, width: 180, height: 48 });
  await project.toHaveValue('Atlas', { timeout: 0 });
  expect(project.info().ocrLocation).toEqual({ x: 200, y: 244, width: 128, height: 48 });
  await body.getByText('Connected', { timeout: 0 });
  preview.setScale(1.25);
  const moved = normal.element('save');
  await moved.toHaveVariant('loading', { timeout: 0 });
  expect(moved.info().location).toEqual({ x: 528, y: 456, width: 180, height: 48 });
  await show('scaled-frame');
  await save.toHaveVariant('loading', { timeout: 0 });
  expect(references()).toEqual(before);
});

test('stored screen scales section and appearance evidence without replacing its original PNG', async ({ page, vision }, info) => {
  const { configure } = await import('../src/configure.js');
  const dir = info.outputPath('screens', 'preview');
  mkdirSync(dir + '/templates', { recursive: true });
  const original = readFileSync(frame('classic'));
  writeFileSync(dir + '/blank.png', original);
  writeFileSync(dir + '/templates/panel.png', original);
  const button = new PNG({ width: 180, height: 48 });
  PNG.bitblt(PNG.sync.read(original), button, 360, 352, 180, 48, 0, 0);
  writeFileSync(dir + '/templates/save.png', PNG.sync.write(button));
  writeFileSync(dir + '/index.json', JSON.stringify({
    elements: [{ name: 'save', type: 'button', filename: 'save.png', section: 'panel.png' }],
  }));
  await configure({ storage: { root: info.outputPath('screens') } });
  await page.setViewportSize({ width: 840, height: 640 });
  await page.setContent(`<body style="margin:0"><img src="data:image/png;base64,${readFileSync(frame('scaled-frame')).toString('base64')}">`);
  const preview = vision.screen('preview', { scale: 1.25 });
  const save = preview.element('save');
  await save.toBeVisible({ timeout: 0 });
  expect(save.info().location).toEqual({ x: 482, y: 472, width: 225, height: 60 });
  // Chromium and OpenCV can interpolate edges differently. Measure this
  // before introducing a defect so an existing mismatch cannot pass the test.
  async function differences() {
    try {
      await save.toHaveAppearance('save.png', { timeout: 0 });
      return 0;
    } catch (error) {
      const count = error instanceof Error && error.message.match(/(\d+) of 13500 pixels differ/);
      if (!count) throw error;
      return Number(count[1]);
    }
  }
  const baseline = await differences();
  await page.setContent(`<body style="margin:0"><img src="data:image/png;base64,${readFileSync(frame('scaled-frame')).toString('base64')}">
    <div style="position:absolute;left:490px;top:490px;background:red;width:8px;height:8px"></div>`);
  expect(await differences()).toBe(baseline + 64);
  const expected = info.attachments.find(item => item.name === 'save expected save.png')!;
  expect(PNG.sync.read(expected.body!)).toMatchObject({ width: 225, height: 60 });
  expect(readFileSync(dir + '/templates/save.png')).toEqual(PNG.sync.write(button));
  await expect(vision.screen('preview', { scale: 1000 }).refresh()).rejects.toThrow(/scaled size/);
});

test('downsampling cannot turn a flat image or label strip into a click', async ({ page, vision }, info) => {
  await page.setViewportSize({ width: 320, height: 240 });
  await page.setContent('<body onclick="document.title = \'clicked\'">Unrelated screen</body>');
  for (const width of [4, 64]) {
    const image = new PNG({ width, height: 4 });
    // A checkerboard averages to one shade. The wider image keeps a dark value area.
    for (let y = 0; y < 4; y++) for (let x = 0; x < width; x++) {
      const i = 4 * (width * y + x);
      image.data.fill(x < 32 && (x + y) % 2 ? 255 : 0, i, i + 3);
      image.data[i + 3] = 255;
    }
    const templatePath = info.outputPath('tiny-' + width + '.png');
    writeFileSync(templatePath, PNG.sync.write(image));
    const screen = vision.screen({
      name: 'small', blankScreenPath: frame('original'),
      elementConfigs: [{ name: 'tiny', templatePath, type: ElementType.BUTTON,
        ...(width === 64 && { ocrRect: { x: 32, y: 0, width: 32, height: 4 } }) }],
    }, { scale: 0.25 });
    await expect(screen.element('tiny').click({ timeout: 0 })).rejects.toThrow(/no visible detail/);
    await expect(screen.waitFor({ timeout: 100 })).rejects.toThrow(/no visible detail/);
  }
  expect(await page.title()).toBe('');
});
