import { expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { createFixture, init, release, screen, type OcrReader } from '../src/index.js';
import { validateRead } from '../src/author/index.js';

const test = createFixture();
const closed: number[] = [];
const reader: OcrReader = {
  name: 'consumer',
  languages: ['eng'],
  create() {
    let count = 0;
    return {
      read({ image }) {
        expect(image.readUInt32BE(16)).toBe(130);
        count++;
        return '  Ada\nLovelace\n';
      },
      dispose() {
        closed.push(count);
      },
    };
  },
};

test.use({ ocrReader: reader });
test('fixture, validation and init read the same crop and preserve raw evidence', async ({
  page,
  vision,
}, info) => {
  const storageRoot = info.outputPath('screens');
  const dir = path.join(storageRoot, 'form');
  fs.mkdirSync(path.join(dir, 'templates'), { recursive: true });
  await page.setViewportSize({ width: 400, height: 160 });
  await page.setContent(
    '<style>body{margin:0}h2{margin:0;width:180px;height:40px}</style><h2>Customer</h2><div>Ada Lovelace</div>',
  );
  const screenshot = path.join(dir, 'blank.png');
  await page.screenshot({ path: screenshot });
  await page.locator('h2').screenshot({ path: path.join(dir, 'templates', 'title.png') });
  const target = {
    name: 'customer',
    filename: 'title.png',
    ocrSource: 'live',
    ocrRect: { x: 0, y: 40, width: 130, height: 22 },
  };
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ elements: [target] }));
  const options = { storageRoot, screen: 'form', element: 'customer', screenshot, reader };
  const result = await validateRead({ ...options, expected: 'Ada Lovelace' });
  expect(result).toMatchObject({
    status: 'read',
    comparison: { matches: true },
    reads: [{ reader: 'consumer', rawText: '  Ada\nLovelace\n', normalizedText: 'Ada Lovelace' }],
  });
  expect(closed).toEqual([1]);

  const config = {
    name: 'form',
    blankScreenPath: screenshot,
    elementConfigs: [
      {
        name: 'customer',
        templatePath: path.join(dir, 'templates', 'title.png'),
        ocrSource: 'live' as const,
        ocrRect: target.ocrRect,
      },
    ],
  };
  const form = vision.screen(config);
  await form.element('customer').toHaveValue('Ada Lovelace', { timeout: 0 });
  await expect(form.element('customer').toHaveValue('wrong', { timeout: 0 })).rejects.toThrow(
    /consumer.*Ada\\nLovelace/,
  );
  const invalid = vision.screen({
    ...config,
    elementConfigs: [{ ...config.elementConfigs[0], charset: 'typo' }],
  });
  await expect(invalid.element('customer').toHaveValue('anything', { timeout: 0 }))
    .rejects.toThrow(/unknown charset "typo"/);
  await form.getByText('Customer');
  await init({ page, storage: { root: storageRoot }, strategies: { ocr: { reader } } });
  try {
    // Offline validation must opt in independently of a running test.
    const offline = await validateRead({ storageRoot, screen: 'form', element: 'customer', screenshot });
    expect(offline.status).toBe('read');
    expect(closed).toEqual([1]);
    const live = screen('form', { wait: false });
    await live.element('customer').toHaveValue('Ada Lovelace', { timeout: 0 });
    await init({
      page,
      strategies: { ocr: { reader: { ...reader, create: () => ({ read: () => 'second' }) } } },
    });
    await screen('form', { wait: false }).element('customer').toHaveValue('second', { timeout: 0 });
    await live.element('customer').toHaveValue('Ada Lovelace', { timeout: 0 });
    await page.locator('div').evaluate((el) => {
      el.textContent = '';
    });
    await live.element('customer').toBeEmpty({ timeout: 0 });
  } finally {
    await release();
  }
  expect(closed).toEqual([1, 2]);
});
