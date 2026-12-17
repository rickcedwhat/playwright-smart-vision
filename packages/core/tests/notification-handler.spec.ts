import { expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { configure, getGlobalConfig } from '../src/configure.js';
import { addScreenHandler, createFixture, ElementType } from '../src/index.js';

const test = createFixture();

// This fixture sets storage manually in the test instead of using storageRoot.
let originalStorage: ReturnType<typeof getGlobalConfig>['storage'];
test.beforeAll(() => { originalStorage = getGlobalConfig().storage; });
test.afterAll(() => { expect(getGlobalConfig().storage).toBe(originalStorage); });

test('an unexpected canvas notification must clear before the covered target is used', async ({ page, vision }, info) => {
  await page.setViewportSize({ width: 640, height: 360 });
  await page.setContent('<body style="margin:0"><canvas width="640" height="360"></canvas>');
  const show = (kind: 'clear' | 'dismiss' | 'auto' | 'two-step' | 'confirm') => page.evaluate(kind => {
    const canvas = document.querySelector('canvas')!;
    const ctx = canvas.getContext('2d')!;
    let blocked = kind !== 'clear';
    let confirming = kind === 'confirm';
    const events: string[] = [];
    const log = (event: string) => { events.push(event); document.title = events.join(','); };
    document.title = '';
    function paint() {
      ctx.fillStyle = '#eaf0f3';
      ctx.fillRect(0, 0, 640, 360);
      ctx.fillStyle = '#fff';
      ctx.fillRect(56, 48, 528, 264);
      ctx.font = 'bold 24px sans-serif';
      ctx.fillStyle = '#24374b';
      ctx.fillText('Project settings', 88, 103);
      ctx.font = '18px sans-serif';
      ctx.fillText('Notifications are enabled', 88, 146);
      // Keep the covered action readable by full-page OCR on Linux as well as macOS.
      // Tesseract can skip the entire filled button even after the notice clears.
      ctx.fillStyle = '#24374b';
      ctx.fillText('Continue', 407, 258);
      if (blocked) {
        ctx.fillStyle = '#273948';
        ctx.fillRect(88, 208, 464, 84);
        ctx.fillStyle = '#fff';
        if (confirming) {
          ctx.fillText('Are you sure?', 112, 256);
          ctx.fillStyle = '#0c7764';
          ctx.fillRect(302, 228, 92, 44);
          ctx.fillStyle = '#fff';
          ctx.fillText('Yes', 333, 256);
          ctx.fillText('Cancel', 439, 256);
          return;
        }
        ctx.fillText('Sync complete', 112, 256);
        if (kind !== 'auto') {
          ctx.fillStyle = '#eaf0f3';
          ctx.fillRect(406, 228, 124, 44);
          ctx.fillStyle = '#24374b';
          ctx.fillText('Dismiss', 434, 256);
        }
      }
    }
    function clear(reason: string) {
      log(reason);
      blocked = false;
      paint();
    }
    canvas.onclick = ({ offsetX: x, offsetY: y }) => {
      if (blocked) {
        const buttonRow = y >= 228 && y < 272;
        const right = buttonRow && x >= 406 && x < 530;
        if (confirming) {
          if (buttonRow && x >= 302 && x < 394) clear('yes');
          else log(right ? 'cancel' : 'blocked');
        } else if (right && kind === 'two-step') {
          log('dismiss');
          confirming = true;
          paint();
        } else if (right && kind === 'dismiss') clear('dismiss');
        else log('blocked');
      } else if (x >= 376 && x < 544 && y >= 228 && y < 276) log('continue');
      else log('miss');
    };
    paint();
    if (kind === 'auto') setTimeout(() => clear('expired'), 1200);
  }, kind);

  const dir = info.outputPath('screens', 'notice');
  mkdirSync(dir + '/templates', { recursive: true });
  await show('clear');
  const blankScreenPath = info.outputPath('clear.png');
  await page.screenshot({ path: blankScreenPath });
  const templatePath = info.outputPath('continue.png');
  await page.screenshot({ path: templatePath, clip: { x: 376, y: 228, width: 168, height: 48 } });
  await show('confirm');
  await page.screenshot({ path: dir + '/templates/question.png', clip: { x: 98, y: 227, width: 164, height: 48 } });
  await page.screenshot({ path: dir + '/templates/yes.png', clip: { x: 302, y: 228, width: 92, height: 44 } });
  await show('dismiss');
  await page.screenshot({ path: dir + '/blank.png' });
  await page.screenshot({ path: dir + '/templates/message.png', clip: { x: 98, y: 227, width: 164, height: 48 } });
  await page.screenshot({ path: dir + '/templates/dismiss.png', clip: { x: 406, y: 228, width: 124, height: 44 } });
  writeFileSync(dir + '/index.json', JSON.stringify({
    ready: 'message', elements: [
      { name: 'message', filename: 'message.png', type: 'label' },
      { name: 'dismiss', filename: 'dismiss.png', type: 'button' },
      { name: 'question', filename: 'question.png', type: 'label' },
      { name: 'yes', filename: 'yes.png', type: 'button' },
    ],
  }));
  await configure({ storage: { root: info.outputPath('screens') } });
  const settings = vision.screen({ name: 'settings', blankScreenPath,
    elementConfigs: [{ name: 'continue', templatePath, type: ElementType.BUTTON }] });
  const next = settings.element('continue');

  // Without a handler a single attempt must fail without dispatching input.
  await expect(next.click({ timeout: 0 })).rejects.toThrow(/not visible/);
  expect(await page.title()).toBe('');

  const dismiss = () => addScreenHandler('notice', async notice => {
    await notice.element('dismiss').click();
  }, { times: 1 });
  const remove = dismiss();
  try {
    await next.click({ timeout: 0 });
    expect(await page.title()).toBe('dismiss,continue');
  } finally { remove(); }

  await test.step('Dismissing only the first prompt must leave Continue blocked', async () => {
    await show('two-step');
    const partial = dismiss();
    try {
      await expect(next.click({ timeout: 0 })).rejects.toThrow(/not visible/);
      expect(await page.title()).toBe('dismiss');
      await page.screenshot({ path: info.outputPath('confirmation.png') });
    } finally { partial(); }
  });

  await test.step('One handler confirms dismissal before the original click resumes', async () => {
    await show('two-step');
    let calls = 0;
    const removeBoth = addScreenHandler('notice', async notice => {
      calls++;
      await notice.element('dismiss').click();
      await notice.element('question').toHaveAppearance('question.png');
      // Cancel now occupies the old Dismiss position. Find Yes on the new frame.
      await notice.element('yes').click();
    });
    try {
      await next.click({ timeout: 0 });
      expect(calls).toBe(1);
      expect(await page.title()).toBe('dismiss,yes,continue');
      await page.screenshot({ path: info.outputPath('resumed.png') });
    } finally { removeBoth(); }
  });

  await show('dismiss');
  const cleanup = dismiss();
  try {
    await next.toBeVisible({ timeout: 0 });
    expect(await page.title()).toBe('dismiss');
  } finally { cleanup(); }

  await test.step('Full-screen OCR sees the cleared frame on lookup and on subsequent polls', async () => {
    await show('dismiss');
    dismiss();
    const text = await settings.getByText(/Continue/i, { timeout: 0 });
    expect(await page.title()).toBe('dismiss');

    // A second notice must not turn a hidden assertion into a false pass.
    await show('dismiss');
    dismiss();
    await expect(text.toBeHidden({ timeout: 0 })).rejects.toThrow(/not hidden/);
    expect(await page.title()).toBe('dismiss');
  });

  await test.step('A failed dismissal assertion cannot be retried as a missing notice', async () => {
    await show('dismiss');
    const noticeText = await settings.getByText(/Sync/i);
    addScreenHandler('notice', async notice => {
      await notice.element('dismiss').click();
      throw new Error('post-dismiss check failed');
    }, { times: 1 });
    await expect(noticeText.toBeHidden({ timeout: 3_000 })).rejects.toThrow(/post-dismiss check failed/);
    expect(await page.title()).toBe('dismiss');
  });

  // Freeze the fixture during setup so even slow workers see the notice.
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
  let handled = 0;
  addScreenHandler('notice.message', async () => {
    handled++;
    await page.clock.resume();
  });
  await show('auto');
  await page.screenshot({ path: info.outputPath('auto.png') });
  await next.click({ timeout: 0 });
  expect(handled).toBe(1);
  expect(await page.title()).toBe('expired,continue');
});
