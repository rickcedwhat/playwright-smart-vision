import { expect, test } from '@playwright/test';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { ElementType } from '../src/types.js';
import { OCRUtil } from '../src/utils/ocr.js';
import { ensureCvReady } from '../src/utils/vision.js';

for (const scale of [1, 2]) {
  test.describe(`named actions at scale ${scale}`, () => {
    test.use({ deviceScaleFactor: scale, viewport: { width: 640, height: 400 } });

    test('clicks only the live target and refuses a missing target', async ({ page }, info) => {
      await page.setContent(`
        <style>button { position: absolute; width: 100px; height: 40px; }</style>
        <button style="left:80px;top:60px">Approve</button>
        <button style="left:210px;top:140px">Cancel</button>
      `);
      await page.evaluate(() => {
        const hits: string[] = [];
        Reflect.set(window, 'recordedClicks', hits);
        document.addEventListener('click', event => {
          const target = event.target as HTMLElement;
          hits.push(`${target.textContent} ${event.clientX},${event.clientY}`);
        });
      });
      const clicks = () => page.evaluate(() => Reflect.get(window, 'recordedClicks'));
      const blankScreenPath = info.outputPath('blank.png');
      const templatePath = info.outputPath('approve.png');
      const button = page.getByRole('button', { name: 'Approve' });
      await page.screenshot({ path: blankScreenPath });
      await button.screenshot({ path: templatePath });
      await ensureCvReady();
      const extractor = new FieldExtractor(new OCRUtil());
      try {
        const screen = ScreenResult.bind(page, extractor, {
          name: 'approval', blankScreenPath,
          elementConfigs: [
            { name: 'approve', templatePath, type: ElementType.BUTTON },
            { name: 'offset', templatePath, type: ElementType.BUTTON,
              ocrRect: { x: 2 * scale, y: 5 * scale, width: 40 * scale, height: 20 * scale } },
          ],
        }, info.outputDir);
        const approve = screen.element('approve');
        await approve.waitFor();
        await approve.click();
        expect(await clicks()).toEqual(['Approve 130,80']);
        await screen.element('offset').click({
          strategy: {
            getPoint(rect) {
              expect(rect).toEqual({ x: 82, y: 65, width: 40, height: 20 });
              return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            },
          },
        });
        expect(await clicks()).toEqual(['Approve 130,80', 'Approve 102,75']);

        await approve.waitFor();
        await button.evaluate(element => {
          element.style.left = '350px';
          Object.assign((element.nextElementSibling as HTMLElement).style, { left: '80px', top: '60px' });
        });
        await approve.click();
        const expected = ['Approve 130,80', 'Approve 102,75', 'Approve 400,80'];
        expect(await clicks()).toEqual(expected);

        await button.evaluate(element => element.remove());
        await expect(approve.click({ timeout: 500 })).rejects.toThrow(/approve.*visible/);
        expect(await clicks()).toEqual(expected);
      } finally {
        extractor.cleanup();
      }
    });
  });
}

test('a section-scoped action never redirects to an exact match outside its section', async ({ page }, info) => {
  await page.setViewportSize({ width: 500, height: 240 });
  await page.setContent(`
    <style>button{width:120px;height:40px} section{width:210px;border:3px solid blue}</style>
    <section>Archived orders</section>
    <button onclick="this.textContent='Sent'">Approve</button>
    <button>Reject</button>
  `);
  const blankScreenPath = info.outputPath('blank.png');
  const sectionTemplatePath = info.outputPath('section.png');
  const approve = info.outputPath('approve.png');
  const reject = info.outputPath('reject.png');
  await page.screenshot({ path: blankScreenPath });
  await page.locator('section').screenshot({ path: sectionTemplatePath });
  await page.getByText('Approve').screenshot({ path: approve });
  await page.getByText('Reject').screenshot({ path: reject });
  await ensureCvReady();
  const extractor = new FieldExtractor(new OCRUtil());
  try {
    const screen = ScreenResult.bind(page, extractor, {
      name: 'orders', blankScreenPath,
      elementConfigs: [
        { name: 'approval', type: ElementType.BUTTON, sectionTemplatePath, templatePath: [approve, reject] },
        { name: 'state', type: ElementType.BUTTON, sectionTemplatePath, variants: { ready: { template: approve } } },
        { name: 'single', type: ElementType.BUTTON, sectionTemplatePath, templatePath: approve },
      ],
    }, info.outputDir);
    for (const name of ['approval', 'state', 'single']) {
      await expect(screen.element(name).click({ timeout: 300 })).rejects.toThrow(/not visible/);
      await expect(page.locator('button').first()).toHaveText('Approve');
    }

    // Make the section large enough, move it and leave an identical decoy outside.
    await page.locator('section').evaluate(section => {
      section.append(document.createElement('br'), document.querySelector('button')!.cloneNode(true));
      section.style.position = 'absolute';
      section.style.top = '100px';
    });
    await page.locator('section').screenshot({ path: sectionTemplatePath });
    await page.locator('section').evaluate(section => { section.style.left = '230px'; });
    await page.locator('section').evaluate(section => {
      const copy = section.cloneNode(true) as HTMLElement;
      copy.style.left = '0';
      section.after(copy);
    });
    await expect(screen.element('approval').click()).rejects.toThrow(/orders.approval section/);
    await page.locator('section').last().evaluate(section => section.remove());
    await screen.element('approval').click();
    await expect(page.locator('section button')).toHaveText('Sent');
    await expect(page.locator('body > button').first()).toHaveText('Approve');
    await page.locator('section').evaluate(section => section.remove());
    await expect(screen.element('approval').click({ timeout: 300 })).rejects.toThrow(/not visible/);
    await expect(page.locator('body > button').first()).toHaveText('Approve');
  } finally {
    extractor.cleanup();
  }
});

test('checking a parent appearance keeps part bounds on the current frame', async ({ page }, info) => {
  await page.setContent('<button style="position:absolute;top:40px;left:30px">Order details</button>');
  const blankScreenPath = info.outputPath('blank.png');
  const templatePath = info.outputPath('row.png');
  await page.screenshot({ path: blankScreenPath });
  const button = page.locator('button');
  await button.screenshot({ path: templatePath });
  await ensureCvReady();
  const extractor = new FieldExtractor(new OCRUtil());
  try {
    const screen = ScreenResult.bind(page, extractor, {
      name: 'orders', blankScreenPath,
      elementConfigs: [{ name: 'row', templatePath, sectionTemplatePath: templatePath,
        parts: [{ name: 'inner', x: 3, y: 4, width: 20, height: 10 }] }],
    }, info.outputDir);
    const row = screen.element('row');
    for (const left of [30, 120]) {
      await button.evaluate((node, x) => { node.style.left = x + 'px'; }, left);
      await row.toHaveAppearance('row');
      expect(row.part('inner').location()).toEqual({ x: left + 3, y: 44, width: 20, height: 10 });
    }
    const inner = row.part('inner');
    await button.evaluate(node => node.remove());
    await screen.refresh();
    await expect(inner.toHaveValue('', { timeout: 0 })).rejects.toThrow(/confirmed live section/);
  } finally {
    extractor.cleanup();
  }
});

test('strict actions count placements across appearances independently of state', async ({ page }, info) => {
  await page.setContent(`
    <button>Approve</button> <button>Reject</button>
    <script>window.hits = []; document.onclick = e => window.hits.push(e.target.textContent)</script>
  `);
  const blankScreenPath = info.outputPath('blank.png');
  const approve = info.outputPath('approve.png');
  const copy = info.outputPath('approve-copy.png');
  const reject = info.outputPath('reject.png');
  await page.screenshot({ path: blankScreenPath });
  await page.getByText('Approve').screenshot({ path: approve });
  await page.getByText('Approve').screenshot({ path: copy });
  await page.getByText('Reject').screenshot({ path: reject });
  await ensureCvReady();
  const extractor = new FieldExtractor(new OCRUtil());
  try {
    const screen = ScreenResult.bind(page, extractor, {
      name: 'orders', blankScreenPath,
      elementConfigs: [
        { name: 'same', type: ElementType.BUTTON, templatePath: [approve, copy] },
        { name: 'either', type: ElementType.BUTTON, templatePath: [approve, reject] },
        { name: 'state', type: ElementType.BUTTON, variants: { ready: { template: approve }, busy: { template: copy } } },
        { name: 'single', type: ElementType.BUTTON, templatePath: approve },
      ],
    }, info.outputDir);
    await screen.element('same').click();
    await screen.element('state').click();
    await expect(screen.element('either').click()).rejects.toThrow(/Ambiguous placement/);
    await page.getByText('Reject').evaluate(button => { button.textContent = 'Approve'; });
    await expect(screen.element('single').click()).rejects.toThrow(/Ambiguous placement/);
    expect(await page.evaluate(() => Reflect.get(window, 'hits'))).toEqual(['Approve', 'Approve']);
  } finally {
    extractor.cleanup();
  }
});

test('a higher-scoring lookalike cannot hide a third matching placement', async ({ page }, info) => {
  await page.setContent('<canvas width="360" height="64"></canvas>');
  // The middle control changes the large shapes. The third keeps the shapes
  // but adds high-frequency detail that disappears during crop comparison.
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas')!;
    const context = canvas.getContext('2d')!;
    for (let i = 0; i < 3; i++) {
      for (let x = 0; x < 96; x++) for (let y = 0; y < 64; y++) {
        const stripe = Math.floor(x / 16) % 2;
        const base = stripe ? 180 : 76;
        const change = i === 1 ? (y < 32 ? 24 : -24) : i === 2 ? ((x + y) % 2 ? 36 : -36) : 0;
        const v = base + change;
        context.fillStyle = 'rgb(' + [v, v, v].join(',') + ')';
        context.fillRect(i * 132 + x, y, 1, 1);
      }
    }
    canvas.onclick = () => { document.title = 'clicked'; };
  });
  const blankScreenPath = info.outputPath('three.png');
  const templatePath = info.outputPath('stripe.png');
  await page.screenshot({ path: blankScreenPath });
  await page.screenshot({ path: templatePath, clip: { x: 8, y: 8, width: 96, height: 64 } });
  await ensureCvReady();
  const extractor = new FieldExtractor(new OCRUtil());
  try {
    const screen = ScreenResult.bind(page, extractor, {
      name: 'cards', blankScreenPath, elementConfigs: [{ name: 'save', templatePath, type: ElementType.BUTTON }],
    }, info.outputDir);
    await expect(screen.element('save').click()).rejects.toMatchObject({
      name: 'AmbiguousPlacementError', candidates: [{ rect: { x: 8 } }, { rect: { x: 272 } }],
    });
    expect(await page.title()).toBe('');

    // Keep one winner and fill the rest with the non-competing middle crop.
    // A bounded search must refuse input if more visible peaks remain.
    await page.evaluate(() => {
      const canvas = document.querySelector('canvas')!;
      const ctx = canvas.getContext('2d')!;
      const first = ctx.getImageData(0, 0, 96, 64);
      const other = ctx.getImageData(132, 0, 96, 64);
      canvas.width = 9 * 124;
      canvas.height = 8 * 84;
      for (let i = 0; i < 65; i++) ctx.putImageData(i ? other : first, (i % 9) * 124, Math.floor(i / 9) * 84);
    });
    await expect(screen.element('save').click()).rejects.toThrow(/more than 64 possible locations/);
    expect(await page.title()).toBe('');
  } finally { extractor.cleanup(); }
});
