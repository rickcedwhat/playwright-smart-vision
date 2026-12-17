import { expect, test } from '@playwright/test';
import { bindOcrScreen, createOcrExtractor, ElementType, Strategies } from '../src/index.js';
import { cleanupOCR } from '../src/utils/ocr.js';

// Both cases author the same value region on an empty, focused field.
// Read the input directly because page OCR can omit text inside its outline.
const fieldClip = { x: 174, y: 284, width: 380, height: 72 };
const liveValue = {
  ocrRect: { x: 9, y: 26, width: 362, height: 33 },
  ocrSource: 'live' as const,
};

test('two label crops follow one canvas input through focus, validation and disabled editing', async ({ page }, info) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.addInitScript(() => { Math.random = () => 0.5; });
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  await page.mouse.click(290, 240);
  await page.mouse.click(520, 370);

  // Author once on the fixed reference window. Both crops contain only the label.
  const capture = (name: string) => page.screenshot({ path: info.outputPath(name + '.png') });
  const asset = async (name: string, x: number, y: number, width: number, height: number) => {
    const path = info.outputPath(name + '.png');
    await page.screenshot({ path, clip: { x, y, width, height } });
    return path;
  };
  await capture('idle');
  const idle = await asset('inline-label', 186, 310, 142, 32);
  const profile = await asset('profile', 170, 226, 106, 35);
  const validate = await asset('validate', 174, 416, 112, 36);
  const disable = await asset('disable', 658, 416, 148, 36);
  const reset = await asset('reset', 892, 116, 82, 32);
  await page.mouse.click(720, 433);
  const enable = await asset('enable', 658, 416, 148, 36);
  await page.mouse.click(720, 433);
  await page.mouse.click(260, 325);
  await capture('focused');
  const valueTemplate = info.outputPath('value-field.png');
  await page.screenshot({ path: valueTemplate, clip: fieldClip });
  // Its center sits above the outline. Refilling must work from the label itself.
  const raised = await asset('raised-label', 187, 284, 103, 20);
  await page.keyboard.press('Tab');
  const extractor = await createOcrExtractor();
  try {
    const bind = (templatePath: string | string[]) => bindOcrScreen(page, {
      name: 'profile', blankScreenPath: info.outputPath('idle.png'),
      elementConfigs: [
        { name: 'displayName', type: ElementType.FIELD, templatePath },
        { name: 'heading', type: ElementType.LABEL, templatePath: profile },
        { name: 'validate', type: ElementType.BUTTON, templatePath: validate },
        { name: 'toggleEditing', type: ElementType.BUTTON, templatePath: [disable, enable] },
        { name: 'reset', type: ElementType.BUTTON, templatePath: reset },
      ],
    }, extractor, info.outputDir, { overlay: false });
    const form = bind([idle, raised]);
    const name = form.element('displayName');
    // Keep clicks and fills on the label crops. Only the value check uses the full field.
    const value = bindOcrScreen(page, {
      name: 'profileValue', blankScreenPath: info.outputPath('idle.png'),
      elementConfigs: [{ name: 'displayName', type: ElementType.FIELD,
        templatePath: valueTemplate, ...liveValue, valueMask: true }],
    }, extractor, info.outputDir, { overlay: false }).element('displayName');
    const strategy = Strategies.Fill.clearAndType();
    const contents = form.below('heading').above('validate');
    await name.toHaveAppearance('inline-label.png', { timeout: 0 });
    await name.click({ timeout: 0 });
    await name.toHaveAppearance('raised-label.png', { timeout: 0 });
    await expect(bind(idle).element('displayName').click({ timeout: 0 })).rejects.toThrow(/not visible/);
    await page.keyboard.press('Tab');
    await name.toHaveAppearance('inline-label.png', { timeout: 0 });
    // insertText does not emit the keydown events this canvas listens for.
    await name.fill('Morgan', { timeout: 0 });
    await page.keyboard.press('Tab');
    await name.toHaveAppearance('inline-label.png', { timeout: 0 });
    await name.fill('Al', { strategy, timeout: 0 });
    await form.element('validate').click({ timeout: 0 });
    await capture('invalid');
    await contents.toContainText('Use at least 3 characters', { timeout: 0 });
    await name.toHaveColors(['#b42332'], { minPixels: 5, timeout: 0 });
    await name.fill('Morgan', { strategy, timeout: 0 });
    await page.keyboard.press('Tab');
    await capture('filled');
    await contents.toContainText('Morgan', { timeout: 0 });
    await expect(contents.toContainText('Al', { timeout: 0 })).rejects.toThrow(/does not contain/);
    await form.element('validate').click({ timeout: 0 });
    await contents.toContainText('Name accepted', { timeout: 0 });
    const toggle = form.element('toggleEditing');
    await toggle.click({ timeout: 0 });
    const disabled = await capture('disabled');
    await form.toContainText('Editing is disabled', { timeout: 0 });
    await name.fill('Taylor', { strategy, timeout: 0 });
    // A dispatched fill is not proof of a change. Compare the static canvas
    // while disabled, then read the preserved name once editing is enabled.
    expect((await page.screenshot()).equals(disabled)).toBe(true);
    await toggle.toHaveAppearance('enable.png', { timeout: 0 });
    await toggle.click({ timeout: 0 });
    await contents.toContainText('Morgan', { timeout: 0 });
    await name.fill('Taylor', { strategy, timeout: 0 });
    await page.keyboard.press('Enter');
    await value.toHaveValue('Taylor', { timeout: 0 });
    await expect(value.toHaveValue('Morgan', { timeout: 0 })).rejects.toThrow(/Actual: "Taylor"/);
    await contents.toContainText('Name accepted', { timeout: 0 });
    await form.element('reset').click({ timeout: 0 });
    await name.toHaveAppearance('inline-label.png', { timeout: 0 });
  } finally {
    extractor.cleanup();
    await cleanupOCR();
  }
});

test('full outlined field retains its identity while the value changes', async ({ page }, info) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.addInitScript(() => { Math.random = () => 0.5; });
  await page.goto(new URL('../../demo-app/index.html', import.meta.url).href);
  await page.mouse.click(290, 240);
  await page.mouse.click(520, 370);
  const blankScreenPath = info.outputPath('empty.png');
  await page.screenshot({ path: blankScreenPath });
  const clip = fieldClip;
  const placeholder = info.outputPath('inline.png');
  const floating = info.outputPath('floating.png');
  await page.screenshot({ path: placeholder, clip });
  await page.mouse.click(260, 325);
  await page.screenshot({ path: floating, clip });
  await page.keyboard.press('Tab');
  const field = {
    name: 'displayName', type: ElementType.FIELD, templatePath: [placeholder, floating],
    ...liveValue, valueMask: { placeholder: 'inline.png' },
  };
  const extractor = await createOcrExtractor();
  try {
    const form = bindOcrScreen(page, {
      name: 'floating', blankScreenPath, elementConfigs: [field],
    }, extractor, info.outputDir, { overlay: false, actions: { fill: Strategies.Fill.clearAndType() } });
    const name = form.element('displayName');
    await name.toHaveValue('', { timeout: 0 });
    await name.click({ timeout: 0 });
    await page.keyboard.press('Enter');
    await page.screenshot({ path: info.outputPath('empty-error.png'), clip });
    await name.toHaveColors(['#b42332'], { minPixels: 5, timeout: 0 });
    await name.toHaveValue('', { timeout: 0 });
    await name.fill('Morgan', { timeout: 0 });
    await name.toHaveValue('Morgan', { timeout: 0 });
    await page.keyboard.press('Tab');
    await page.screenshot({ path: info.outputPath('morgan.png'), clip });
    await name.toHaveValue('Morgan', { timeout: 0 });
    expect(name.info().location).toEqual(clip);
    expect(name.info().ocrLocation).toEqual({ x: 183, y: 310, width: 362, height: 33 });
    await name.fill('Taylor', { timeout: 0 });
    await page.keyboard.press('Tab');
    await page.screenshot({ path: info.outputPath('taylor.png'), clip });
    await name.toHaveValue('Taylor', { timeout: 0 });
    await expect(name.toHaveValue('Morgan', { timeout: 0 })).rejects.toThrow(/Actual: "Taylor"/);
    await name.fill('', { timeout: 0 });
    await page.keyboard.press('Tab');
    await name.toHaveValue('', { timeout: 0 });

    // Relabel the fixture on subsequent canvas paints without changing its layout.
    await page.evaluate(() => {
      const ctx = document.querySelector('canvas')!.getContext('2d')!;
      const draw = ctx.fillText.bind(ctx);
      ctx.fillText = (text, x, y, maxWidth) =>
        draw(text === 'Display name' ? 'Department' : text, x, y, maxWidth);
    });
    // The initial click sees the original label. The focus repaint changes it.
    await name.fill('Morgan', { timeout: 0 });
    const decoy = info.outputPath('lookalike.png');
    await page.screenshot({ path: decoy });
    await page.screenshot({ path: info.outputPath('decoy.png'), clip });
    const found = await extractor.locateOnScreenshot(decoy, field);
    await expect(name.toHaveValue('', { timeout: 0 })).rejects.toThrow(/not located|unavailable|not visible/);
    expect(found.confidence).toBeLessThan(0.7);
    await expect(name.fill('Taylor', { timeout: 0 })).rejects.toThrow(/not visible/);
    // The same decoy must be rejected in its empty inline layout.
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Tab');
    await expect(name.toHaveValue('', { timeout: 0 })).rejects.toThrow(/not located|unavailable|not visible|No usable/);
    await expect(extractor.locateOnScreenshot(decoy, { ...field, ocrRect: { ...field.ocrRect, width: 380 } }))
      .rejects.toThrow(/must fit inside/);
    await expect(extractor.locateOnScreenshot(decoy, { ...field, valueMask: { placeholder: 'missing.png' } }))
      .rejects.toThrow(/unique template filename/);
    await expect(extractor.locateOnScreenshot(decoy, { ...field, ocrSource: 'changes' }))
      .rejects.toThrow(/live OCR field/);
  } finally {
    extractor.cleanup();
    await cleanupOCR();
  }
});
