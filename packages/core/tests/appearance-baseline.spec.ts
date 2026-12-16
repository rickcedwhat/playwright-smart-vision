import { test, expect } from '@playwright/test';
import { statSync, writeFileSync } from 'node:fs';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { ElementType, type ElementConfig, type ElementResult } from '../src/types.js';
import { OCRUtil } from '../src/utils/ocr.js';
import { ensureCvReady } from '../src/utils/vision.js';

// Capture only fixture pixels. The Lab controls would leak the answer into the search.
test('Appearance Lab recognition baseline', async ({ page, browser }, info) => {
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  await page.mouse.click(400, 230);
  const choose = (x: number, y: number) => page.mouse.click(120 + x, 80 + y);
  const capture = (x: number, y: number, width: number, height: number, name: string) =>
    page.screenshot({ clip: { x, y, width, height }, path: info.outputPath(name + '.png') });
  const preview = (name: string, dx = 0, dy = 0) => capture(440 + dx, 168 + dy, 572, 444, name);
  const save = (name: string) => capture(800, 520, 180, 48, name);
  await save('ready');
  await capture(466, 440, 142, 26, 'green');
  const ready = await preview('original');
  await choose(760, 460);
  await save('loading');
  const classic = await preview('classic');
  await choose(650, 30);
  const moved = await preview('moved', 136, 72);
  expect(moved.equals(classic)).toBe(true);
  await page.mouse.click(256 + 650, 152 + 30);
  await choose(200, 210);
  await save('loading-now');
  const modern = await preview('modern');
  await choose(200, 450);
  const missing = await preview('missing');
  expect(missing.equals(ready)).toBe(true);
  await choose(60, 410);
  await choose(60, 325);
  await save('disabled');
  const disabled = await preview('inactive');
  await choose(200, 325);
  await save('locked-button');
  const locked = await preview('locked');
  await choose(60, 285);
  await choose(200, 410);
  const red = await preview('wrong-color');
  await choose(60, 410);
  await choose(200, 125);
  await capture(472, 308, 508, 48, 'darkField');
  const dark = await preview('dark');
  await choose(60, 450);
  const partial = await preview('partial');

  for (const [a, b] of [[classic, modern], [ready, classic], [ready, red], [ready, disabled], [disabled, locked], [dark, partial]] as const) {
    expect(a.equals(b)).toBe(false);
  }

  // Replay the same pixels for all comparisons. Offset and scale the whole preview.
  await page.setViewportSize({ width: 840, height: 640 });
  async function show(image: Buffer, dx = 0, dy = 0, scale = 1) {
    await page.setContent(`<body style="margin:0;background:#2c5aa0">
      <img style="position:absolute;left:${32 + dx}px;top:${32 + dy}px;width:${572 * scale}px"
        src="data:image/png;base64,${image.toString('base64')}">`);
  }
  await show(ready);
  const blankScreenPath = info.outputPath('blank.png');
  await page.screenshot({ path: blankScreenPath });
  const template = (name: string) => ({ template: info.outputPath(name + '.png') });
  const button = (names: string[]): ElementConfig => ({
    name: 'save', type: ElementType.BUTTON,
    variants: Object.fromEntries(names.map(name => [name, template(name)])),
  });
  const full = button(['ready', 'loading', 'disabled']);
  const loading = { template: [template('loading').template, template('loading-now').template] };
  const grouped = { ...full, variants: { ...full.variants, loading } };
  const status = { name: 'status', type: ElementType.ICON, variants: { green: template('green') } };
  // Check visual appearance only, with no OCR value assertion.
  const field = { name: 'project', type: ElementType.LABEL, variants: { dark: template('darkField') } };
  const tie = { ...full, variants: { loading: template('loading'), other: template('loading') } };
  await ensureCvReady();
  const extractor = new FieldExtractor(new OCRUtil());
  type Observation = Pick<ElementResult, 'variant' | 'confidence' | 'location' | 'variantRejection'> & {
    name: string; query: string; expected: boolean; accepted: boolean;
    decision: string; scores: Record<string, number | undefined>;
    expectedLocation: ElementResult['location'];
  };
  const rows: Observation[] = [];
  async function measure(name: string, image: Buffer, config: ElementConfig, query: string,
    expected: boolean, dx = 0, dy = 0, scale = 1) {
    await show(image, dx, dy, scale);
    const screenshot = info.outputPath(name + '-frame.png');
    await page.screenshot({ path: screenshot });
    const screen = ScreenResult.bind(page, extractor, {
      name: 'preview', blankScreenPath, elementConfigs: [config],
    }, info.outputDir);
    const target = screen.element(config.name);
    let accepted = true;
    try {
      await target.toHaveVariant(query, { timeout: 0 });
    } catch (error) {
      if (!(error instanceof Error && error.message.includes('does not have variant'))) throw error;
      accepted = false;
    }
    const { variant, confidence, location, variantRejection, appearance } = target.info();
    if (name === 'grouped-modern' || name === 'grouped-classic') {
      expect(appearance?.matched?.file).toBe(template(name === 'grouped-modern' ? 'loading-now' : 'loading').template);
      expect(appearance?.matched?.confidence).toBe(confidence);
      expect(appearance?.candidates).toHaveLength(4);
    }
    if (name === 'tie' || name === 'grouped-missing') {
      expect(appearance?.matched).toBeUndefined();
      expect(appearance?.candidates).toHaveLength(2);
      await expect(target.toHaveVariant(query, { timeout: 0 })).rejects.toThrow(/No confirmed appearance.*loading.png/);
    }
    if (variantRejection) {
      await expect(target.not.toHaveVariant(query, { timeout: 0 })).rejects.toThrow(/cannot exclude/);
    }
    const scores: Record<string, number | undefined> = {};
    for (const [key, choice] of Object.entries(config.variants!)) {
      const probe = await extractor.locateOnScreenshot(screenshot, { ...config, variants: { [key]: choice } });
      scores[key] = probe.confidence;
    }
    // Ground truth comes from the rendered fixture, independently of the winning crop.
    const [x, y, width, height] = config.name === 'save' ? [360, 352, 180, 48] as const
      : config.name === 'status' ? [26, 272, 142, 26] as const : [32, 140, 508, 48] as const;
    const expectedLocation = {
      x: 32 + dx + x * scale, y: 32 + dy + y * scale, width: width * scale, height: height * scale,
    };
    const decision = expected === accepted ? 'correct' : accepted ? 'false positive' : 'false negative';
    const row = { name, query, expected, accepted, decision, variant, variantRejection, confidence, expectedLocation, location, scores };
    rows.push(row);
    return row;
  }

  try {
    // One business assertion can cover multiple distinct visual states.
    const variants = {
      ready: { ...template('ready'), enabled: true },
      loading: { ...loading, enabled: false },
      locked: { ...template('locked-button'), enabled: false },
      disabled: template('disabled'), // deliberately unclassified
    };
    const control = (config: ElementConfig) => ScreenResult.bind(page, extractor, {
      name: 'preview', blankScreenPath, elementConfigs: [config],
    }, info.outputDir).element('save');
    for (const [image, state] of [[classic, 'loading'], [modern, 'loading'], [locked, 'locked']] as const) {
      await show(image);
      const save = control({ ...full, variants });
      await save.toBeDisabled({ timeout: 0 });
      await save.toHaveVariant(state, { timeout: 0 });
      expect(save.info().enabled).toBe(false);
      expect(save.info().location).toMatchObject({ width: 180, height: 48 });
      await expect(save.not.toBeDisabled({ timeout: 0 })).rejects.toThrow(/enabled=false/);
    }
    await show(ready);
    await control({ ...full, variants }).toBeEnabled({ timeout: 0 });
    await show(disabled);
    const unclassified = control({ ...full, variants });
    await unclassified.toHaveVariant('disabled', { timeout: 0 });
    await expect(unclassified.toBeDisabled({ timeout: 0 })).rejects.toThrow(/no enabled flag/);
    await expect(unclassified.not.toBeEnabled({ timeout: 0 })).rejects.toThrow(/no enabled flag/);
    await show(classic);
    const conflict = control({ ...full, variants: { loading: variants.loading, other: { ...loading, enabled: true } } });
    await expect(conflict.toBeDisabled({ timeout: 0 })).rejects.toThrow(/Ambiguous variants/);
    expect(conflict.info().enabled).toBeUndefined();

    // A list accepts distinct states, but cannot turn a tie into a match.
    const busy = ['loading', 'locked'] as const;
    await expect(conflict.toHaveVariant(['loading', 'other'], { timeout: 0 })).rejects.toThrow(/Ambiguous/);
    await expect(conflict.not.toHaveVariant(busy, { timeout: 0 })).rejects.toThrow(/cannot exclude.*Ambiguous/);
    const saveControl = control({ ...full, variants });
    await saveControl.toHaveVariant(busy, { timeout: 0 });
    expect(saveControl.variant()).toBe('loading');
    await show(locked);
    await saveControl.toHaveVariant(busy, { timeout: 0 });
    expect(saveControl.variant()).toBe('locked');
    await show(ready);
    await saveControl.not.toHaveVariant(busy, { timeout: 0 });
    await expect(saveControl.toHaveVariant(busy, { timeout: 0 })).rejects.toThrow(/loading.*locked.*ready/);

    await show(locked);
    await saveControl.toBeDisabled({ timeout: 100 });
    expect(saveControl.variant()).toBe('locked');
    await show(ready);
    expect(await saveControl.getVariant({ timeout: 0 })).toBe('ready');
    await show(modern);
    expect(await saveControl.getVariant({ timeout: 1000 })).toBe('loading');

    const original = await measure('classic', classic, full, 'loading', true);
    const shifted = await measure('moved', moved, full, 'loading', true, 136, 72);
    await measure('scaled', classic, full, 'loading', true, 0, 0, 1.25);
    await measure('alternate', modern, full, 'loading', true);
    const absent = await measure('missing', missing, full, 'loading', false);
    await measure('only-loading', missing, button(['loading']), 'loading', false);
    const inactive = await measure('disabled', disabled, full, 'ready', false);
    await measure('locked', locked, full, 'disabled', false);
    await measure('tie', classic, tie, 'loading', false);
    await measure('tie-reversed', classic, { ...tie, variants: {
      other: template('loading'), loading: template('loading'),
    } }, 'loading', false);
    const green = await measure('green', ready, status, 'green', true);
    await measure('red', red, status, 'green', false);
    const darkField = await measure('dark', dark, field, 'dark', true);
    await measure('partial', partial, field, 'dark', false);

    // Explicit appearance checks verify the RGB crop on the same frame as the lookup.
    const live = (config: ElementConfig) => ScreenResult.bind(page, extractor, {
      name: 'preview', blankScreenPath, elementConfigs: [config],
    }, info.outputDir).element(config.name);
    const badge = live(status);
    await show(ready, 136, 72);
    await badge.toHaveAppearance('green.png', { timeout: 0 });
    const palette = await badge.getColors({ timeout: 0 });
    expect(palette.reduce((sum, color) => sum + color.pixels, 0)).toBe(142 * 26);
    await badge.toHaveColors(['#008b69', '#ffffff'], { minPixels: 50, timeout: 0 });
    await show(red);
    const redPalette = await badge.getColors({ timeout: 0 });
    await badge.toHaveColors(['#bb3333'], { minPixels: 50, timeout: 0 });
    const beforeColor = info.attachments.length;
    await expect(badge.toHaveColors(['#008b69'], { minPixels: 50, timeout: 0 }))
      .rejects.toThrow(/#008b69 found 0\/50.*#bb3333/);
    expect(info.attachments[beforeColor]?.name).toBe('status actual colors');
    writeFileSync(info.outputPath('palettes.json'), JSON.stringify({ palette, redPalette }));
    await badge.toHaveVariant('green', { timeout: 0 }); // Deliberate grayscale false positive.
    const firstAttachment = info.attachments.length;
    await expect(badge.toHaveAppearance('green.png', { timeout: 0 })).rejects.toThrow(/pixels differ in RGB/);
    expect(info.attachments.slice(firstAttachment).map(a => a.name)).toEqual(['status expected green.png', 'status actual']);
    for (const [index, attachment] of info.attachments.slice(firstAttachment).entries()) {
      writeFileSync(info.outputPath(index ? 'actual-color.png' : 'expected-color.png'), attachment.body!);
    }
    await show(modern);
    const groupedSave = live(grouped);
    await groupedSave.toHaveAppearance('loading-now.png', { timeout: 0 });
    await expect(groupedSave.toHaveAppearance('loading.png', { timeout: 0 })).rejects.toThrow(/pixels differ in RGB/);
    await expect(groupedSave.toHaveAppearance('absent.png', { timeout: 0 })).rejects.toThrow(/No configured template/);
    const plain = live({ name: 'save', type: ElementType.BUTTON, templatePath: loading.template });
    await plain.toHaveAppearance('loading-now.png', { timeout: 0 });
    await show(dark);
    await live(field).toHaveAppearance('darkField.png', { timeout: 0 });
    await show(partial);
    await expect(live(field).toHaveAppearance('darkField.png', { timeout: 0 })).rejects.toThrow(/expected appearance/);
    await show(ready);
    await expect(live({ ...full, variants: { loading } }).toHaveAppearance('loading.png', { timeout: 0 }))
      .rejects.toThrow(/No confirmed appearance/);

    // Rerun the alternate wording with explicitly approved images.
    for (const [name, pixels] of [['classic', classic], ['modern', modern]] as const) {
      const result = await measure('grouped-' + name, pixels, grouped, 'loading', true);
      expect(result).toMatchObject({ accepted: true, variant: 'loading', location: result.expectedLocation });
      expect(result.confidence).toBeGreaterThan(0.99);
    }
    const groupedAbsent = await measure('grouped-missing', missing, { ...full, variants: { loading } }, 'loading', false);
    expect(groupedAbsent.accepted).toBe(false);
    expect(groupedAbsent.variantRejection).toContain('Weak variant match');
    for (const name of ['tie', 'tie-reversed', 'only-loading', 'locked', 'partial']) {
      const row = rows.find(item => item.name === name)!;
      expect(row.accepted, name).toBe(false);
      expect(row.variant, name).toBeUndefined();
      expect(row.variantRejection, name).toContain(name.startsWith('tie') ? 'Ambiguous' : 'Weak');
    }

    // Warm each library size once. Time offline lookups including PNG reads and decoding.
    const cost = [];
    for (const names of [['loading'], ['loading', 'ready'], ['loading', 'ready', 'disabled']]) {
      const lookup = () => extractor.locateOnScreenshot(info.outputPath('classic-frame.png'), button(names));
      await lookup();
      const samples = [];
      const before = process.memoryUsage.rss();
      let peak = before;
      for (let i = 0; i < 11; i++) {
        const start = performance.now();
        await lookup();
        samples.push(performance.now() - start);
        peak = Math.max(peak, process.memoryUsage.rss());
      }
      samples.sort((a, b) => a - b);
      const bytes = names.reduce((n, key) => n + statSync(template(key).template).size, 0);
      cost.push({ names, bytes, medianMs: samples[5], workerRssStart: before, maxSampledWorkerRss: peak });
    }
    const report = { browser: browser.version(), node: process.version, platform: process.platform,
      arch: process.arch, rows, cost };
    const path = info.outputPath('recognition.json');
    writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
    await info.attach('recognition', { path, contentType: 'application/json' });
    console.log('Appearance baseline', path);
    // Guard known controls, without turning today's false positives into requirements.
    expect(original).toMatchObject({ accepted: true, location: { x: 392, y: 384 } });
    expect(shifted).toMatchObject({ accepted: true, location: { x: 528, y: 456 } });
    expect(absent).toMatchObject({ accepted: false, variant: 'ready', location: absent.expectedLocation });
    expect(inactive).toMatchObject({ accepted: false, variant: 'disabled', location: inactive.expectedLocation });
    expect(green).toMatchObject({ accepted: true, location: { x: 58, y: 304 } });
    expect(darkField).toMatchObject({ accepted: true, location: { x: 64, y: 172 } });
  } finally {
    await extractor.dispose();
  }
});
