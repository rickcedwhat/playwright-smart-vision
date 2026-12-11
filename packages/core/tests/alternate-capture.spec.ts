import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyScreen, identifyScreen, saveScreenCapture, writeBoxes } from '../src/author/index.js';
import { init, release, screen } from '../src/screen.js';

test('one canvas login screen supports success and a rejected-login banner after two Applies', async ({ page }, testInfo) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'psv-alternate-'));
  const name = 'login-form';
  const dir = path.join(root, name);
  const capture = 'invalid-password';
  const button = { id: 1, x: 230, y: 204, width: 130, height: 38 };
  const banner = { id: 1, x: 88, y: 102, width: 500, height: 40 };
  try {
    await init({ storage: { root }, page, unhoverBeforeCapture: false });
    await page.goto('/canvas-login.html');
    await page.setViewportSize({ width: 420, height: 430 });
    const blank = await page.screenshot();
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'blank.png'), blank);
    await writeBoxes(name, [
      button,
      { id: 2, x: 86, y: 48, width: 295, height: 39 },
      { id: 3, x: 86, y: 154, width: 104, height: 32 },
    ]);
    const baseline = { ready: 'loginButton', elements: [
      { name: 'loginButton', type: 'button', boxIds: [1] },
      { name: 'title', type: 'label', boxIds: [2] },
      { name: 'passwordLabel', type: 'label', boxIds: [3] },
    ] };
    applyScreen(name, baseline);
    fs.cpSync(root, testInfo.outputPath('baseline-screens'), { recursive: true });

    const login = screen(name, { wait: false });
    await login.waitFor();
    await page.keyboard.type('wrong');
    await login.element('loginButton').click();
    await page.setViewportSize({ width: 640, height: 430 });
    const rejected = await page.screenshot();
    const rejectedPath = testInfo.outputPath('rejected-login.png');
    fs.writeFileSync(rejectedPath, rejected);
    await testInfo.attach('normal login', { body: blank, contentType: 'image/png' });
    await testInfo.attach('rejected login', { body: rejected, contentType: 'image/png' });

    const identification = await identifyScreen({ storageRoot: root, screenshot: rejectedPath });
    expect(identification.status).toBe('likely match');
    expect(identification.candidates[0]?.name).toBe(name);
    saveScreenCapture(name, capture, rejected);
    await writeBoxes(name, [banner, { ...button, id: 2, y: 264 }], { capture });
    const first = applyScreen(name, {
      ...baseline,
      elements: [
        { ...baseline.elements[0]!, captureBoxIds: { [capture]: [2] } },
        ...baseline.elements.slice(1),
        { name: 'invalidPasswordBanner', type: 'message', capture, boxIds: [1] },
      ],
    });
    const second = applyScreen(name);
    expect(second.elements).toEqual(first.elements);
    expect(second.elements[0]?.captureRects?.[capture]?.y).toBe(264);
    expect(fs.readFileSync(path.join(dir, 'blank.png'))).toEqual(blank);
    expect(fs.existsSync(path.join(dir, 'templates', 'invalid-password-banner.png'))).toBe(true);
    const appliedBanner = second.elements.find(el => el.name === 'invalidPasswordBanner');
    expect(appliedBanner?.ocrRect).toBeDefined();
    expect(appliedBanner?.ocrSource).toBe('live');

    // Reload the configured library so runtime picks up the newly authored template.
    await release();
    await init({ storage: { root }, page, unhoverBeforeCapture: false });
    const revised = screen(name, { wait: false });
    await revised.waitFor();
    await revised.element('invalidPasswordBanner').toHaveValue('Invalid password');

    await page.evaluate('window.resetLogin()');
    await page.setViewportSize({ width: 420, height: 430 });
    await revised.waitFor({ timeout: 3000 });
    await revised.element('invalidPasswordBanner').toBeHidden({ timeout: 3000 });
    await page.keyboard.type('secret');
    await revised.element('loginButton').click();
    await revised.toContainText('Welcome');
  } finally {
    await release();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
