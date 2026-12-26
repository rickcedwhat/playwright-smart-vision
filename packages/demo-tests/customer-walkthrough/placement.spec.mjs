import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { AmbiguousPlacementError, createFixture } from '@rickcedwhat/playwright-smart-vision';

const test = createFixture();
test.use({
  storageRoot: fileURLToPath(new URL('../../tools/example/', import.meta.url)),
  viewport: { width: 600, height: 752 },
  video: 'off',
});

// Draw the walkthrough twice on one canvas. The app records input independently
// of the template matcher, including clicks outside a button.
async function showCards(page, names, offset = 0) {
  await page.goto(new URL('./form.html', import.meta.url).href);
  await page.evaluate(({ names, offset }) => {
    const card = canvas.cloneNode();
    const height = canvas.height;
    const cssHeight = canvas.clientHeight;
    canvas.height *= 2;
    canvas.style.height = cssHeight * 2 + 'px';
    for (const [i, name] of names.entries()) {
      drawCustomer(card.getContext('2d'), home, 'Save changes', { name, email: 'user@example.com' });
      canvas.getContext('2d').drawImage(card, 0, height * i + offset * 2);
    }
    window.hits = [];
    canvas.onclick = ({ offsetX, offsetY }) => {
      const row = Math.floor((offsetY - offset) / cssHeight);
      const x = offsetX - home.x - btn.x;
      const y = offsetY - offset - row * cssHeight - home.y - btn.y;
      window.hits.push(x >= 0 && y >= 0 && x < btn.w && y < btn.h ? names[row] : 'miss');
    };
  }, { names, offset });
}

for (const scale of [1, 2]) {
  test.describe('placement at ' + scale + 'x', () => {
    test.use({ deviceScaleFactor: scale });
    for (const first of ['Leo', 'Maya']) {
      test('blocks duplicate buttons with ' + first + ' first', async ({ page, vision }, info) => {
        await showCards(page, [first, first === 'Leo' ? 'Maya' : 'Leo']);
        const crm = vision.screen('customer', { scale });
        const failure = await crm.element('save').click().catch(error => error);
        expect(failure).toBeInstanceOf(AmbiguousPlacementError);
        expect(failure.message).toContain('customer.save');
        const rows = failure.candidates.map(c => c.rect.y).sort((a, b) => a - b);
        expect(rows[1] - rows[0]).toBeCloseTo(376 * scale, -1);
        const crops = info.attachments.filter(a => a.name.startsWith('customer.save candidate'));
        expect(crops).toHaveLength(2);
        expect(info.attachments.map(a => a.name)).not.toContain('customer.save placements');
        expect(crops.every(c => c.body?.length > 100)).toBe(true);
        await expect(crm.element('name').fill('Wrong')).rejects.toThrow(AmbiguousPlacementError);
        expect(await page.evaluate(() => window.hits)).toEqual([]);
      });
    }

    test('clicks a moved form once', async ({ page, vision }) => {
      await showCards(page, ['Maya'], 128);
      const crm = vision.screen('customer', { scale });
      await crm.element('save').click({ timeout: 2000 });
      expect(await page.evaluate(() => window.hits)).toEqual(['Maya']);
    });
  });
}

test('missing button waits for the action timeout', async ({ page, vision }) => {
  await showCards(page, []);
  const save = vision.screen('customer').element('save');
  const start = Date.now();
  await expect(save.click({ timeout: 350 })).rejects.toThrow(/not visible within 350ms/);
  expect(Date.now() - start).toBeGreaterThanOrEqual(350);
  expect(await page.evaluate(() => window.hits)).toEqual([]);
});

test('sensitive screens can omit placement images without allowing the click', async ({ page, vision }, info) => {
  await showCards(page, ['Leo', 'Maya']);
  const crm = vision.screen('customer', { placementCrops: false });
  await expect(crm.element('save').click()).rejects.toThrow(AmbiguousPlacementError);
  expect(info.attachments.filter(a => a.contentType === 'image/png')).toEqual([]);
  expect(await page.evaluate(() => window.hits)).toEqual([]);
});

test('strict OCR refuses both blue Save buttons before input', async ({ page, vision }) => {
  await showCards(page, ['Leo Park', 'Maya Chen']);
  const crm = vision.screen('customer');
  await expect(crm.getByText('Save changes', { strict: true, timeout: 5000 }))
    .rejects.toThrow(/Ambiguous text Save changes in screen: 2 matches/);
  expect(await page.evaluate(() => window.hits)).toEqual([]);
});

test('strict OCR clicks a single Save and refuses a newly repeated label', async ({ page, vision }) => {
  await showCards(page, ['Leo Park']);
  const crm = vision.screen('customer');
  const save = await crm.getByText('Save changes', { strict: true });
  await save.click();
  expect(await page.evaluate(() => window.hits)).toEqual(['Leo Park']);

  // A large caption is easy to read even when OCR misses the white button text.
  await page.evaluate(() => {
    const ctx = canvas.getContext('2d');
    ctx.font = 'bold 64px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('Save changes', canvas.width / 2, canvas.height * 0.75);
  });
  await expect(save.click()).rejects.toThrow(/Ambiguous text Save changes in screen: 2 matches/);
  expect(await page.evaluate(() => window.hits)).toEqual(['Leo Park']);
});

test('strict OCR leaves a missing label alone', async ({ page, vision }) => {
  await showCards(page, ['Leo Park']);
  await expect(vision.screen('customer').getByText('Delete customer', { strict: true, timeout: 0 }))
    .rejects.toThrow(/not found/);
  expect(await page.evaluate(() => window.hits)).toEqual([]);
});
