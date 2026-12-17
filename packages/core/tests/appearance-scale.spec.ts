import { expect, test } from '@playwright/test';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bindOcrScreen, createOcrExtractor, ElementType } from '../src/index.js';
import { cleanupOCR } from '../src/utils/ocr.js';

test('Appearance Lab at 125% with original, resized and recaptured appearances', async ({ page }, info) => {
  const frame = (name: string) => fileURLToPath(new URL('../../../benchmarks/paired/frames/' + name + '.png', import.meta.url));
  await page.setViewportSize({ width: 840, height: 640 });
  async function show(path: string, width: number, offset = 0) {
    const src = readFileSync(path).toString('base64');
    await page.setContent(`<body style="margin:0;background:#2c5aa0">
      <img style="position:absolute;left:${offset}px;top:${offset}px;width:${width}px" src="data:image/png;base64,${src}">`);
  }
  // Author from the unshifted preview. The held-out 125% frame has a separate origin.
  async function capture(name: string, x: number, y: number, width: number, height: number) {
    const path = info.outputPath(name + '.png');
    await page.screenshot({ path, clip: { x, y, width, height } });
    return path;
  }
  async function author(scale: number) {
    const button = (name: string) => capture(name + scale, 360 * scale, 352 * scale, 180 * scale, 48 * scale);
    await show(frame('original'), 572 * scale);
    const ready = await button('ready');
    const title = await capture('title' + scale, 24 * scale, 24 * scale, 208 * scale, 48 * scale);
    await show(frame('classic'), 572 * scale);
    return { ready, title, loading: await button('loading') };
  }
  const original = await author(1);
  const captured = await author(1.25);
  async function resize(key: keyof typeof original, width: number) {
    await show(original[key], width);
    return capture('resized-' + key, 0, 0, width, 60);
  }
  const resized = {
    ready: await resize('ready', 225), loading: await resize('loading', 225),
    title: await resize('title', 260),
  };

  const extractor = await createOcrExtractor();
  try {
    const rows = [];
    for (const [method, extra] of Object.entries({ original: null, resized, captured })) {
      const files = (key: keyof typeof original) => extra ? [original[key], extra[key]] : [original[key]];
      const preview = bindOcrScreen(page, {
        name: 'preview', blankScreenPath: frame('original'),
        elementConfigs: [
          { name: 'title', type: ElementType.LABEL, templatePath: files('title') },
          { name: 'save', type: ElementType.BUTTON, variants: {
            ready: { template: files('ready') }, loading: { template: files('loading') },
          } },
        ],
      }, extractor, info.outputDir, { overlay: false });
      const below = preview.below('title');
      const bytes = extra ? Object.values(extra).reduce((n, path) => n + statSync(path).size, 0) : 0;
      for (const state of ['scaled', 'ready', 'moved']) {
        if (state === 'ready') await show(frame('original'), 715, 32);
        else await show(frame(state + '-frame'), 840);
        const save = preview.element('save');
        const start = performance.now();
        let accepted = true;
        try {
          await save.toHaveVariant('loading', { timeout: 0 });
        } catch (error) {
          if (!(error instanceof Error && error.message.includes('does not have variant'))) throw error;
          accepted = false;
        }
        const { location, variant, confidence } = save.info();
        const ms = Math.round(performance.now() - start);
        const moved = state === 'moved';
        const expected = moved ? { x: 528, y: 456, width: 180, height: 48 }
          : { x: 482, y: 472, width: 225, height: 60 };
        if (extra || moved) {
          expect(accepted).toBe(state !== 'ready');
          expect(variant).toBe(state === 'ready' ? 'ready' : 'loading');
          expect(location).toEqual(expected);
        } else {
          // A future matcher may recover the true location. Never accept a partial hit.
          if (accepted) {
            expect(state).toBe('scaled');
            expect(location).toEqual(expected);
          }
        }

        if (extra && !moved) {
          const title = preview.element('title');
          expect(title.info()).toMatchObject({
            valueState: 'unavailable', location: { x: 62, y: 62, width: 260, height: 60 },
          });
          expect(() => title.value()).toThrow(/shared value region/);
          await expect(title.toHaveText('', { timeout: 0 })).rejects.toThrow(/shared value region/);
        }

        async function lookup(text: string) {
          try {
            return (await below.getByText(text, { timeout: 0 })).bounds();
          } catch (error) {
            if (!(error instanceof Error && error.message.startsWith('Text ' + text + ' not found'))) throw error;
            if (!error.cause) return 'miss';
            if (error.cause instanceof Error && error.cause.message.startsWith('Text scope anchor "title" is not visible')) {
              return 'missing heading';
            }
            throw error;
          }
        }
        const connected = await lookup('Connected');
        const saving = await lookup('Saving');
        if (extra || moved) {
          expect(typeof connected).toBe('object');
          expect(saving).not.toBe('missing heading');
        }
        if (typeof connected === 'object') {
          // Status bounds in the preview are (26, 272, 142, 26).
          const scale = moved ? 1 : 1.25;
          const cx = (connected.x + connected.width / 2 - (moved ? 168 : 32)) / scale;
          const cy = (connected.y + connected.height / 2 - (moved ? 104 : 32)) / scale;
          expect(cx).toBeGreaterThanOrEqual(26);
          expect(cx).toBeLessThan(168);
          expect(cy).toBeGreaterThanOrEqual(272);
          expect(cy).toBeLessThan(298);
        }
        if (typeof saving === 'object') {
          expect(state).not.toBe('ready');
          expect(saving.x).toBeGreaterThanOrEqual(expected.x);
          expect(saving.y).toBeGreaterThanOrEqual(expected.y);
          expect(saving.x + saving.width).toBeLessThanOrEqual(expected.x + expected.width);
          expect(saving.y + saving.height).toBeLessThanOrEqual(expected.y + expected.height);
        }
        rows.push({ method, state, accepted, location, variant, confidence, ms, connected, saving, bytes });
      }
    }
    writeFileSync(info.outputPath('scale.json'), JSON.stringify(rows, null, 2));
  } finally {
    await extractor.dispose();
    await cleanupOCR();
  }
});
