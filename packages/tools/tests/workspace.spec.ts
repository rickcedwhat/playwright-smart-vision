import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const screenImage = path.resolve(here, '../../demo-tests/screens/customer-information/blank.png');

test('first run explains capture and has no broken screenshot', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/template-manager');
  await expect(page.getByRole('heading', { name: 'Capture a screen to get started.' })).toBeVisible();
  await expect(page.locator('#blank')).toBeHidden();
  await page.getByRole('button', { name: 'Capture / import', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('pnpm capture');
  await expect(page.getByRole('dialog')).toContainText('bottom-right');
  expect(errors).toEqual([]);
});

test('selects elements, saves options and renames without losing OCR tuning', async ({ page, request }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="firstName"]').click();
  await expect(page.locator('#elementNameInput')).toHaveValue('firstName');
  await expect(page.locator('#popType')).toHaveValue('field');
  await expect(page.locator('#textSettings')).toHaveAttribute('open', '');
  await page.locator('#popRead').selectOption('clipboard');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('#status')).toContainText('Saved options for firstName');
  const before = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  const source = before.elements.find(e => e.name === 'firstName');
  await page.locator('#elementNameInput').fill('givenName');
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(page.locator('#elementList [data-element="givenName"]')).toBeVisible();
  await expect(page.locator('#elementNameInput')).toHaveValue('givenName');
  const after = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  const renamed = after.elements.find(e => e.name === 'givenName');
  expect(renamed.read).toBe('clipboard'); expect(renamed.swaps).toEqual(source.swaps);
  expect(after.firstPass.elements.some(e => e.name === 'givenName')).toBe(true);
  expect(after.elements.some(e => e.name === 'firstName')).toBe(false);
  expect(errors).toEqual([]);
});

test('imports a PNG, detects boxes, and refuses to overwrite a screen', async ({ page, request }) => {
  await page.goto('/template-manager');
  await page.getByRole('button', { name: 'Capture / import', exact: true }).click();
  await page.locator('#importName').fill('imported-form');
  await page.locator('#importImage').setInputFiles(screenImage);
  await page.getByRole('button', { name: 'Import screen', exact: true }).click();
  await expect(page.locator('#screenTitle')).toHaveText('imported-form');
  await expect(page.locator('#blank')).toBeVisible();
  await page.getByRole('button', { name: 'Detect boxes', exact: true }).click();
  await expect(page.locator('#status')).toContainText('detected');
  await expect(page.locator('#overlays .box').first()).toBeVisible();
  const data = await (await request.get('/template-manager/api/screen?name=imported-form')).json();
  expect(data.boxes.length).toBeGreaterThan(0);
  const png = (await request.get('/template-manager/file/blank?name=imported-form')).body();
  const duplicate = await request.post('/template-manager/api/import-screen?name=imported-form', { data: { image: (await png).toString('base64') } });
  expect(duplicate.status()).toBe(409);
});

test('shows inherited read settings, variants, and recording guidance', async ({ page }) => {
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="save"]').click();
  await expect(page.locator('#stateList')).toContainText('enabled');
  await expect(page.locator('#stateList img').first()).toBeVisible();
  await page.getByRole('button', { name: 'Identify variants…', exact: true }).click();
  await expect(page.locator('#recPick')).toContainText('No recordings yet.');
  await page.getByRole('button', { name: 'Capture instructions', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('can inspect a saved template against an uploaded capture', async ({ page }) => {
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="lastName"]').click();
  await page.locator('#probeFile').setInputFiles(screenImage);
  await expect(page.locator('#probeResult')).toContainText('Best image score:', { timeout: 20000 });
});

test('old bookmarks use the current workspace and authoring controls remain available', async ({ page }) => {
  await page.goto('/template-manager?legacy=1');
  await expect(page.locator('#workspaceToolbar')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Original UI' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Project settings', exact: true }).click();
  await expect(page.locator('#defaultRead')).toBeVisible();
  await expect(page.locator('#charsetAdd')).toBeVisible();
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  for (const id of ['toolDraw', 'toolErase', 'resetOne', 'resetAll']) {
    await expect(page.locator('#' + id)).toBeVisible();
  }
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  await page.locator('#sourceFiles > summary').click();
  await expect(page.locator('#tree')).toBeVisible();
});

test('guards unsaved edits before detection and part selection', async ({ page }) => {
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="phone"]').click();
  await page.locator('#popRead').selectOption('clipboard');
  await expect(page.locator('#editState')).toHaveText('Unsaved');
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Detect boxes', exact: true }).click();
  await expect(page.locator('#pop')).toBeVisible();
  await expect(page.locator('#editState')).toHaveText('Unsaved');
  page.once('dialog', dialog => dialog.dismiss());
  await page.locator('#popParts .inspect-part').first().click();
  await expect(page.locator('#pop')).not.toHaveAttribute('data-part');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#popParts .inspect-part').first().click();
  await expect(page.locator('#pop')).toHaveAttribute('data-part', 'area');
  await expect(page.locator('#elementNameInput')).toBeDisabled();
  await expect(page.locator('#testReference')).toContainText(".part('area')");
});

test('rejects cross-origin mutations and interlaced image imports', async ({ request }) => {
  const blocked = await request.put('/template-manager/api/element-definition?name=customer-information', {headers:{Origin:'https://unrelated.example'},data:{element:'lastName',newName:'changed'}});
  expect(blocked.status()).toBe(403);
  const screenshot = await (await request.get('/template-manager/file/blank?name=customer-information')).body();
  screenshot[28] = 1;
  const response = await request.post('/template-manager/api/import-screen?name=interlaced-test', {data:{image:screenshot.toString('base64')}});
  expect(response.ok()).toBe(false);
  expect(await response.text()).toContain('non-interlaced');
});

test('Up and Down switch active elements, respect filtering, and leave inputs alone', async ({ page }) => {
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="lastName"]').click();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#elementNameInput')).toHaveValue('email');
  await expect(page.locator('#elementList [data-element="email"]')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#elementNameInput')).toHaveValue('lastName');
  await page.locator('#elementNameInput').press('ArrowDown');
  await expect(page.locator('#elementNameInput')).toHaveValue('lastName');
  await page.getByRole('searchbox', { name: 'Filter library' }).fill('phone');
  await page.getByRole('searchbox', { name: 'Filter library' }).press('ArrowDown');
  await expect(page.locator('#elementNameInput')).toHaveValue('lastName');
  await page.locator('#elementList').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#elementNameInput')).toHaveValue('phone');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#elementNameInput')).toHaveValue('phone');
});

test('keyboard switching confirms before discarding unsaved edits', async ({ page }) => {
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="lastName"]').click();
  await page.locator('#popRead').selectOption('clipboard');
  await page.locator('#elementList').focus();
  page.once('dialog', dialog => dialog.dismiss());
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#elementNameInput')).toHaveValue('lastName');
  await expect(page.locator('#editState')).toHaveText('Unsaved');
  page.once('dialog', dialog => dialog.accept());
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#elementNameInput')).toHaveValue('email');
});


test('inspector adapts to fields, clipboard reads and stateful controls', async ({ page }) => {
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="lastName"]').click();
  await expect(page.locator('#popSaveOpts')).toBeDisabled();
  await expect(page.locator('#popRead')).toBeVisible();
  await page.locator('#popRead').selectOption('clipboard');
  await expect(page.locator('#readHelp')).toContainText('clipboard permissions');
  await expect(page.locator('#ocrCorrections')).toBeHidden();
  await expect(page.locator('#popSaveOpts')).toBeEnabled();
  await page.locator('#popRead').selectOption('ocr');
  await expect(page.locator('#ocrCorrections')).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#elementList [data-element="activeCustomer"]').click();
  await expect(page.locator('#controlHelp')).toContainText('checked and unchecked');
  await expect(page.locator('#textSettings')).not.toHaveAttribute('open', '');
});


test('part inspector inherits its parent read method', async ({ page, request }) => {
  await request.put('/template-manager/api/element-options?name=customer-information', {
    data: { element: 'phone', type: 'field', read: 'clipboard' }
  });
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="phone"]').click();
  await page.locator('#popParts .inspect-part').first().click();
  await expect(page.locator('#popRead')).toHaveValue('');
  await expect(page.locator('#popRead option').first()).toHaveText('default (clipboard)');
  await expect(page.locator('#readHelp')).toContainText('clipboard permissions');
  await expect(page.locator('#charsetLabel')).toBeHidden();
  await expect(page.locator('#ocrCorrections')).toBeHidden();
});
