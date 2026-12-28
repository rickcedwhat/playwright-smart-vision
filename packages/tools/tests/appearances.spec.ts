import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyStagedScreen } from '@rickcedwhat/playwright-smart-vision/author';
import { appearances, editAppearance, generate } from '../generate.mjs';

test('preview, rename, archive and reopen a generated variant', async ({ page, request }) => {
  const endpoint = '/template-manager/api/appearances?name=generated-form';
  const original = await (await request.get(endpoint)).json();
  expect((await request.post('/template-manager/api/reset', { data: { name: 'generated-form' } })).status()).toBe(409);
  expect((await request.put('/template-manager/api/elements?name=generated-form', { data: {} })).status()).toBe(409);
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="generated-form"]').click();
  await page.getByRole('button', { name: 'Manage appearances…' }).click();
  const dialog = page.locator('#appearancesDialog');
  await expect(dialog).toContainText('2 images are identical.');
  await expect(dialog.getByRole('heading', { name: 'save / loading' })).toBeVisible();
  const image = dialog.getByAltText('save/loading.copy.png');
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  page.once('dialog', prompt => prompt.accept('alternate'));
  await dialog.locator('summary').filter({ hasText: 'loading.copy.png' }).click();
  await dialog.locator('.appearance-row').filter({ hasText: 'loading.copy.png' }).getByText('Rename').click();
  await expect(dialog).toContainText('Renamed to save/loading.alternate.png');
  const stale = await request.post(endpoint, { data: { revision: original.revision, action: 'remove', file: 'save/loading.classic.png' } });
  expect(stale.ok()).toBe(false);
  page.once('dialog', confirm => confirm.accept());
  await dialog.locator('summary').filter({ hasText: 'loading.alternate.png' }).click();
  await dialog.locator('.appearance-row').filter({ hasText: 'loading.alternate.png' }).getByText('Remove').click();
  await expect(dialog).toContainText('Archived as');
  await dialog.getByText('Close').click();
  await page.getByRole('button', { name: 'Manage appearances…' }).click();
  await expect(dialog).toContainText('Images and references checked');
  await expect(dialog.getByRole('img')).toHaveCount(3);
  await dialog.locator('summary').filter({ hasText: 'loading.classic.png' }).click();
  await expect(dialog.locator('.appearance-row').filter({ hasText: 'loading.classic.png' }).getByText('Remove')).toBeDisabled();
});

test('review groups matching pixels without marking alternate wording or shared controls', async ({ page, request }) => {
  const endpoint = '/template-manager/api/appearances?name=review-form';
  const original = await (await request.get(endpoint)).json();
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="review-form"]').click();
  await page.getByRole('button', { name: 'Manage appearances…' }).click();
  const dialog = page.locator('#appearancesDialog');
  await expect(dialog.getByRole('status')).toHaveText('2 groups of identical images (4 files).');
  const row = (name: string) => dialog.locator('.appearance-row').filter({ has: page.getByAltText(name, { exact: true }) });
  for (const [file, set] of [['loading.classic', 1], ['loading.copy', 1], ['ready.primary', 2], ['ready.copy', 2]] as const) {
    const match = row('save/' + file + '.png');
    await expect(match.getByText('Identical · ' + set)).toBeVisible();
    await expect(match.getByRole('img')).toHaveCSS('outline-style', 'solid');
  }
  for (const file of ['save/loading.modern.png', 'submit.png']) {
    await expect(row(file)).toBeVisible();
    await expect(row(file).locator('span')).toHaveCount(0);
  }
  const loading = dialog.getByLabel('Identical group 1');
  const ready = dialog.getByLabel('Identical group 2');
  const choice = (file: string) => row(file).getByRole('checkbox');
  await loading.press('Space');
  await expect(choice('save/loading.classic.png')).toBeChecked();
  await expect(choice('save/loading.copy.png')).toBeChecked();
  await expect(choice('save/loading.modern.png')).not.toBeChecked();
  await expect(choice('submit.png')).not.toBeChecked();
  await expect(ready).not.toBeChecked();
  await ready.press('Space');
  await expect(dialog.getByRole('button', { name: 'Add note (4)…' })).toBeEnabled();
  await choice('save/loading.copy.png').press('Space');
  await expect(loading).toHaveJSProperty('indeterminate', true);
  await loading.press('Space');
  await expect(loading).toBeChecked();
  await loading.press('Space');
  await expect(ready).toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Add note (2)…' })).toBeEnabled();
  await ready.press('Space');
  await expect(dialog.getByRole('button', { name: 'Add note…' })).toBeDisabled();
  const modern = row('save/loading.modern.png');
  await expect(modern.getByText('Remove')).toBeHidden();
  await modern.locator('summary').press('Enter');
  await expect(modern.getByText('templates/save/loading.modern.png')).toBeVisible();
  await expect(modern.getByText('Remove')).toBeVisible();
  await dialog.getByText('File checks', { exact: false }).press('Space');
  await expect(dialog.getByText(/sharing is intentional/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await (await request.get(endpoint)).json()).toEqual(original);
});

test('preserves authored settings, rejects collisions and protects generated assets from Apply', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'psv-edit-'));
  try {
    const root = path.join(base, 'templates');
    fs.mkdirSync(root);
    const crop = fs.readFileSync(fileURLToPath(new URL('../../demo-tests/screens/customer-information/templates/save/enabled.png', import.meta.url)));
    for (const file of ['title.png', 'title.dark.png']) fs.writeFileSync(path.join(root, file), crop);
    generate(base);
    const screen = path.join(base, 'screen.mts');
    const refs = path.join(base, 'templates.generated.mts');
    const settings = 'throw new Error("never execute user code")';
    fs.writeFileSync(screen, settings);
    const { revision } = await appearances(base);
    const edit = (suffix: string) => editAppearance(base, { action: 'rename', file: 'title.png', suffix, revision });
    await expect(edit('dark')).rejects.toThrow();
    await expect(edit('../outside')).rejects.toThrow();
    await expect(edit('con')).rejects.toThrow();
    expect(fs.readFileSync(path.join(root, 'title.png'))).toEqual(crop);
    await editAppearance(base, { action: 'rename', file: 'title.png', suffix: 'light', revision: (await appearances(base)).revision });
    expect(fs.readFileSync(refs, 'utf8')).toContain('title.light.png');
    expect(fs.readFileSync(screen, 'utf8')).toBe(settings);
    expect(() => applyStagedScreen('form', base, { elements: [] })).toThrow(/replace generated/);
    fs.writeFileSync(path.join(root, 'title.light.png'), 'broken');
    const changed = await appearances(base);
    await expect(editAppearance(base, { action: 'remove', file: 'title.dark.png', revision: changed.revision })).rejects.toThrow(/readable/);
    fs.appendFileSync(refs, '// preserve this');
    await expect(editAppearance(base, { action: 'remove', file: 'title.light.png', revision: changed.revision })).rejects.toThrow(/changed/);
    expect(fs.readFileSync(path.join(root, 'title.dark.png'))).toEqual(crop);
    fs.unlinkSync(refs);
    expect(() => applyStagedScreen('form', base, { elements: [] })).toThrow(/replace generated/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('interruption after publishing references leaves a usable definition and a recoverable extra name', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'psv-interrupted-'));
  const root = path.join(base, 'templates');
  const source = path.join(root, 'title.png');
  const unlink = fs.unlinkSync;
  try {
    fs.mkdirSync(root);
    fs.copyFileSync(fileURLToPath(new URL('../../demo-tests/screens/customer-information/templates/save/enabled.png', import.meta.url)), source);
    generate(base);
    const { revision } = await appearances(base);
    fs.unlinkSync = file => {
      if (file === source) throw new Error('Simulated interruption');
      unlink(file);
    };
    await expect(editAppearance(base, { action: 'rename', file: 'title.png', suffix: 'modern', revision }))
      .rejects.toThrow(/References updated/);
    const references = fs.readFileSync(path.join(base, 'templates.generated.mts'), 'utf8');
    expect(references).toContain('title.modern.png');
    expect(references).not.toContain('"title.png"');
    expect(fs.readFileSync(path.join(root, 'title.modern.png'))).toEqual(fs.readFileSync(source));
    expect((await appearances(base)).issues).toContainEqual(expect.objectContaining({
      file: 'templates/title.png', message: expect.stringContaining('interrupted edit'),
    }));
    fs.renameSync(source, path.join(base, 'leftover.png'));
    expect((await appearances(base)).editable).toBe(true);
  } finally {
    fs.unlinkSync = unlink;
    fs.rmSync(base, { recursive: true, force: true });
  }
});
