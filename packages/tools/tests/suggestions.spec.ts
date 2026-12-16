import { test, expect, type APIRequestContext } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const api = '/template-manager/api/';
const crm = '../../demo-tests/screens/customer-information/blank.png';
const inventory = '../../../benchmarks/results/inventory-maintenance/theme/stock-24.png';

async function setup(request: APIRequestContext, name: string, file: string) {
  const image = (await fs.readFile(path.resolve(here, file))).toString('base64');
  const { cacheDir } = await (await request.get(api + 'settings')).json();
  const dir = path.join(cacheDir, name);
  const query = '?name=' + name;
  const created = await request.post(api + 'import-screen' + query, { data: { image } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const screen = async () => (await request.get(api + 'screen' + query)).json();
  return { dir, query, screen };
}

test('review CRM suggestions without saving, edit and apply only chosen assignments', async ({ page, request }, info) => {
  const { dir, screen } = await setup(request, 'review-crm', crm);
  await page.goto('/template-manager?screen=review-crm');
  await page.locator('#detect').click();
  await expect(page.locator('#status')).toContainText('detected');
  await page.screenshot({ path: info.outputPath('before.png') });
  const review = page.locator('#reviewSuggestions');
  await review.click();
  const dialog = page.locator('#suggestDialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: 'Include firstName' })).toBeVisible();
  await expect(page.locator('#suggestApply')).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Include birthdate' }).check();
  const group = (await screen()).review.suggestions.find(s => s.element.name === 'birthdate');
  await page.locator('#extraBox').selectOption(String(group.element.boxIds[0]));
  await page.locator('#suggestApply').click();
  await expect(dialog).toContainText('either the group or its individual boxes');
  await page.locator('#suggestCancel').click();
  expect((await screen()).firstPass).toBeNull();
  expect(await fs.readdir(dir)).not.toContain('templates');
  await review.click();
  const first = dialog.locator('.suggest-row').filter({ has: page.getByRole('checkbox', { name: 'Include firstName' }) });
  const pairing = first.getByRole('combobox', { name: 'Label', exact: true });
  const originalLabel = await pairing.inputValue();
  await pairing.selectOption('');
  await expect(first).toContainText('Edited label pairing');
  await pairing.selectOption(originalLabel);
  await first.getByRole('checkbox').check();
  await first.getByLabel('Name', { exact: true }).fill('givenName');
  const last = dialog.getByRole('checkbox', { name: 'Include lastName' });
  await last.check();
  await page.screenshot({ path: info.outputPath('review.png') });
  await page.locator('#suggestApply').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#elementList [data-element="givenName"]')).toBeVisible();
  await page.screenshot({ path: info.outputPath('after.png') });
  const data = await screen();
  expect(data.firstPass.elements.map(el => el.name)).toEqual(['givenName', 'lastName']);
  expect(data.review.suggestions.some(s => s.element.name === 'firstName')).toBe(false);
  expect((await fs.readdir(path.join(dir, 'templates'))).sort()).toEqual(['given-name.png', 'last-name.png']);
});

test('Inventory adds one field, rejects stale review, leaves the existing variant untouched', async ({ page, request }, info) => {
  const { dir, query, screen } = await setup(request, 'review-inventory', inventory);
  expect((await request.post(api + 'detect' + query)).ok()).toBe(true);
  const detected = await screen();
  const close = detected.boxes.find(b => b.y < 100 && b.width > 50);
  const existing = { name: 'close', type: 'button', boxIds: [close.id], read: 'ocr',
    ocrRect: { x: 2, y: 2, width: 36, height: 18 } };
  const apply = (data: object) => request.put(api + 'first-pass' + query, { data });
  expect((await apply({ ready: 'close', elements: [existing] })).ok()).toBe(true);
  const before = { ready: 'close', elements: [{ ...existing, variants: { gold: { filename: 'close.png' } } }] };
  expect((await apply(before)).ok()).toBe(true);
  const original = (await screen()).elements[0];
  const templates = path.join(dir, 'templates');
  const pixels = await fs.readFile(path.join(templates, 'close.png'));
  await page.goto('/template-manager?screen=review-inventory');
  await page.locator('#reviewSuggestions').click();
  const dialog = page.locator('#suggestDialog');
  await expect(dialog.getByRole('checkbox')).toHaveCount(1);
  await dialog.getByRole('checkbox', { name: 'Include findItem' }).check();
  const changed = { ...before, notes: ['Concurrent agent edit'] };
  expect((await apply(changed)).ok()).toBe(true);
  await page.locator('#suggestApply').click();
  await expect(dialog).toContainText('Screen changed');
  expect((await screen()).firstPass).toEqual(changed);
  await page.reload();
  await page.locator('#reviewSuggestions').click();
  await dialog.getByRole('checkbox', { name: 'Include findItem' }).check();
  await page.screenshot({ path: info.outputPath('inventory.png') });
  await page.locator('#suggestApply').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#elementList [data-element=findItem]')).toBeVisible();
  for (let i = 0; i < 2; i++) {
    const current = await screen();
    expect(current.firstPass).toEqual({ ...changed, elements: [...changed.elements, detected.review.suggestions[0].element] });
    expect(current.elements[0]).toEqual(original);
    expect(await fs.readFile(path.join(templates, 'close.png'))).toEqual(pixels);
    expect((await fs.readdir(templates)).sort()).toEqual(['close.png', 'find-item.png']);
    expect(current.review.suggestions).toHaveLength(0);
    if (!i) expect((await request.post(api + 'apply' + query)).ok()).toBe(true);
  }
});

test('append an unclassified banner from an alternate capture to the same login screen', async ({ page, request }, info) => {
  const query = '?name=review-login';
  const alternate = query + '&capture=rejected';
  await page.setViewportSize({ width: 640, height: 430 });
  await page.setContent(await fs.readFile(path.resolve(here, '../../core/tests/fixtures/canvas-login.html'), 'utf8'));
  const blank = await page.screenshot();
  await page.keyboard.type('wrong');
  await page.mouse.click(280, 220);
  const rejected = await page.screenshot();
  const upload = async (endpoint: string, image: Buffer) =>
    expect((await request.post(api + endpoint, { data: { image: image.toString('base64') } })).ok()).toBeTruthy();
  await upload('import-screen' + query, blank);
  const write = async (suffix: string, rect: object) =>
    expect((await request.put(api + 'boxes' + suffix, { data: { boxes: [{ id: 1, ...rect }] } })).ok()).toBeTruthy();
  await write(query, { x: 230, y: 204, width: 130, height: 38 });
  const login = { name: 'loginButton', type: 'button', boxIds: [1] };
  expect((await request.put(api + 'first-pass' + query, { data: { ready: login.name, elements: [login] } })).ok()).toBe(true);
  await upload('import-capture' + alternate, rejected);
  await write(alternate, { x: 88, y: 102, width: 500, height: 40 });
  const stale = await (await request.get(api + 'screen' + alternate)).json();
  await write(query, { x: 231, y: 204, width: 129, height: 38 });
  const conflict = await request.put(api + 'first-pass' + alternate, {
    headers: { 'If-Match': stale.review.version }, data: stale.firstPass,
  });
  expect(conflict.status()).toBe(412);
  await write(query, { x: 230, y: 204, width: 130, height: 38 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/template-manager?screen=review-login');
  await page.locator('#referenceCapture').selectOption('rejected');
  await page.getByRole('button', { name: 'Name boxes', exact: true }).click();
  await page.locator('#extraBox').selectOption('1');
  const dialog = page.locator('#suggestDialog');
  await dialog.getByLabel('Name', { exact: true }).fill('invalidPassword');
  await dialog.getByRole('combobox', { name: 'Type', exact: true }).selectOption('message');
  await page.screenshot({ path: info.outputPath('banner.png') });
  await page.locator('#suggestApply').click();
  await expect(dialog).toBeHidden();
  const current = await (await request.get(api + 'screen' + alternate)).json();
  expect(current.firstPass).toMatchObject({ ready: login.name, elements: [
    login, { name: 'invalidPassword', type: 'message', boxIds: [1], capture: 'rejected' },
  ] });
  expect(current.elements[1].ocrSource).toBe('live');
  expect(await (await request.get('/template-manager/file/blank' + query)).body()).toEqual(blank);
});

test('review after an inspector save preserves the edit and excludes boxes owned by parts', async ({ page, request }) => {
  const { query, screen } = await setup(request, 'review-parts', crm);
  expect((await request.post(api + 'detect' + query)).ok()).toBe(true);
  const { suggestions } = (await screen()).review;
  const named = (key: string) => suggestions.find(row => row.element.name === key).element;
  const surname = named('lastName').boxIds[0];
  const person = { ...named('firstName'), name: 'person', parts: [{ name: 'surname', boxId: surname }] };
  const response = await request.put(api + 'first-pass' + query, { data: { elements: [person] } });
  expect(response.ok(), await response.text()).toBe(true);
  await page.goto('/template-manager?screen=review-parts');
  await page.locator('#elementList [data-element="person"]').first().click();
  await page.locator('#popRead').selectOption('clipboard');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('#status')).toContainText('Saved options for person');
  await page.locator('#reviewSuggestions').click();
  const dialog = page.locator('#suggestDialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: 'Include lastName' })).toHaveCount(0);
  await expect(dialog.locator('#extraBox option[value="' + surname + '"]')).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: 'Include address' }).check();
  await page.locator('#suggestApply').click();
  await expect(dialog).toBeHidden();
  expect((await screen()).firstPass.elements).toMatchObject([{ ...person, read: 'clipboard' }, named('address')]);
});

test('recapturing a variant preserves availability by name only', async ({ request }) => {
  const { dir, query } = await setup(request, 'recapture-states', crm);
  const index = path.join(dir, 'index.json');
  const variants = {
    ready: { filename: 'save/ready.png', enabled: true },
    locked: { filename: 'save/locked.png', enabled: false },
  };
  await fs.writeFile(index, JSON.stringify({ elements: [{ name: 'save', type: 'button', variants }] }));
  const b64 = (await fs.readFile(path.resolve(here, crm))).toString('base64');
  const response = await request.post(api + 'element-variants' + query, { data: {
    element: 'save', variants: ['locked', 'new', 'ready'].map(name => ({ name, b64 })),
  } });
  expect(response.ok(), await response.text()).toBeTruthy();
  expect(JSON.parse(await fs.readFile(index, 'utf8')).elements[0].variants)
    .toEqual({ ...variants, new: { filename: 'save/new.png' } });
});
