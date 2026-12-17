import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { createScreen } from '../src/screen-api.js';
import { init, release, screen } from '../src/screen.js';
import { UNHOVER_POINT } from '../src/unhover.js';

const storage = { root: fileURLToPath(new URL('./screens', import.meta.url)) };

test.describe('screen()', () => {
  test.afterEach(() => release());

  test('binds and waits for a named screen when init({ page }) was called', async ({ page }) => {
    await init({ storage, page });
    await page.goto('/login.html');

    const login = await screen('html-login');
    expect(login.element('username').info().confidence).toBeGreaterThan(0.7);
  });

  test('catalog screens support scale after waiting or immediately with wait disabled', async ({ page }) => {
    await init({ storage, page });
    await page.goto('/login.html');
    const catalog = createScreen({ login: { name: 'html-login', elements: { username: 'username' } } });
    const ready = await catalog('html-login');
    expect(ready.element('username').info().confidence).toBeGreaterThan(0.7);
    ready.setScale(1.25);
    const immediate = catalog('html-login', { wait: false, scale: 1.25 });
    immediate.setScale(1);
    await immediate.element('username').toBeVisible();
  });

  for (const unhoverBeforeCapture of [true, false]) {
    test(`waitFor respects unhoverBeforeCapture: ${unhoverBeforeCapture}`, async ({ page }) => {
      await init({ storage, page, unhoverBeforeCapture });
      await page.goto('/login.html');

      const moves: Array<{ x: number; y: number }> = [];
      const original = page.mouse.move.bind(page.mouse);
      page.mouse.move = async (x, y, options) => {
        moves.push({ x, y });
        return original(x, y, options);
      };

      const login = screen('html-login', { wait: false });
      await login.waitFor();
      expect(moves.some(({ x, y }) => x === UNHOVER_POINT.x && y === UNHOVER_POINT.y)).toBe(unhoverBeforeCapture);
    });
  }
});
