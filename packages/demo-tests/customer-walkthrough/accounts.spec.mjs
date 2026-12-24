import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { createFixture } from '@rickcedwhat/playwright-smart-vision';

const test = createFixture();
test.use({
  storageRoot: fileURLToPath(new URL('./screens/', import.meta.url)),
  video: { mode: 'on', size: { width: 640, height: 510 } },
  viewport: { width: 640, height: 510 },
  deviceScaleFactor: 1,
});

async function openAccounts(page, vision, mode = '') {
  const url = new URL('./accounts.html', import.meta.url);
  url.search = mode;
  await page.goto(url.href);
  return vision.screen('accounts');
}

const city = (card) => card.getByText(/^City: \w+$/, { strict: true });

test('two Save buttons require a narrower scope', async ({ page, vision }) => {
  const accounts = await openAccounts(page, vision);
  const both = accounts.below('leo');
  await expect(both.getByText('Save changes', { strict: true })).rejects.toThrow(
    /Ambiguous text Save changes .*2 matches/,
  );
});

async function updateCity(page, accounts) {
  const maya = accounts.below('maya');
  const leo = accounts.below('leo').above('maya');
  const neighbor = await city(leo);
  await neighbor.toHaveText('City: Austin');
  const field = await city(maya);
  await field.toHaveText('City: Boston');
  await field.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('Denver');
  await page.keyboard.press('Tab');
  const draft = await city(maya);
  await draft.toHaveText('City: Denver');
  const save = await maya.getByText('Save changes', { strict: true });
  await save.click();
  const confirmation = await maya.getByText('Saved', { strict: true });
  await confirmation.toBeVisible();
}

async function readCities(accounts) {
  const maya = accounts.below('maya');
  const leo = accounts.below('leo').above('maya');
  return {
    maya: (await city(maya)).text(),
    leo: (await city(leo)).text(),
  };
}

const expected = { maya: 'City: Denver', leo: 'City: Austin' };
const faults = {
  discard: { maya: 'City: Boston', leo: 'City: Austin' },
  wrong: { maya: 'City: Boston', leo: 'City: Denver' },
  both: { maya: 'City: Denver', leo: 'City: Denver' },
};

test('only Maya’s city changes after reload', async ({ page, vision }, info) => {
  const mode = process.env.SAVE_FAULT || '';
  if (mode && !Object.hasOwn(faults, mode)) throw Error('Use discard, wrong or both for SAVE_FAULT');
  const accounts = await openAccounts(page, vision, mode);
  await updateCity(page, accounts);
  await page.screenshot({ path: info.outputPath('confirmed.png') });
  await page.reload();
  expect(await readCities(accounts)).toEqual(expected);
});

for (const [mode, observed] of Object.entries(faults)) {
  test('negative control: ' + mode, async ({ page, vision }) => {
    const accounts = await openAccounts(page, vision, mode);
    await updateCity(page, accounts);
    await page.reload();
    const actual = await readCities(accounts);
    expect(actual).toEqual(observed);
    expect(actual).not.toEqual(expected);
  });
}

test('strict OCR refuses both pale Save buttons without a landmark', async ({ page, vision }) => {
  const accounts = await openAccounts(page, vision);
  await expect(accounts.getByText('Save changes', { strict: true, timeout: 5000 }))
    .rejects.toThrow(/Ambiguous text Save changes in screen: 2 matches/);
});
