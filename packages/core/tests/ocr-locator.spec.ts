import { getOcrStrategy, setOcrStrategy } from '../src/utils/ocr.js';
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

test('first init respects a preconfigured locator on a blank page', async ({ page }) => {
  setOcrStrategy({ locator: provider });
  try {
    await init({ page });
    expect(await screen(config, { wait: false }).getAllByText('Save')).toHaveLength(1);
  } finally {
    await release();
  }
});

test('short default-engine wait observes a label that just disappeared', async ({ page, vision }) => {
  await page.setContent('<h1>Save</h1>');
  const save = await vision.screen(config).getByText('Save', { timeout: 0 });
  await page.setContent('<body></body>');
  await save.toBeHidden({ timeout: 40 });
});

test('non-strict clicks keep their selected occurrence when duplicates change', async ({ page }) => {
  const original = { ...word, x: 300 };
  let words = [original];
  const locator = { ...provider, create: () => ({ locate: () => words }) };
  await page.setContent('<body style="margin:0;height:100vh" onclick="document.title+=event.clientX"></body>');
  try {
    await init({ page, strategies: { ocr: { locator } } });
    const sample = screen(config, { wait: false });
    const save = await sample.getByText('Save');
    words = [word, original];
    await save.click();
    expect(await page.title()).toBe('320');
    const second = (await sample.getAllByText('Save'))[1]!;
    words = [original];
    await second.toBeVisible({ timeout: 0 });
    await expect(second.toBeHidden({ timeout: 0 })).rejects.toThrow(/not hidden/);
    await second.toHaveText('Save', { timeout: 0 });
    await second.click();
    expect(await page.title()).toBe('320320');
    words = [word];
    await save.toBeHidden({ timeout: 0 });
    await expect(save.click()).rejects.toThrow(/no longer visible/);
    words = [original, { ...original, x: 302 }];
    await expect(save.click()).rejects.toThrow(/Ambiguous/);
    expect(await page.title()).toBe('320320');
  } finally {
    await release();
  }
});

test('release clears the previous locator before asynchronous disposal finishes', async ({ page }) => {
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const locator = {
    ...provider,
    create: () => ({ locate: () => [word], dispose: () => gate }),
  };
  await init({ page, strategies: { ocr: { locator } } });
  await screen(config, { wait: false }).getAllByText('Save');
  const closing = release();
  try {
    expect(getOcrStrategy()?.locator).toBeUndefined();
  } finally {
    finish();
    await closing;
  }
});

test('menu matching keeps whole rows and rechecks only the same open panel', async ({ page }) => {
  const phone = { ...word, text: 'Phone', x: 46, y: 78, width: 20, height: 8 };
  const suffix = { ...phone, text: 'support', x: 68, width: 12 };
  const status = { ...phone, text: 'Status', x: 155 };
  let words = [phone, status];
  const locator = { ...provider, create: () => ({ locate: () => words }) };
  await page.setContent(`<body style="margin:0;height:100vh" onclick="document.title+='clicked'">
    <div id="panel" hidden style="position:absolute;left:38px;top:72px;width:44px;height:30px;
      border:1px solid black;box-sizing:border-box">
      <div style="margin:5px;width:20px;height:8px;background:black"></div>
    </div></body>`);
  const toggle = (hidden: boolean) => page.evaluate(hide => {
    document.getElementById('panel')!.hidden = hide;
  }, hidden);
  try {
    await init({ page, strategies: { ocr: { locator } } });
    const sample = screen(config, { wait: false });
    const open = async (label: string) => {
      await toggle(true);
      return sample.openMenu({ x: 40, y: 60, width: 40, height: 10 }, label, () => toggle(false));
    };

    // Only the first word has changed pixels. The suffix still belongs to the row.
    words = [phone, suffix, status];
    expect(await open('Phone')).toHaveLength(0);
    expect(await open('Phone support')).toHaveLength(1);
    words = [phone, { ...suffix, width: 25 }];
    expect(await open('Phone')).toHaveLength(0);
    expect(await open('Phone support')).toHaveLength(0);
    await page.locator('#panel').evaluate(el => { el.style.width = '130px'; el.style.background = 'black'; });
    words = [phone, { ...suffix, x: 90, width: 40 }];
    expect(await open('Phone')).toHaveLength(0);
    await page.locator('#panel').evaluate(el => { el.style.width = '44px'; el.style.background = 'black'; });

    words = [phone, status];
    const [option] = await open('Phone');
    words = [phone, { ...phone, y: 91 }];
    await expect(option!.click()).rejects.toThrow(/Ambiguous/);
    words = [{ ...phone, confidence: 20 }];
    await expect(option!.click()).rejects.toThrow(/insufficient OCR confidence/);
    words = [phone, status];
    await toggle(true);
    await expect(option!.click()).rejects.toThrow(/no longer visible/);
    expect(await page.title()).toBe('');
    await toggle(false);
    await option!.click();
    expect(await page.title()).toBe('clicked');
  } finally {
    await release();
  }
});
