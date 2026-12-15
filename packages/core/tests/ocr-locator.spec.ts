import { expect } from '@playwright/test';
import { createFixture, init, screen, release, type OcrLocator } from '../src/index.js';

const test = createFixture();
const config = { name: 'sample', blankScreenPath: 'unused', elementConfigs: [] };
const word = { text: 'Save', confidence: 96, x: 100, y: 80, width: 40, height: 20 };
const provider: OcrLocator = {
  name: 'local',
  languages: ['eng'],
  granularity: 'word',
  create: () => ({ locate: () => [word] }),
};

test.describe('fixture', () => {
  test.use({
    deviceScaleFactor: 2,
    viewport: { width: 400, height: 200 },
    ocrLocator: {
      ...provider,
      create() {
        let calls = 0;
        return {
          locate({ image, language }) {
            expect(image.readUInt32BE(16)).toBe(800);
            expect(language).toBe('eng');
            calls++;
            if (calls === 3) return [word, { ...word, y: 160 }];
            if (calls === 4) return [];
            return [word];
          },
        };
      },
    },
  });
  test('uses screenshot bounds, rechecks ambiguity and converts to CSS pixels once', async ({
    page,
    vision,
  }) => {
    await page.setContent(
      '<body onclick="document.title=event.clientX+\',\'+event.clientY" style="margin:0;height:100vh">',
    );
    const sample = vision.screen(config);
    const save = await sample.getByText('Save', { strict: true, timeout: 0 });
    expect(save.bounds()).toEqual({ x: 100, y: 80, width: 40, height: 20 });
    await save.click();
    expect(await page.title()).toBe('60,45');
    await expect(save.click()).rejects.toThrow(/2 matches/);
    await save.toBeHidden({ timeout: 0 });
    await sample.toContainText('Save', { timeout: 0 });
  });
});

test('standalone locator errors propagate without falling back to visible page text', async ({ page }) => {
  await page.setContent('<h1>Save</h1>');
  let disposed = 0;
  const locator: OcrLocator = {
    ...provider,
    create: () => ({
      locate() {
        throw new Error('model unavailable');
      },
      dispose() {
        disposed++;
      },
    }),
  };
  try {
    await init({ page, strategies: { ocr: { locator } } });
    const sample = screen(config, { wait: false });
    await expect(sample.getByText('Save')).rejects.toThrow(/local.*model unavailable/);
    await expect(sample.toContainText('Save')).rejects.toThrow(/local.*closed/);
  } finally {
    await release();
  }
  expect(disposed).toBe(1);
});

test('standalone init requires opt-in again on a different page', async ({ page, context }) => {
  const other = await context.newPage();
  try {
    await init({ page, strategies: { ocr: { locator: provider } } });
    const original = screen(config, { wait: false });
    await init({ page: other });
    expect(await screen(config, { wait: false }).getAllByText('Save')).toHaveLength(0);
    expect(await original.getAllByText('Save')).toHaveLength(1);
  } finally {
    await other.close();
    await release();
  }
});
