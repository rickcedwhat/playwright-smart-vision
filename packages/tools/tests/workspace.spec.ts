import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import { configure } from '@rickcedwhat/playwright-smart-vision/configure';
import { applyScreen } from '@rickcedwhat/playwright-smart-vision/author';
import { archiveScreen, moveScreenElement, previewElementMove, previewScreenDeletion } from '../tm/screen-library.mjs';
import path from 'node:path';
import http from 'node:http';
import { init, release, screen } from '@rickcedwhat/playwright-smart-vision';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const screenImage = path.resolve(here, '../../demo-tests/screens/customer-information/blank.png');

test('OCR preview expands inline character sets before reading a field', async ({ request }) => {
  const image = await fs.readFile(path.resolve(here, '../../core/tests/fixtures/crm-state/state-il.png'));
  const charset = { only: ['A-Z', '0-9'], exclude: ['0-9'] };
  const response = await request.post('/api/ocr', { data: {
    name: 'state', type: 'field', dataUrl: 'data:image/png;base64,' + image.toString('base64'), charset,
  } });
  expect(response.ok()).toBe(true);
  expect(await response.json()).toMatchObject({ charset: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', charsetPreset: charset });
});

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
  await page.locator('#ocrCorrections > summary').click();
  await page.locator('#popSwaps .sk').fill('O');
  await page.locator('#popSwaps .sv').fill('0');
  await page.locator('#popRead').selectOption('clipboard');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('#status')).toContainText('Saved options for firstName');
  const before = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  const source = before.elements.find(e => e.name === 'firstName');
  expect(source.swaps).toEqual({ O: ['0'] });
  await page.locator('#elementNameInput').fill('givenName');
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(page.locator('#elementList [data-element="givenName"]')).toBeVisible();
  await expect(page.locator('#elementNameInput')).toHaveValue('givenName');
  await page.locator('#blank').click({ position: { x: 5, y: 5 } });
  await page.locator('#overlays [data-key="crop:givenName"]').click();
  await expect(page.locator('#elementNameInput')).toHaveValue('givenName');
  const after = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  const renamed = after.elements.find(e => e.name === 'givenName');
  expect(renamed.read).toBe('clipboard'); expect(renamed.swaps).toEqual({ O: ['0'] });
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

test('copied authoring prompts name the installed core skill', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => { document.documentElement.dataset.copiedPrompt = text; } },
    });
  });
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  const guidance = /skills\/psv-authoring\/SKILL.md in the installed @rickcedwhat\/playwright-smart-vision package/;
  await page.getByRole('button', { name: 'Copy agent prompt', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-copied-prompt', guidance);

  await page.locator('#elementList [data-element="lastName"]').click();
  await page.getByRole('button', { name: 'Copy revision', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-copied-prompt', /Revise first-pass naming/);
  await expect(page.locator('html')).toHaveAttribute('data-copied-prompt', guidance);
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


test('rejects empty catalog keys, duplicate PNG headers and truncated chunks', async ({ request }) => {
  const png = await (await request.get('/template-manager/file/blank?name=customer-information')).body();
  for (const name of ['---', '--']) {
    const response = await request.post('/template-manager/api/import-screen?name=' + name, { data: { image: png.toString('base64') } });
    expect(response.ok()).toBe(false);
  }
  const header = Buffer.from(png.subarray(8, 33));
  header.writeUInt32BE(100000, 8); // second header must never reach the decoder
  for (const [name, image] of [
    ['duplicate-header', Buffer.concat([png.subarray(0, 33), header, png.subarray(33)])],
    ['truncated-chunk', png.subarray(0, 40)]
  ] as const) {
    const response = await request.post('/template-manager/api/import-screen?name=' + name, { data: { image: image.toString('base64') } });
    expect(response.ok()).toBe(false);
    expect(await response.text()).toMatch(/IHDR|chunk length/);
  }
  const valid = await request.post('/template-manager/api/import-screen?name=customer-info', { data: { image: png.toString('base64') } });
  expect(valid.status()).toBe(201);
});

test('rename rejects normalized filename collisions without changing either definition', async ({ request }) => {
  const before = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  const response = await request.put('/template-manager/api/element-definition?name=customer-information', { data: { element: 'zip', newName: 'last_name' } });
  expect(response.ok()).toBe(false);
  expect(await response.text()).toContain('generated template filename');
  const after = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  expect(after.elements).toEqual(before.elements);
  expect(after.firstPass).toEqual(before.firstPass);
});

test('background deselection confirms before discarding edits', async ({ page }) => {
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="lastName"]').click();
  await page.locator('#popRead').selectOption('clipboard');
  page.once('dialog', dialog => dialog.dismiss());
  await page.locator('#blank').click({ position: { x: 5, y: 5 } });
  await expect(page.locator('#elementNameInput')).toHaveValue('lastName');
  await expect(page.locator('#editState')).toHaveText('Unsaved');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#blank').click({ position: { x: 5, y: 5 } });
  await expect(page.locator('#pop')).toBeHidden();
});

test('screenshot chooser opens from the keyboard', async ({ page }) => {
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="lastName"]').click();
  await page.locator('#chooseProbe').focus();
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Enter');
  expect((await chooser).isMultiple()).toBe(false);
});

test('rename completion preserves a newer selection and its edits', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  await page.route('**/api/element-definition?*', async route => {
    const response = await route.fetch(); started(); await gate; await route.fulfill({ response });
  });
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="city"]').click();
  await page.locator('#elementNameInput').fill('homeCity');
  await page.locator('#renameElement').click();
  await pending;
  await page.locator('#screenList [data-screen="crm-system"]').click();
  await page.locator('#elementList [data-element]').first().click();
  const selected = await page.locator('#elementNameInput').inputValue();
  await page.locator('#popType').selectOption('other');
  release();
  await expect(page.locator('#status')).toContainText('Renamed customer-information.city');
  await expect(page.locator('#screenTitle')).toHaveText('crm-system');
  await expect(page.locator('#elementNameInput')).toHaveValue(selected);
  await expect(page.locator('#popType')).toHaveValue('other');
  await expect(page.locator('#editState')).toHaveText('Unsaved');
});

test('import completion retains edits when the user declines navigation', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  await page.route('**/api/import-screen?*', async route => {
    const response = await route.fetch(); started(); await gate; await route.fulfill({ response });
  });
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="lastName"]').click();
  await page.locator('#captureScreen').click();
  await page.locator('#importName').fill('delayed-import');
  await page.locator('#importImage').setInputFiles(screenImage);
  await page.locator('#importScreen').click();
  await pending;
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('#popRead').selectOption('clipboard');
  page.once('dialog', dialog => dialog.dismiss());
  release();
  await expect(page.locator('#status')).toContainText('Current edits kept');
  await expect(page.locator('#screenList [data-screen="delayed-import"]')).toBeVisible();
  await expect(page.locator('#elementNameInput')).toHaveValue('lastName');
  await expect(page.locator('#editState')).toHaveText('Unsaved');
});

test('oversized capture selection invalidates a pending probe', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  await page.route('**/api/locate-template', async route => {
    started(); await gate;
    await route.fulfill({ json: { confidence: 0.99, x: 0, y: 0, width: 0, height: 0 } });
  });
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="lastName"]').click();
  await page.locator('#probeFile').setInputFiles(screenImage);
  await pending;
  await page.locator('#probeFile').setInputFiles({ name: 'large.png', mimeType: 'image/png', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
  await expect(page.locator('#probeResult')).toContainText('smaller than 10 MB');
  const response = page.waitForResponse('**/api/locate-template');
  release(); await response;
  // The pending callback clears this in finally, after consuming its response.
  await expect(page.locator('#probeFile')).toHaveValue('');
  await expect(page.locator('#probeResult')).toContainText('smaller than 10 MB');
});

test('deleting the only selected recording cleans up media and toolbar', async ({ page }) => {
  await page.goto('/template-manager');
  // Exercise deletion with a synthetic recording selection; decoding media is unrelated.
  await page.evaluate(async () => {
    selectedFile = 'recordings/cleanup.webm';
    await renderImage();
  });
  await page.route('**/api/fs/delete', route => route.fulfill({ json: { ok: true } }));
  page.once('dialog', dialog => dialog.accept());
  await page.evaluate(() => deleteTreePath('recordings/cleanup.webm'));
  await expect(page.locator('#fileVideo')).toBeHidden();
  await expect(page.locator('#fileVideo')).not.toHaveAttribute('src');
  await expect(page.locator('#recToolbar')).toBeHidden();
  await expect(page.locator('#blank')).not.toHaveAttribute('src');
});


test('import rejects duplicate generated catalog keys', async ({ request }) => {
  const png = await (await request.get('/template-manager/file/blank?name=customer-information')).body();
  const data = { image: png.toString('base64') };
  expect((await request.post('/template-manager/api/import-screen?name=catalog-key', { data })).status()).toBe(201);
  const collision = await request.post('/template-manager/api/import-screen?name=catalogKey', { data });
  expect(collision.status()).toBe(409);
  expect(await collision.text()).toContain('catalog key');
  const listing = await (await request.get('/template-manager/api/ls?path=screens')).json();
  expect(listing.local.dirs).not.toContain('catalogKey');
});

test('rename rejects filenames reserved for unabsorbed sections', async ({ request }) => {
  const before = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  const firstPass = { ...before.firstPass, sections: [...before.firstPass.sections, { name: 'header', boxIds: [1] }] };
  const update = await request.put('/template-manager/api/first-pass?name=customer-information', { data: firstPass });
  expect(update.ok()).toBe(true);
  const staged = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  try {
    const response = await request.put('/template-manager/api/element-definition?name=customer-information', { data: { element: 'zip', newName: 'sectionHeader' } });
    expect(response.ok()).toBe(false);
    expect(await response.text()).toContain('section’s generated template filename');
    const after = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
    expect(after.elements).toEqual(staged.elements);
    expect(after.firstPass).toEqual(firstPass);
  } finally {
    await request.put('/template-manager/api/first-pass?name=customer-information', { data: before.firstPass });
  }
});

test('edits made during rename save against the new identity', async ({ page, request }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  await page.route('**/api/element-definition?*', async route => {
    const response = await route.fetch(); started(); await gate; await route.fulfill({ response });
  });
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="address"]').click();
  await page.locator('#elementNameInput').fill('homeAddress');
  await page.locator('#renameElement').click();
  await pending;
  await page.locator('#popOverflow').selectOption('both');
  release();
  await expect(page.locator('#status')).toContainText('Renamed customer-information.address');
  await expect(page.locator('#pop')).toHaveAttribute('data-element', 'homeAddress');
  await expect(page.locator('#popOverflow')).toHaveValue('both');
  await expect(page.locator('#editState')).toHaveText('Unsaved');
  await page.locator('#popSaveOpts').click();
  await expect(page.locator('#status')).toContainText('Saved options for homeAddress');
  const data = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  expect(data.elements.find(e => e.name === 'homeAddress').overflow).toBe('both');
  expect(data.elements.some(e => e.name === 'address')).toBe(false);
});


test('part changes during rename retain the new parent identity for saving', async ({ page, request }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  await page.route('**/api/element-definition?*', async route => {
    const response = await route.fetch(); started(); await gate; await route.fulfill({ response });
  });
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="phone"]').click();
  await page.locator('#elementNameInput').fill('contactPhone');
  await page.locator('#renameElement').click();
  await pending;
  await page.locator('#popParts .inspect-part').first().click();
  const part = await page.locator('#pop').getAttribute('data-part');
  await page.locator('#popType').selectOption('other');
  release();
  await expect(page.locator('#status')).toContainText('Renamed customer-information.phone');
  await expect(page.locator('#pop')).toHaveAttribute('data-element', 'contactPhone');
  await expect(page.locator('#pop')).toHaveAttribute('data-part', part!);
  await expect(page.locator('#elementNameInput')).toHaveValue('contactPhone');
  await expect(page.locator('#popType')).toHaveValue('other');
  await expect(page.locator('#editState')).toHaveText('Unsaved');
  await page.locator('#popSaveOpts').click();
  await expect(page.locator('#status')).toContainText('Saved options for contactPhone.' + part);
  await expect(page.locator('#pop')).toHaveAttribute('data-part', part!);
  await expect(page.locator('#popType')).toHaveValue('other');
  await expect(page.locator('#elementNameInput')).toBeDisabled();
  await expect(page.locator('#testReference')).toContainText(".part('" + part + "')");
  const data = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  expect(data.elements.find(e => e.name === 'contactPhone').parts.find(p => p.name === part).type).toBe('other');
});


test('concurrent imports reserve normalized catalog keys at write time', async ({ request }) => {
  const png = await (await request.get('/template-manager/file/blank?name=customer-information')).body();
  const data = { image: png.toString('base64') };
  const body = JSON.stringify(data);
  let upload!: ReturnType<typeof http.request>;
  let accepted!: () => void;
  const ready = new Promise<void>(resolve => { accepted = resolve; });
  const result = new Promise<number | undefined>((resolve, reject) => {
    upload = http.request('http://127.0.0.1:2025/template-manager/api/import-screen?name=concurrent-key', {
      method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), Expect: '100-continue' }
    }, response => { response.resume(); response.on('end', () => resolve(response.statusCode)); });
    upload.on('error', reject);
    upload.on('continue', accepted);
    upload.flushHeaders();
  });
  try {
    await ready;
    const winner = await request.post('/template-manager/api/import-screen?name=concurrentKey', { data });
    expect(winner.status()).toBe(201);
    upload.end(body);
    expect(await result).toBe(409);
    const listing = await (await request.get('/template-manager/api/ls?path=screens')).json();
    expect(listing.local.dirs).toContain('concurrentKey');
    expect(listing.local.dirs).not.toContain('concurrent-key');
  } finally {
    upload.destroy();
  }
});


test('invalid authoring upload preserves saved files and runtime', async ({ request }) => {
  const before = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  const invalid = { screen: { name: 'customer-information' }, elements: [{ name: 'broken', x: 10, y: 10, width: 20, height: 20 }] };
  const response = await request.put('/template-manager/api/first-pass?name=customer-information', { data: invalid });
  expect(response.ok()).toBe(false);
  expect(await response.text()).toContain('boxIds');
  const after = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  expect(after.firstPass).toEqual(before.firstPass);
  expect(after.elements).toEqual(before.elements);
  expect(after.authoringValidation.valid).toBe(true);
});

test('canonical read regions and variants survive manager save and repeated Apply', async ({ page, request }) => {
  const before = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  const pass = structuredClone(before.firstPass);
  pass.ready = { any: ['windowTitle'] };
  const phone = pass.elements.find(e => ['phone', 'contactPhone'].includes(e.name));
  const target = phone.name;
  const currentPhone = before.elements.find(e => e.name === target);
  phone.ocrRect = currentPhone.ocrRect;
  pass.elements.find(e => e.name === 'save').variants = before.elements.find(e => e.name === 'save').variants;
  const save = await request.put('/template-manager/api/first-pass?name=customer-information', { data: pass });
  expect(save.ok(), await save.text()).toBe(true);
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="' + target + '"]').click();
  await page.locator('#popParts .inspect-part').first().click();
  await page.locator('#textSettings').evaluate(el => { el.open = true; });
  await page.locator('#popRead').selectOption('ocr');
  await page.locator('#popSaveOpts').click();
  await expect(page.locator('#status')).toContainText('Saved options for ' + target + '.');
  for (let i = 0; i < 2; i++) {
    const result = await request.post('/template-manager/api/apply?name=customer-information');
    expect(result.ok(), await result.text()).toBe(true);
  }
  const after = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  expect(after.authoringValidation.valid).toBe(true);
  expect(after.elements.find(e => e.name === target).ocrRect).toEqual(currentPhone.ocrRect);
  expect(after.elements.find(e => e.name === 'save').variants).toEqual(pass.elements.find(e => e.name === 'save').variants);
  const renamed = await request.put('/template-manager/api/element-definition?name=customer-information', { data: { element: 'windowTitle', newName: 'formTitle' } });
  expect(renamed.ok()).toBe(true);
  const final = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  expect(final.firstPass.ready).toEqual({ any: ['formTitle'] });
  expect(final.authoringValidation.valid).toBe(true);
});


test('invalid authoring remains inspectable with explicit diagnostics', async ({ page, request }) => {
  const validation = await (await request.get('/template-manager/api/validate?name=invalid-authoring')).json();
  expect(validation.valid).toBe(false);
  expect(validation.errors.join(' ')).toContain('boxes.json');
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="invalid-authoring"]').click();
  await expect(page.locator('#screenMeta')).toContainText('Authoring incomplete');
  await expect(page.locator('#elementList [data-element="phone"]')).toBeVisible();
  await page.locator('#elementList [data-element="phone"]').click();
  await expect(page.locator('#elementNameInput')).toHaveValue('phone');
});

test('null authoring upload cannot fall back to a saved definition', async ({ request }) => {
  const before = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  const result = await request.put('/template-manager/api/first-pass?name=customer-information', { data: 'null', headers: { 'content-type': 'application/json' } });
  expect(result.status()).toBe(422);
  expect(await result.text()).toContain('non-null authoring object');
  const after = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  expect(after.firstPass).toEqual(before.firstPass);
  expect(after.elements).toEqual(before.elements);
});

test('revised upload requires explicit layout confirmation', async ({ request }) => {
  const before = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  const pass = structuredClone(before.firstPass);
  const target = pass.elements.find(e => !e.section && before.elements.find(old => old.name === e.name)?.ocrRect);
  target.ocrRect = { x: 2, y: 2, width: 10, height: 10 };
  target.boxIds = [...new Set([...target.boxIds, ...before.boxes.slice(0, 2).map(b => b.id)])];
  const rejected = await request.put('/template-manager/api/first-pass?name=customer-information', { data: pass });
  expect(rejected.status()).toBe(422);
  expect(await rejected.text()).toContain('Layout changed');
  const unchanged = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  expect(unchanged.firstPass).toEqual(before.firstPass);
  const accepted = await request.put('/template-manager/api/first-pass?name=customer-information&confirmLayoutChange=true', { data: pass });
  expect(accepted.ok(), await accepted.text()).toBe(true);
  const after = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  expect(after.firstPass).toEqual(pass);
  expect(after.elements.find(e => e.name === target.name).ocrRect).toEqual(target.ocrRect);
});

test('Reload discovers externally imported screens and refreshes the selected screen', async ({ page, request }) => {
  await page.goto('/template-manager');
  const library = page.locator('#screenList');
  const reload = page.getByRole('button', { name: 'Reload', exact: true });
  await expect(library.locator('[data-screen="customer-information"]')).toBeVisible();

  const screenshot = await (await request.get('/template-manager/file/blank?name=customer-information')).body();
  const importScreen = async (name: string) => {
    const response = await request.post('/template-manager/api/import-screen?name=' + name, {
      data: { image: screenshot.toString('base64') },
    });
    expect(response.status(), await response.text()).toBe(201);
  };

  await importScreen('external-form');
  await expect(library.locator('[data-screen="external-form"]')).toHaveCount(0);
  await reload.click();
  await expect(library.locator('[data-screen="external-form"]')).toBeVisible();
  await expect(page.locator('#welcome')).toBeVisible();

  await library.locator('[data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="lastName"]').click();
  await page.locator('#popRead').selectOption('clipboard');
  await expect(page.locator('#editState')).toHaveText('Unsaved');
  await importScreen('external-error-form');

  page.once('dialog', dialog => dialog.dismiss());
  await reload.click();
  await expect(library.locator('[data-screen="external-error-form"]')).toHaveCount(0);
  await expect(page.locator('#editState')).toHaveText('Unsaved');

  const screenReloaded = page.waitForResponse(response => response.url().includes('/api/screen?name=customer-information'));
  page.once('dialog', dialog => dialog.accept());
  await reload.click();
  expect((await screenReloaded).ok()).toBe(true);
  await expect(library.locator('[data-screen="external-error-form"]')).toBeVisible();
  await expect(page.locator('#screenTitle')).toHaveText('customer-information');
});

test('a slower Library refresh cannot hide a newly discovered screen', async ({ page, request }) => {
  await page.goto('/template-manager');
  const library = page.locator('#screenList');
  await expect(library.locator('[data-screen="customer-information"]')).toBeVisible();
  const listing = '/template-manager/api/ls?path=screens';
  const previous = await (await request.get(listing)).json();

  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**' + listing, async route => {
    await gate;
    await route.fulfill({ json: previous });
  }, { times: 1 });
  const requested = page.waitForRequest(request => request.url().endsWith(listing));
  const earlierRefresh = page.evaluate('refreshLibrary()');
  try {
    await requested;
    const screenshot = await (await request.get('/template-manager/file/blank?name=customer-information')).body();
    const imported = await request.post('/template-manager/api/import-screen?name=refresh-race-form', {
      data: { image: screenshot.toString('base64') },
    });
    expect(imported.status(), await imported.text()).toBe(201);
    await page.evaluate('refreshLibrary()');
  } finally {
    release();
    await earlierRefresh;
  }
  await expect(library.locator('[data-screen="refresh-race-form"]')).toBeVisible();
});

test('a failed Library refresh stays visible after selecting a different screen', async ({ page }) => {
  await page.goto('/template-manager');
  await page.evaluate('workspaceStartup');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await expect(page.locator('#elementList [data-element="save"]')).toBeVisible();

  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const listing = '**/api/ls?path=screens';
  await page.route(listing, async route => {
    await gate;
    await route.fulfill({ status: 500, json: { error: 'listing failed' } });
  }, { times: 1 });
  const requested = page.waitForRequest(request => request.url().endsWith('/api/ls?path=screens'));
  await page.getByRole('button', { name: 'Reload', exact: true }).click();
  try {
    await requested;
    await page.locator('#screenList [data-screen="desktop"]').click();
    await expect(page.locator('#screenTitle')).toHaveText('desktop');
  } finally {
    release();
  }
  await expect(page.locator('#libraryError')).toHaveText('Library refresh failed: listing failed');
});

test('a successful welcome-state Reload clears the Library error', async ({ page }) => {
  await page.goto('/template-manager');
  await page.evaluate('workspaceStartup');
  await page.route('**/api/ls?path=screens', route =>
    route.fulfill({ status: 500, json: { error: 'listing failed' } }), { times: 1 });
  const reload = page.getByRole('button', { name: 'Reload', exact: true });
  await reload.click();
  await expect(page.locator('#libraryError')).toContainText('listing failed');
  await reload.click();
  await expect(page.locator('#libraryError')).toBeHidden();
  await expect(page.locator('#welcome')).toBeVisible();
});

test('a bookmark waits for the latest listing when startup refresh is superseded', async ({ page }) => {
  // Hold only refreshLibrary's listings, leaving startup tree expansion free to finish.
  await page.addInitScript(() => {
    const fetchListing = window.fetch;
    window.fetch = function (input, init) {
      if (typeof input === 'string' && input.endsWith('/api/ls?path=screens') &&
          new Error().stack?.includes('loadLibrary')) {
        return fetchListing(input + '&testLibraryRefresh=1', init);
      }
      return fetchListing(input, init);
    };
  });
  let releaseStartup!: () => void;
  let releaseReload!: () => void;
  const startupGate = new Promise<void>(resolve => { releaseStartup = resolve; });
  const reloadGate = new Promise<void>(resolve => { releaseReload = resolve; });
  let calls = 0;
  await page.route('**/api/ls?path=screens&testLibraryRefresh=1', async route => {
    await (++calls <= 2 ? startupGate : reloadGate);
    await route.continue();
  });
  await page.goto('/template-manager?screen=customer-information&element=save');
  try {
    await expect.poll(() => calls).toBe(2);
    await page.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect.poll(() => calls).toBe(3);
    releaseStartup();
    await page.evaluate('workspaceStartup');
    await expect(page.locator('#workspaceHeading')).toBeHidden();
  } finally {
    releaseStartup();
    releaseReload();
  }
  await expect(page.locator('#elementNameInput')).toHaveValue('save');
});

test('leaves browser refresh shortcuts to the browser', async ({ page }) => {
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  const intercepted = await page.evaluate(() =>
    [{ ctrlKey: true }, { metaKey: true }].flatMap(modifier =>
      [false, true].map(shiftKey => !document.body.dispatchEvent(new KeyboardEvent('keydown', {
        ...modifier, shiftKey, key: shiftKey ? 'R' : 'r', bubbles: true, cancelable: true,
      }))),
    ),
  );
  expect(intercepted).toEqual([false, false, false, false]);
});

test('undo restores an erased hand-drawn box and saves it through Reload', async ({ page, request }) => {
  const name = 'undo-form';
  const screenshot = await (await request.get('/template-manager/file/blank?name=customer-information')).body();
  const imported = await request.post('/template-manager/api/import-screen?name=' + name, {
    data: { image: screenshot.toString('base64') },
  });
  expect(imported.status(), await imported.text()).toBe(201);
  await page.goto('/template-manager?screen=' + name);
  await expect(page.locator('#blank')).toBeVisible();

  const tools = page.locator('#boxesToolbar');
  await page.getByRole('button', { name: 'Boxes', exact: true }).click();
  await tools.getByRole('button', { name: 'Draw', exact: true }).click();
  const blank = (await page.locator('#blank').boundingBox())!;
  const drag = async (from: number, to: number) => {
    await page.mouse.move(blank.x + from, blank.y + from);
    await page.mouse.down();
    await page.mouse.move(blank.x + to, blank.y + to);
    await page.mouse.up();
  };

  await drag(45, 85);
  await expect(page.locator('#overlays [data-key="box:1"]')).toBeVisible();
  await drag(25, 145);
  const manual = page.locator('#overlays [data-key="box:2"]');
  await expect(manual).toBeVisible();
  const boxes = async () => (await (await request.get('/template-manager/api/screen?name=' + name)).json()).boxes;
  const drawn = await boxes();
  expect(drawn).toHaveLength(2);

  await tools.getByRole('button', { name: 'Erase', exact: true }).click();
  // The lasso crosses both boxes.
  await drag(40, 90);
  await expect(manual).toHaveCount(0);
  expect(await boxes()).toEqual([]);

  const writeBoxes = '**/api/boxes?name=' + name;
  await page.route(writeBoxes, route => route.fulfill({ status: 500, json: { error: 'undo save failed' } }), { times: 1 });
  await page.keyboard.press('Control+z');
  await expect(page.locator('#status')).toHaveText('undo save failed');
  await expect(manual).toHaveCount(0);
  expect(await boxes()).toEqual([]);
  await expect(tools.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();

  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(writeBoxes, async route => {
    await gate;
    await route.continue();
  }, { times: 1 });
  const reload = page.getByRole('button', { name: 'Reload', exact: true });
  await page.keyboard.press('Control+z');
  try {
    await expect(reload).toBeDisabled();
    await expect(manual).toHaveCount(0);
  } finally {
    release();
  }
  await expect(manual).toBeVisible();
  await expect(reload).toBeEnabled();
  expect(await boxes()).toEqual(drawn);
  await page.keyboard.press('Meta+Shift+z');
  await expect(manual).toHaveCount(0);
  expect(await boxes()).toEqual([]);

  await tools.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(manual).toBeVisible();
  await reload.click();
  await expect(manual).toBeVisible();
  expect(await boxes()).toEqual(drawn);
  await expect(tools.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await expect(tools.getByRole('button', { name: 'Redo', exact: true })).toBeDisabled();
});

test('drawing is blocked during reload and after a failed reload', async ({ page, request }) => {
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await expect(page.locator('#blank')).toBeVisible();
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  await page.locator('#toolDraw').click();
  await expect(page.locator('#toolbarDraw')).toBeVisible();
  const before = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  let writes = 0;
  page.on('request', r => { if (r.method() === 'PUT' && r.url().includes('/api/boxes')) writes++; });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/screen?name=customer-information', async route => { await gate; await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'reload failed' }) }); });
  await page.evaluate(() => { document.getElementById('reloadScreen')!.click(); });
  const drag = async () => {
    const stage = await page.locator('#stage').boundingBox();
    await page.mouse.move(stage!.x + 30, stage!.y + 30);await page.mouse.down();
    await page.mouse.move(stage!.x + 80, stage!.y + 80);await page.mouse.up();
  };
  await drag();
  release();
  await expect(page.locator('#status')).toContainText('reload failed');
  await drag();
  expect(writes).toBe(0);
  const after = await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  expect(after.boxes).toEqual(before.boxes);
});

test('edits live OCR source and preserves the value read mode through Apply', async ({page,request}) => {
  const before=await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  const target=before.elements.find(e=>['phone','contactPhone'].includes(e.name)).name;
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="'+target+'"]').click();
  await page.locator('#textSettings').evaluate(el => {el.open=true;});
  await page.locator('#popRead').selectOption('ocr');
  await page.locator('#popOcrSource').selectOption('live');
  await expect(page.locator('#readHelp')).toContainText('unchanged defaults');
  await expect(page.locator('#ocrValueCanvas')).toBeVisible();
  await page.locator('#popSaveOpts').click();
  await expect(page.locator('#status')).toContainText('Saved options for '+target);
  for (let i=0;i<2;i++) {
    const applied=await request.post('/template-manager/api/apply?name=customer-information');
    expect(applied.ok(),await applied.text()).toBe(true);
  }
  const data=await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  expect(data.firstPass.elements.find(e=>e.name===target).ocrSource).toBe('live');
  expect(data.elements.find(e=>e.name===target).ocrSource).toBe('live');
});

test('switching to clipboard clears the inactive live OCR source', async ({page,request}) => {
  const before=await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  const target=before.elements.find(e=>['phone','contactPhone'].includes(e.name)).name;
  await request.put('/template-manager/api/element-options?name=customer-information',{data:{element:target,read:'ocr',ocrSource:'live'}});
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="'+target+'"]').click();
  await page.locator('#textSettings').evaluate(el=>{el.open=true;});
  await page.locator('#popRead').selectOption('clipboard');
  await expect(page.locator('#ocrSourceLabel')).toBeHidden();
  await page.locator('#popSaveOpts').click();
  await expect(page.locator('#status')).toContainText('Saved options for '+target);
  const after=await (await request.get('/template-manager/api/screen?name=customer-information')).json();
  expect(after.elements.find(e=>e.name===target).read).toBe('clipboard');
  expect(after.elements.find(e=>e.name===target).ocrSource).toBeUndefined();
  expect(after.firstPass.elements.find(e=>e.name===target).ocrSource).toBeUndefined();
});

test('live OCR without a value region shows guidance instead of the template preview',async({page})=>{
  await page.route('**/api/screen?name=customer-information',async route=>{
    const response=await route.fetch();const data=await response.json();
    const target=data.elements.find(e=>e.name==='lastName');target.read='ocr';target.ocrSource='live';delete target.ocrRect;delete target.parts;
    await route.fulfill({response,json:data});
  });
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('#elementList [data-element="lastName"]').click();
  await expect(page.locator('#readHelp')).toContainText('needs an explicit value region');
  await expect(page.locator('#ocrSourcePreview')).toBeHidden();
});

test('opens a linked screen and element in the inspector', async ({ page }) => {
  await page.goto('/template-manager?screen=customer-information&element=save');
  await expect(page.locator('#screenTitle')).toHaveText('customer-information');
  await expect(page.locator('#elementList [data-element="save"]')).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('#elementNameInput')).toHaveValue('save');
  await expect(page.locator('#stateList')).toContainText('enabled');

  await page.goto('/template-manager?screen=customer-information&element=missing');
  await expect(page.locator('#screenTitle')).toHaveText('customer-information');
  await expect(page.locator('#elementList [aria-current="true"]')).toHaveCount(0);
});

test('keeps the deep-linked inspector open when settings load late', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/settings', async route => {
    await gate;
    await route.continue();
  });
  await page.goto('/template-manager?screen=customer-information&element=save');
  try {
    // The screen list can load while the initial settings request is blocked.
    await expect(page.locator('#screenList [data-screen="customer-information"]')).toBeVisible();
    await expect(page.locator('#workspaceHeading')).toBeHidden();
  } finally {
    release();
  }
  await expect(page.locator('#elementNameInput')).toBeVisible();
  await expect(page.locator('#elementNameInput')).toHaveValue('save');
  await expect(page.locator('#viewButtons [data-view="catalog"]')).toHaveAttribute('aria-pressed', 'true');
});

test('reviews a banner on its source capture without adding a second screen', async ({ page, request }) => {
  const name = 'alternate-login';
  const normal = (await request.get('/template-manager/file/blank?name=customer-information'));
  expect(normal.ok()).toBe(true);
  const imported = await request.post('/template-manager/api/import-screen?name=' + name, {
    data: { image: (await normal.body()).toString('base64') },
  });
  expect(imported.ok()).toBe(true);
  const { width, height } = await imported.json();
  await page.goto('/template-manager');
  await page.locator(`#screenList [data-screen="${name}"]`).click();
  await page.getByRole('button', { name: 'Add capture…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.getByRole('button', { name: 'Add capture…' }).click();
  await page.getByLabel('Capture name').fill('invalid-password');
  await page.getByRole('dialog').getByLabel('PNG screenshot').setInputFiles(screenImage);
  await page.getByRole('button', { name: 'Add capture', exact: true }).click();
  await expect(page.getByLabel('Reference capture')).toHaveValue('invalid-password');

  const normalQuery = '?name=' + name;
  const alternateQuery = normalQuery + '&capture=invalid-password';
  for (const [query, y] of [[normalQuery, 0.15], [alternateQuery, 0.3]] as const) {
    const result = await request.put('/template-manager/api/boxes' + query, {
      data: { boxes: [{ id: 1, x: Math.round(width * 0.2), y: Math.round(height * y), width: 160, height: 24 }] },
    });
    expect(result.ok()).toBe(true);
  }
  const authored = await request.put('/template-manager/api/first-pass' + normalQuery, { data: {
    ready: 'loginButton',
    elements: [
      { name: 'loginButton', type: 'button', boxIds: [1] },
      { name: 'invalidPasswordBanner', type: 'message', capture: 'invalid-password', boxIds: [1], ocrSource: 'live' },
    ],
  } });
  expect(authored.ok(), await authored.text()).toBe(true);
  for (let i = 0; i < 2; i++) expect((await request.post('/template-manager/api/apply' + normalQuery)).ok()).toBe(true);
  await page.getByLabel('Reference capture').selectOption('');
  const banner = page.locator('#elementList [data-element="invalidPasswordBanner"]');
  await expect(banner).toContainText('Absent in this capture');
  await page.locator('#viewButtons [data-view="catalog"]').click();
  await expect(page.locator('[data-key="crop:loginButton"]')).toBeVisible();
  await expect(page.locator('[data-key="crop:invalidPasswordBanner"]')).toHaveCount(0);
  await banner.click();
  await expect(page.getByLabel('Reference capture')).toHaveValue('invalid-password');
  await expect(page.locator('[data-key="crop:invalidPasswordBanner"]')).toBeVisible();
  await expect(page.locator('#elementNameInput')).toHaveValue('invalidPasswordBanner');
  await expect(page.locator('#popOcrSource')).toHaveValue('live');
  await expect(page.locator('#popCanvas')).toBeVisible();

  const { cacheDir } = await (await request.get('/template-manager/api/settings')).json();
  const indexPath = path.join(cacheDir, name, 'index.json');
  for (const [ratio, olderIndex] of [[0.4, false], [0.5, true]] as const) {
    const newY = Math.round(height * ratio);
    if (olderIndex) {
      const index = JSON.parse(await fs.readFile(indexPath, 'utf8'));
      delete index.appliedAt;
      await fs.writeFile(indexPath, JSON.stringify(index));
    }
    expect((await request.put('/template-manager/api/boxes' + alternateQuery, {
      data: { boxes: [{ id: 1, x: Math.round(width * 0.2), y: newY, width: 160, height: 24 }] },
    })).ok()).toBe(true);
    expect((await request.put('/template-manager/api/element-options' + normalQuery, {
      data: { element: 'loginButton', overflow: 'right' },
    })).ok()).toBe(true);
    const refreshed = await request.get('/template-manager/api/screen' + alternateQuery);
    expect(refreshed.ok()).toBe(true);
    const after = await refreshed.json();
    expect(after.applied).toBe(true);
    expect(after.elements.find(e => e.name === 'invalidPasswordBanner').y).toBe(newY);
    const unchanged = await (await request.get('/template-manager/api/screen' + alternateQuery)).json();
    expect(unchanged.applied).toBe(false);
  }

  await page.getByLabel('Reference capture').selectOption('');
  await expect(banner).toContainText('Absent in this capture');
  let resume!: () => void;
  const held = new Promise<void>(resolve => { resume = resolve; });
  await page.route('**/api/screen' + alternateQuery, async route => {
    await held;
    await route.continue();
  }, { times: 1 });
  await banner.click();
  try {
    await page.locator(`#screenList [data-screen="${name}"]`).click();
    await expect(banner).toContainText('Absent in this capture');
    await banner.click();
    await expect(page.locator('#popRead')).toBeVisible();
    await page.locator('#popRead').selectOption('clipboard');
    const staleResponse = page.waitForResponse(response => response.url().endsWith('/api/screen' + alternateQuery));
    resume();
    await (await staleResponse).finished();
    await expect(page.locator('#popRead')).toHaveValue('clipboard');
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeEnabled();
  } finally {
    resume();
  }
});

test('moves the rejected-login banner and archives the empty duplicate after confirmation', async ({ page, request, context }) => {
  const normal = 'login-form';
  const rejected = 'login-error';
  const app = await context.newPage();
  await app.setViewportSize({ width: 640, height: 430 });
  const fixture = await fs.readFile(path.resolve(here, '../../core/tests/fixtures/canvas-login.html'), 'utf8');
  await app.setContent(fixture);
  const blank = await app.screenshot();
  await app.keyboard.type('wrong');
  await app.mouse.click(280, 220);
  const error = await app.screenshot();
  const dirResponse = await request.get('/template-manager/api/settings');
  const { cacheDir } = await dirResponse.json();

  const prepare = async (name: string, png: Buffer, target: string, box: { x: number; y: number; width: number; height: number }) => {
    expect((await request.post('/template-manager/api/import-screen?name=' + name, {
      data: { image: png.toString('base64') },
    })).ok()).toBe(true);
    expect((await request.put('/template-manager/api/boxes?name=' + name, {
      data: { boxes: [{ id: 1, ...box }] },
    })).ok()).toBe(true);
    const result = await request.put('/template-manager/api/first-pass?name=' + name, {
      data: { ready: target, elements: [{ name: target, boxIds: [1],
        ...(name === rejected ? { type: 'message', ocrSource: 'live' } : { type: 'button' }),
      }] },
    });
    expect(result.ok(), await result.text()).toBe(true);
  };
  await prepare(normal, blank, 'loginButton', { x: 230, y: 204, width: 130, height: 38 });
  await prepare(rejected, error, 'invalidPasswordBanner', { x: 88, y: 102, width: 500, height: 40 });
  const firstPass = JSON.parse(await fs.readFile(path.join(cacheDir, rejected, 'first-pass.json'), 'utf8'));
  firstPass.elements[0].variants = { error: { filename: 'invalid-password-banner.png' } };
  expect((await request.put('/template-manager/api/first-pass?name=' + rejected, { data: firstPass })).ok()).toBe(true);

  const moveEndpoint = '/template-manager/api/move-element?name=' + rejected;
  const move = { element: 'invalidPasswordBanner', destination: normal };
  const priorPreview = await request.post(moveEndpoint, { data: move });
  expect(priorPreview.ok(), await priorPreview.text()).toBe(true);
  const { token } = await priorPreview.json();
  expect((await request.put('/template-manager/api/element-options?name=' + normal, {
    data: { element: 'loginButton', overflow: 'right' },
  })).ok()).toBe(true);
  const stale = await request.post(moveEndpoint, { data: { ...move, token } });
  expect(stale.ok()).toBe(false);
  expect(await stale.text()).toContain('Preview the move again');

  const destinationPassPath = path.join(cacheDir, normal, 'first-pass.json');
  const originalPass = JSON.parse(await fs.readFile(destinationPassPath, 'utf8'));
  for (const pendingDefinition of [
    { elements: [{ ...originalPass.elements[0], type: 'label' }] },
    { ready: { any: ['loginButton'] } },
    { sections: [{ name: 'details', boxIds: [1] }] },
  ]) {
    await fs.writeFile(destinationPassPath, JSON.stringify({ ...originalPass, ...pendingDefinition }));
    expect((await request.put('/template-manager/api/element-options?name=' + normal, {
      data: { element: 'loginButton', overflow: 'right' },
    })).ok()).toBe(true);
    const pending = await request.post(moveEndpoint, { data: move });
    expect(pending.ok()).toBe(false);
    expect((await pending.json()).error).toContain('Apply pending changes on "login-form"');
    expect((await request.put('/template-manager/api/first-pass?name=' + normal, { data: originalPass })).ok()).toBe(true);
  }

  const punctuationOnly = '___';
  await prepare(punctuationOnly, error, 'sectionDetails', { x: 88, y: 102, width: 500, height: 40 });
  const unusualSource = path.join(cacheDir, punctuationOnly);
  await fs.copyFile(path.join(unusualSource, 'templates', 'section-details.png'), path.join(unusualSource, 'templates', 'detail-error.png'));
  const unusualPass = JSON.parse(await fs.readFile(path.join(unusualSource, 'first-pass.json'), 'utf8'));
  unusualPass.elements[0].variants = { error: { filename: 'detail-error.png' } };
  expect((await request.put('/template-manager/api/first-pass?name=' + punctuationOnly, { data: unusualPass })).ok()).toBe(true);

  const unusualEndpoint = '/template-manager/api/move-element?name=' + punctuationOnly;
  const unusualMove = { destination: normal, element: 'sectionDetails' };
  expect((await request.put('/template-manager/api/first-pass?name=' + normal, {
    data: { ...originalPass, sections: [{ name: 'details', boxIds: [1] }] },
  })).ok()).toBe(true);
  const reserved = await request.post(unusualEndpoint, { data: unusualMove });
  expect(reserved.ok()).toBe(false);
  expect((await reserved.json()).error).toContain('reserves generated template "section-details.png"');
  expect((await request.put('/template-manager/api/first-pass?name=' + normal, { data: originalPass })).ok()).toBe(true);
  expect((await request.post('/template-manager/api/import-capture?name=login-form&capture=moved-capture', {
    data: { image: blank.toString('base64') },
  })).ok()).toBe(true);
  const fallback = await request.post(unusualEndpoint, { data: unusualMove });
  expect(fallback.ok(), await fallback.text()).toBe(true);
  expect((await fallback.json()).capture).toBe('moved-capture-2');

  const customTemplate = path.join(cacheDir, rejected, 'templates', 'manual-reference.png');
  await fs.writeFile(customTemplate, error);
  const destinationConflict = path.join(cacheDir, normal, 'templates', 'invalid-password-banner.png');
  await fs.writeFile(destinationConflict, blank);
  const conflicted = await request.post(moveEndpoint, { data: move });
  expect(conflicted.ok()).toBe(false);
  expect(await conflicted.text()).toContain('already contains template');
  expect(await fs.readFile(destinationConflict)).toEqual(blank);
  await fs.unlink(destinationConflict);

  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="login-error"]').click();
  await page.locator('#elementList [data-element="invalidPasswordBanner"]').click();
  await page.getByRole('button', { name: 'Move to screen…' }).click();
  await page.getByLabel('Destination screen').selectOption(normal);
  await page.getByRole('button', { name: 'Preview move' }).click();
  await expect(page.locator('#moveElementSummary')).toContainText('login-form → login-error');
  await expect(page.getByAltText('Template being moved')).toBeVisible();
  await expect(page.locator('#moveTemplateDetails')).toContainText('Live OCR');
  await expect(page.locator('#moveTemplateDetails')).toContainText('read region');
  await expect(page.locator('#moveReadBounds')).toBeVisible();
  let releaseRefresh!: () => void;
  let refreshRequested!: () => void;
  const refreshGate = new Promise<void>(resolve => { releaseRefresh = resolve; });
  const waitingForRefresh = new Promise<void>(resolve => { refreshRequested = resolve; });
  await page.route('**/api/ls?path=', async route => {
    const response = await route.fetch();
    refreshRequested();
    await refreshGate;
    await route.fulfill({ response });
  }, { times: 1 });
  const moveDialog = page.getByRole('dialog', { name: 'Move invalidPasswordBanner' });
  try {
    await moveDialog.getByRole('button', { name: 'Move element', exact: true }).click();
    await waitingForRefresh;
    await expect(moveDialog).toBeVisible();
    await expect(moveDialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  } finally {
    releaseRefresh();
  }

  const deletion = page.getByRole('dialog', { name: 'Delete login-error?' });
  await expect(deletion.getByRole('heading')).toHaveText('Delete login-error?');
  await expect(deletion.locator('#deleteScreenFiles')).toContainText('blank.png');
  await deletion.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#screenList [data-screen="login-error"]')).toBeVisible();
  await page.locator('#screenList [data-screen="login-error"]').click();
  const archiveResponse = page.waitForResponse(response =>
    response.url().endsWith('/api/delete-screen?name=login-error') && Boolean(response.request().postDataJSON()?.token));
  await page.getByRole('button', { name: 'Delete screen…' }).click();
  await deletion.getByRole('button', { name: 'Delete screen', exact: true }).click();
  const archived = await (await archiveResponse).json();
  expect(await fs.readFile(path.join(cacheDir, archived.archive, 'blank.png'))).toEqual(error);
  expect(await fs.readFile(path.join(cacheDir, archived.archive, 'templates', 'manual-reference.png'))).toEqual(error);
  await expect(page.locator('#screenList [data-screen="login-error"]')).toHaveCount(0);
  await page.locator('#screenList [data-screen="login-form"]').click();
  await expect(page.locator('#elementList [data-element="invalidPasswordBanner"]')).toContainText('Absent in this capture');

  for (let i = 0; i < 2; i++) expect((await request.post('/template-manager/api/apply?name=login-form')).ok()).toBe(true);
  expect(await fs.readFile(path.join(cacheDir, normal, 'blank.png'))).toEqual(blank);
  expect(await fs.readFile(path.join(cacheDir, normal, 'captures', rejected, 'blank.png'))).toEqual(error);
  const catalog = await fs.readFile(path.join(cacheDir, 'generated.ts'), 'utf8');
  expect(catalog).toContain('invalidPasswordBanner');
  expect(catalog).not.toContain('loginError:');
  const finalIndex = JSON.parse(await fs.readFile(path.join(cacheDir, normal, 'index.json'), 'utf8'));
  expect(finalIndex.elements.find(element => element.name === 'invalidPasswordBanner').variants.error.filename)
    .toBe('invalid-password-banner.png');

  try {
    await init({ page: app, storage: { root: cacheDir }, unhoverBeforeCapture: false });
    const login = screen(normal, { wait: false });
    await login.waitFor();
    await login.element('invalidPasswordBanner').toHaveValue('Invalid password');
    await app.evaluate('window.resetLogin()');
    await login.waitFor();
    await app.keyboard.type('secret');
    await login.element('loginButton').click();
    await login.toContainText('Welcome');
  } finally {
    await release();
  }
});

test('moves a selection as one operation and shares its source capture', async ({ page, request, context }) => {
  const normal = 'batch-login-form';
  const duplicate = 'batch-login-error';
  const app = await context.newPage();
  await app.setViewportSize({ width: 640, height: 430 });
  await app.setContent(await fs.readFile(path.resolve(here, '../../core/tests/fixtures/canvas-login.html'), 'utf8'));
  const blank = await app.screenshot();
  await app.keyboard.type('wrong');
  await app.mouse.click(280, 220);
  const error = await app.screenshot();
  const { cacheDir } = await (await request.get('/template-manager/api/settings')).json();
  const message = (name: string, id: number) => ({ name, type: 'message', boxIds: [id], ocrSource: 'live' });
  for (const fixture of [
    {
      name: normal, png: blank, ready: 'loginButton',
      elements: [{ name: 'loginButton', type: 'button', boxIds: [1] }],
      boxes: [{ id: 1, x: 230, y: 204, width: 130, height: 38 }],
    },
    {
      name: duplicate, png: error, ready: 'invalidPasswordBanner',
      elements: [message('invalidPasswordBanner', 1), message('retryHint', 2)],
      boxes: [
        { id: 1, x: 88, y: 102, width: 500, height: 40 },
        { id: 2, x: 88, y: 320, width: 155, height: 40 },
      ],
    },
  ]) {
    const query = '?name=' + fixture.name;
    expect((await request.post('/template-manager/api/import-screen' + query, { data: { image: fixture.png.toString('base64') } })).ok()).toBe(true);
    expect((await request.put('/template-manager/api/boxes' + query, { data: { boxes: fixture.boxes } })).ok()).toBe(true);
    const authored = await request.put('/template-manager/api/first-pass' + query, { data: { ready: fixture.ready, elements: fixture.elements } });
    expect(authored.ok(), await authored.text()).toBe(true);
  }
  const paths = [normal, duplicate].map(name => path.join(cacheDir, name, 'first-pass.json'));
  const previous = await Promise.all(paths.map(file => fs.readFile(file, 'utf8')));
  const conflict = path.join(cacheDir, normal, 'templates', 'retry-hint.png');
  await fs.writeFile(conflict, blank);

  await page.goto('/template-manager');
  await page.getByRole('button', { name: '▸ ' + duplicate }).click();
  await page.getByRole('checkbox', { name: 'Select invalidPasswordBanner for feedback or move' }).check();
  await page.getByRole('checkbox', { name: 'Select retryHint for feedback or move' }).check();
  await page.getByRole('button', { name: 'Move selected (2)…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move 2 elements' });
  await dialog.getByLabel('Destination screen').selectOption(normal);
  await dialog.getByRole('button', { name: 'Preview move' }).click();
  await expect(dialog.getByRole('status')).toContainText('retry-hint.png');
  await expect(dialog.getByRole('status')).toContainText('retryHint');
  await expect(dialog.getByRole('button', { name: 'Move 2 elements' })).toBeDisabled();
  expect(await Promise.all(paths.map(file => fs.readFile(file, 'utf8')))).toEqual(previous);
  expect(await fs.readFile(conflict)).toEqual(blank);
  await fs.unlink(conflict);
  const endpoint = '/template-manager/api/move-element?name=' + duplicate;
  const selection = { destination: normal, elements: ['invalidPasswordBanner', 'retryHint'] };
  const { token } = await (await request.post(endpoint, { data: selection })).json();
  const occupied = path.join(cacheDir, normal, 'captures', duplicate);
  await fs.mkdir(occupied, { recursive: true });
  const stale = await request.post(endpoint, { data: { ...selection, token } });
  expect(stale.ok()).toBe(false);
  expect((await stale.json()).error).toContain('Preview the move again');
  await fs.rmdir(occupied);
  await dialog.getByRole('button', { name: 'Preview move' }).click();
  await expect(dialog.getByLabel('Review element')).toHaveValue('invalidPasswordBanner');
  await dialog.getByLabel('Review element').selectOption('retryHint');
  await expect(dialog.locator('#moveTemplateDetails')).toContainText('retry-hint.png');
  await expect(dialog.locator('#moveTemplateDetails')).toContainText('Live OCR');
  await dialog.getByRole('button', { name: 'Move 2 elements' }).click();
  const archive = page.getByRole('dialog', { name: 'Delete ' + duplicate + '?' });
  await archive.getByRole('button', { name: 'Delete screen' }).click();
  await expect(page.getByRole('button', { name: '▸ ' + duplicate })).toHaveCount(0);

  for (let i = 0; i < 2; i++) {
    expect((await request.post('/template-manager/api/apply?name=' + normal)).ok()).toBe(true);
  }
  const normalDir = path.join(cacheDir, normal);
  expect(await fs.readFile(path.join(normalDir, 'blank.png'))).toEqual(blank);
  expect(await fs.readdir(path.join(normalDir, 'captures'))).toEqual([duplicate]);
  expect(await fs.readFile(path.join(normalDir, 'captures', duplicate, 'blank.png'))).toEqual(error);
  const output = JSON.parse(await fs.readFile(path.join(normalDir, 'index.json'), 'utf8'));
  for (const name of ['invalidPasswordBanner', 'retryHint']) {
    const element = output.elements.find(target => target.name === name);
    expect(element).toMatchObject({ capture: duplicate, ocrSource: 'live' });
    expect(element.ocrRect).toBeDefined();
    expect((await fs.stat(path.join(normalDir, 'templates', element.filename))).size).toBeGreaterThan(0);
  }

  try {
    await init({ page: app, storage: { root: cacheDir }, unhoverBeforeCapture: false });
    const login = screen(normal, { wait: false });
    await login.waitFor();
    await login.element('invalidPasswordBanner').toHaveValue('Invalid password');
    await login.element('retryHint').toHaveValue('Try again');
    await app.evaluate('window.resetLogin()');
    await login.waitFor();
    await app.keyboard.type('secret');
    await login.element('loginButton').click();
    await login.toContainText('Welcome');
  } finally {
    await release();
  }
});

test('separate moves reuse only identical shared checkbox images', async ({ page }, info) => {
  const root = info.outputPath('screens');
  const source = path.join(root, 'source');
  const destination = path.join(root, 'destination');
  const reserved = path.join(root, 'reserved');
  const checkboxStates = { checked: 'tick.png', unchecked: 'empty.png' };
  const move = (name: string) => {
    const preview = previewElementMove(source, destination, name);
    moveScreenElement(source, destination, name, preview.token);
  };
  try {
    await configure({ storage: { root } });
    await page.setContent(`
      <style>
        b, i { display: inline-block }
        b { border:2px solid gray; line-height:0 }
        i { width:20px; height:20px; background:white }
      </style>
      <div><b><i></i></b><span>Email</span></div>
      <div><b><i></i></b><span>SMS</span></div>
    `);
    const detect = (selector: string) => page.locator(selector).evaluateAll(nodes =>
      nodes.map((node, i) => ({ ...node.getBoundingClientRect().toJSON(), id: i + 1 })));
    const regions = JSON.stringify({ boxes: await detect('b'), labels: await detect('span') });
    const blank = await page.screenshot();
    for (const dir of [source, destination, reserved]) {
      await fs.mkdir(path.join(dir, 'templates'), { recursive: true });
      await fs.writeFile(path.join(dir, 'blank.png'), blank);
      await fs.writeFile(path.join(dir, 'boxes.json'), regions);
    }
    const box = page.locator('i').first();
    await box.screenshot({ path: path.join(source, 'templates', checkboxStates.unchecked) });
    await box.evaluate(el => el.style.background = 'black');
    const checked = await box.screenshot({ path: path.join(source, 'templates', checkboxStates.checked) });
    applyScreen('source', { ready: 'sms', elements: ['email', 'sms'].map((name, index) => ({
      name, type: 'checkbox', boxIds: [index + 1], labelIds: [index + 1], checkboxStates,
    })) });
    applyScreen('destination', { elements: [{ name: 'title', boxIds: [1] }] });
    applyScreen('reserved', { elements: [{ name: 'tick', boxIds: [1] }] });
    await fs.writeFile(path.join(reserved, 'templates', checkboxStates.checked), checked);
    expect(() => previewElementMove(source, reserved, 'email')).toThrow(/already contains template/);

    move('email');
    const target = path.join(destination, 'templates', checkboxStates.checked);
    expect(await fs.readFile(target)).toEqual(checked);
    await box.evaluate(el => el.style.background = 'purple');
    await box.screenshot({ path: target });
    expect(() => previewElementMove(source, destination, 'sms')).toThrow(/already contains template/);
    await fs.writeFile(target, checked);
    move('sms');
    expect(await fs.readFile(target)).toEqual(checked);
    const index = JSON.parse(await fs.readFile(path.join(destination, 'index.json'), 'utf8'));
    expect(index.elements.slice(1)).toMatchObject([{ name: 'email', checkboxStates }, { name: 'sms', checkboxStates }]);
  } finally {
    await release();
  }
});

test('retains concurrent authoring and reports backup cleanup separately from a committed move', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-staged-move-'));
  const source = path.join(root, 'source');
  const destination = path.join(root, 'destination');
  const destinationPass = path.join(destination, 'first-pass.json');
  const rename = fsSync.renameSync;
  const remove = fsSync.rmSync;
  const firstPass = { elements: [{ name: 'landmark', boxIds: [1] }] };
  try {
    await configure({ storage: { root } });
    for (const folder of [source, destination]) {
      await fs.mkdir(folder);
      await fs.copyFile(screenImage, path.join(folder, 'blank.png'));
      await fs.writeFile(path.join(folder, 'boxes.json'), JSON.stringify({
        boxes: [{ id: 1, x: 100, y: 100, width: 140, height: 28 }],
      }));
    }
    applyScreen('source', { elements: [{ name: 'donor', boxIds: [1] }] });
    applyScreen('destination', firstPass);
    const preview = previewElementMove(source, destination, 'donor');
    const external = JSON.stringify({ ...firstPass, notes: ['saved during commit'] });
    fsSync.renameSync = (from, to) => {
      if (from === destination && String(to).endsWith('/previous-1')) {
        fsSync.writeFileSync(destinationPass, external);
      }
      return rename(from, to);
    };
    expect(() => moveScreenElement(source, destination, 'donor', preview.token)).toThrow('screen files changed');
    fsSync.renameSync = rename;
    expect(await fs.readFile(destinationPass, 'utf8')).toBe(external);
    const srcIndex = JSON.parse(await fs.readFile(path.join(source, 'index.json'), 'utf8'));
    expect(srcIndex.elements.map(el => el.name)).toEqual(['donor']);

    applyScreen('destination', firstPass);
    const retry = previewElementMove(source, destination, 'donor');
    fsSync.rmSync = (file, options) => {
      if (path.dirname(String(file)) === root && path.basename(String(file)).startsWith('.move-')) {
        throw new Error('simulated backup cleanup failure');
      }
      remove(file, options);
    };
    const committed = moveScreenElement(source, destination, 'donor', retry.token);
    expect(committed.backupWarning).toContain('The move succeeded');
    const moved = JSON.parse(await fs.readFile(destinationPass, 'utf8'));
    expect(moved.elements.map(el => el.name)).toEqual(['landmark', 'donor']);

    fsSync.rmSync = remove;
    const deletion = previewScreenDeletion(destination);
    const lateFile = path.join(destination, 'late.txt');
    fsSync.renameSync = (from, to) => {
      if (from === destination && String(to).includes('/.trash/')) fsSync.writeFileSync(lateFile, 'added during archive');
      return rename(from, to);
    };
    expect(() => archiveScreen(destination, deletion.token)).toThrow('screen files changed during archive');
    expect(await fs.readFile(lateFile, 'utf8')).toBe('added during archive');
    expect(await fs.readFile(destinationPass, 'utf8')).toContain('donor');
  } finally {
    fsSync.renameSync = rename;
    fsSync.rmSync = remove;
    await release();
    await fs.rm(root, { recursive: true, force: true });
  }
});
