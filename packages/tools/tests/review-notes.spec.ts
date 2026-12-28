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

test('autosaves, copies a local instruction and retains both crops after a real archive', async ({ page, request, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const notes = '/template-manager/api/review-notes';
  const before = (await (await request.get(notes)).json()).length;
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="review-form"]').click();
  await page.locator('#manageAppearances').click();
  await page.getByLabel('Identical group 1').press('Space');
  await page.locator('#noteAppearances').click();
  const dialog = page.locator('#noteDialog');
  const text = page.locator('#noteText');
  await expect(text).toBeEditable();
  await text.fill('Keep classic.');
  await expect(page.locator('#noteSaveState')).toHaveText('Saved locally');
  await text.fill('Keep classic. Archive the copy.');
  await page.locator('#copyNote').click();
  await expect(dialog.getByRole('status')).toContainText('Copied');
  const saved = await (await request.get(notes)).json();
  expect(saved).toHaveLength(before + 1);
  const first = saved[0];
  expect(first.note.note).toBe('Keep classic. Archive the copy.');
  const instruction = await page.evaluate(() => navigator.clipboard.readText());
  expect(instruction).toContain(JSON.stringify(first.path));
  expect(instruction).toContain(first.token);
  expect(instruction).toContain('screen revision or index hash');
  expect(first.note.items.map(item => item.file)).toEqual(['templates/save/loading.classic.png', 'templates/save/loading.copy.png']);
  expect(createHash('sha256').update(await readFile(first.path)).digest('hex')).toBe(first.token);
  await text.fill('Archive only the second crop.');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const latest = (await (await request.get(notes)).json())[0];
  expect(latest.note.note).toBe('Archive only the second crop.');
  expect(latest.note.id).toBe(first.note.id);
  expect(latest.token).not.toBe(first.token);
  const conflict = await request.post(notes, { data: { id: first.note.id, token: first.token, draft: first.note } });
  expect(conflict.status()).toBe(409);
  await page.reload();
  await page.locator('#reviewNotes').click();
  const row = page.locator('#savedNotes button').filter({ hasText: latest.note.note });
  await expect(row).toContainText('Pending');
  await page.keyboard.press('Escape');
  const edit = await request.post('/template-manager/api/appearances?name=review-form', {
    data: { revision: latest.note.revision, action: 'remove', file: 'save/loading.copy.png' },
  });
  expect(edit.ok()).toBe(true);
  await page.locator('#reviewNotes').click();
  await expect(row).toContainText('Changed');
  await row.click();
  await expect(text).toHaveValue(latest.note.note);
  await expect(dialog.getByText('File missing')).toBeVisible();
  const current = dialog.locator('#currentAppearances');
  await expect(current.getByRole('heading')).toHaveText('Now in save / loading');
  await expect(current.locator('figcaption')).toHaveText(['loading.classic.png', 'loading.modern.png']);
  await expect.poll(() => current.locator('img').evaluateAll(images =>
    images.filter(image => (image as HTMLImageElement).naturalWidth > 0).length)).toBe(2);
  await page.locator('#noteCheck').click();
  await expect(dialog.getByRole('status')).toContainText('Changed since review');
  await expect(current.locator('img')).toHaveCount(2);
  await page.route('**/api/appearances?name=review-form', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), editable: false } });
  });
  await page.locator('#noteCheck').click();
  await expect(current).toContainText('Could not confirm');
  await expect(current.locator('img')).toHaveCount(0);
  await expect(dialog.getByText('Unchanged')).toBeVisible();
  await expect.poll(() => page.locator('#noteItems img').evaluateAll(images =>
    images.filter(image => (image as HTMLImageElement).naturalWidth > 0).length)).toBe(2);
  await expect(page.locator('#copyNote')).toBeDisabled();
});

test('an empty note leaves no record and a failed write keeps feedback visible', async ({ page, request }) => {
  const endpoint = '/template-manager/api/review-notes';
  const before = await (await request.get(endpoint)).json();
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('[data-move-element="minimize"]').check();
  await page.locator('#noteElements').click();
  await expect(page.locator('#noteText')).toBeEditable();
  await page.locator('#noteText').fill('    ');
  await page.locator('#closeNote').click();
  await expect(page.locator('#noteDialog')).toBeHidden();
  expect(await (await request.get(endpoint)).json()).toEqual(before);
  await page.route('**/api/review-notes', route => route.fulfill({ status: 409, json: { error: 'Simulated conflict' } }));
  await page.locator('#noteElements').click();
  await expect(page.locator('#noteText')).toBeEditable();
  await page.locator('#noteText').fill('Do not lose this');
  await expect(page.locator('#noteSaveState')).toContainText('Not saved');
  page.once('dialog', d => d.dismiss());
  await page.locator('#closeNote').click();
  await expect(page.locator('#noteText')).toHaveValue('Do not lose this');
});

test('local review storage ignores git, isolates libraries and rejects unsafe or stale input', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { randomUUID } = await import('node:crypto');
  const { listNotes, originalCrop, saveNote } = await import('../tm/review-notes.mjs');
  const base = await fs.mkdtemp(path.join(tmpdir(), 'psv-review-'));
  const root = path.join(base, 'screens');
  const screen = path.join(root, 'form');
  const templates = path.join(screen, 'templates');
  const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const id = randomUUID();
  try {
    await fs.mkdir(templates, { recursive: true });
    const bytes = await readFile(new URL('../../../benchmarks/results/crm-maintenance-002/save-loading.png', import.meta.url));
    const index = Buffer.from(JSON.stringify({ elements: [{ name: 'save', filename: 'save.png' }] }));
    await fs.writeFile(path.join(screen, 'index.json'), index);
    const file = path.join(templates, 'save.png');
    const item = { element: 'save', file: 'templates/save.png', sha256: hash(bytes) };
    const draft = { screen: 'form', indexSha256: hash(index), note: 'Save only', items: [item] };
    await fs.writeFile(path.join(base, 'outside.png'), bytes);
    await fs.symlink(path.join(base, 'outside.png'), file);
    expect(() => saveNote(root, { id, draft })).toThrow();
    await fs.unlink(file);
    await fs.writeFile(file, bytes);
    expect(() => saveNote(root, { id, draft: { ...draft, indexSha256: 'stale' } })).toThrow();
    expect(() => saveNote(root, { id: '../outside', draft })).toThrow();
    expect(listNotes(root)).toEqual([]);
    expect(() => saveNote(root, { id, draft: { ...draft, items: Array(501).fill(item) } })).toThrow(/500 templates/);
    const saved = saveNote(root, { id, draft });
    const store = path.join(base, '.screens-reviews');
    expect(saved.path).toBe(path.join(await fs.realpath(store), id, 'note.json'));
    expect(await fs.readdir(root)).toEqual(['form']);
    expect(await fs.readFile(path.join(store, '.gitignore'), 'utf8')).toBe('*\n');
    const lock = path.join(store, '.' + id + '.lock');
    await fs.mkdir(lock);
    const update = { id, token: saved.token, draft: { ...draft, note: 'Updated' } };
    expect(() => saveNote(root, update)).toThrow(/Another writer/);
    await fs.rmdir(lock);
    expect(saveNote(root, update).note.note).toBe('Updated');
    expect(() => saveNote(root, update)).toThrow(/changed/);
    expect(listNotes(base)).toEqual([]);
    await fs.unlink(file);
    expect(listNotes(root)[0].changed).toBe(true);
    expect(originalCrop(root, id, hash(bytes))).toEqual(bytes);
    expect(() => originalCrop(root, id, '../outside')).toThrow();
  } finally { await fs.rm(base, { recursive: true, force: true }); }
});

test('reset rejects the private store and library root', async ({ request }) => {
  for (const name of ['.smart-vision', '.SMART-VISION', '.']) {
    const response = await request.post('/template-manager/api/reset', { data: { name } });
    expect(response.status()).toBe(400);
  }
});

test('the limit counts expanded variants before opening a draft', async ({ page }) => {
  await page.route('**/api/screen?name=customer-information', async route => {
    const response = await route.fetch();
    const json = await response.json();
    json.elements = [{ name: 'many', variants: Object.fromEntries(
      Array.from({ length: 501 }, (_, i) => ['variant' + i, { filename: i + '.png' }])) }];
    await route.fulfill({ response, json });
  });
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('[data-move-element="many"]').check();
  await page.locator('#noteElements').click();
  await expect(page.locator('#noteDialog')).toBeHidden();
  await expect(page.locator('#status')).toContainText('500 templates');
  await expect(page.locator('#status')).toContainText('501 templates');
});

test('typing during a delayed save persists the latest feedback and Copy checks files after saving', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('[data-move-element="minimize"]').check();
  await page.locator('#noteElements').click();
  const text = page.locator('#noteText');
  await expect(text).toBeEditable();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const writes: string[] = [];
  let changed = false;
  await page.route('**/api/review-notes', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const feedback = route.request().postDataJSON().draft.note;
    writes.push(feedback);
    if (feedback === 'First') await gate;
    if (feedback === 'Third') changed = true;
    await route.continue();
  });
  await page.route('**/file?*minimize.png', route => changed
    ? route.fulfill({ status: 404 }) : route.continue());
  await text.fill('First');
  await expect.poll(() => writes.length).toBe(1);
  await text.fill('Second');
  release();
  await expect(page.locator('#noteSaveState')).toHaveText('Saved locally');
  expect(writes).toEqual(['First', 'Second']);
  await page.evaluate(() => navigator.clipboard.writeText('untouched'));
  await text.fill('Third');
  await page.locator('#copyNote').click();
  await expect(page.locator('#noteStatus')).toContainText('Changed since review');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('untouched');
});

test('a late verification cannot unlock feedback while Close is saving', async ({ page }) => {
  await page.goto('/template-manager');
  await page.locator('#screenList [data-screen="customer-information"]').click();
  await page.locator('[data-move-element="minimize"]').check();
  await page.locator('#noteElements').click();
  const text = page.locator('#noteText');
  await expect(text).toBeEditable();
  let finishCheck!: () => void;
  let finishSave!: () => void;
  const check = new Promise<void>(resolve => { finishCheck = resolve; });
  const save = new Promise<void>(resolve => { finishSave = resolve; });
  await page.route('**/file?*minimize.png', async route => { await check; await route.continue(); });
  await page.route('**/api/review-notes', async route => { await save; await route.continue(); });
  await page.locator('#noteCheck').click();
  await text.fill('Keep my feedback');
  await page.locator('#closeNote').click();
  await expect(page.locator('#closeNote')).toBeDisabled();
  finishCheck();
  await expect(page.locator('#noteCheck')).toBeEnabled();
  await expect(text).not.toBeEditable();
  finishSave();
  await expect(page.locator('#noteDialog')).toBeHidden();
  await page.locator('#reviewNotes').click();
  await expect(page.locator('#savedNotes')).toContainText('Keep my feedback');
});
