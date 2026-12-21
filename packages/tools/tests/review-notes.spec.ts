import { test, expect, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

async function exportNote(page: Page, note: string) {
  const dialog = page.locator('#noteDialog');
  await expect(dialog.getByRole('status')).toContainText('matches the saved files');
  await expect(dialog.getByText('Export note')).toBeDisabled();
  await dialog.getByLabel('Feedback for the agent').fill(note);
  const download = page.waitForEvent('download');
  await dialog.getByText('Export note').press('Enter');
  const file = await download;
  const body = await readFile(await file.path(), 'utf8');
  expect(body).not.toMatch(/data:image|base64|<img|http:|file:\/\//);
  return JSON.parse(body);
}

test('exports two specific appearances and compares an agent edit against the reviewed previews', async ({ page, request }) => {
  const endpoint = '/template-manager/api/appearances?name=review-form';
  const original = await (await request.get(endpoint)).json();
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="review-form"]').click();
  await page.locator('#manageAppearances').click();
  for (const name of ['classic', 'copy']) {
    await page.getByRole('checkbox', { name: 'Select save/loading.' + name + '.png for feedback' }).press('Space');
  }
  await page.locator('#noteAppearances').press('Enter');
  const dialog = page.locator('#noteDialog');
  await expect(dialog.getByRole('img')).toHaveCount(2);
  const message = 'Keep classic and Saving now. Remove the extra copy.';
  const note = await exportNote(page, message);
  expect(note).toMatchObject({ format: 'smart-vision-review/v1', screen: 'review-form', note: message, revision: original.revision });
  const bytes = await readFile(new URL('../../../benchmarks/results/crm-maintenance-002/save-loading.png', import.meta.url));
  expect(note.items).toEqual(['classic', 'copy'].map(name => ({
    element: 'save', variant: 'loading', file: 'templates/save/loading.' + name + '.png',
    sha256: createHash('sha256').update(bytes).digest('hex'),
  })));
  expect(await (await request.get(endpoint)).json()).toEqual(original);

  // A replacement at the same path must invalidate the note even if metadata is unchanged.
  const replacement = await readFile(new URL('../../../benchmarks/results/crm-maintenance-002/save-loading-now.png', import.meta.url));
  await page.route('**/file?*loading.copy.png*', route => route.fulfill({ body: replacement, contentType: 'image/png' }));
  await dialog.getByText('Export note').click();
  await expect(dialog.getByRole('status')).toContainText('Changed since review');
  await expect(dialog.getByText('Export note')).toBeDisabled();
  await expect(dialog.getByAltText('Current templates/save/loading.copy.png')).toBeVisible();
  await expect(dialog.getByAltText('Reviewed templates/save/loading.copy.png')).toBeVisible();
  await expect(dialog.getByLabel('Feedback for the agent')).toHaveValue(message);
  await page.keyboard.press('Escape');
  await expect(page.locator('#appearancesDialog')).toBeVisible();
});

test('one note covers saved elements with box IDs and detects a stale index without applying edits', async ({ page, request }) => {
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  for (const name of ['windowTitle', 'minimize']) await page.locator('[data-move-element="' + name + '"]').check();
  await page.locator('#noteElements').click();
  const note = await exportNote(page, 'These belong together.');
  const index = await (await request.get('/template-manager/file?path=screens/customer-information/index.json')).body();
  expect(note.indexSha256).toBe(createHash('sha256').update(index).digest('hex'));
  expect(note.items).toMatchObject([
    { element: 'windowTitle', boxIds: [31], file: 'templates/window-title.png' },
    { element: 'minimize', boxIds: [1], file: 'templates/minimize.png' },
  ]);
  await page.route('**/file?*index.json', route => route.fulfill({ json: { elements: [] } }));
  await page.locator('#noteCheck').click();
  await expect(page.locator('#noteStatus')).toContainText('Changed since review');
  await expect(page.locator('#noteExport')).toBeDisabled();
});
