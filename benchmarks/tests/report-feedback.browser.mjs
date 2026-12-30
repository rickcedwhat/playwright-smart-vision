// Run separately from the dependency-light benchmark suite with all Playwright engines installed.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';

const require = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const { chromium, firefox, webkit, expect } = require('@playwright/test');

async function exportNotes(page) {
  const download = page.waitForEvent('download');
  await page.locator('#export').click();
  const file = await download;
  return JSON.parse(await fs.readFile(await file.path(), 'utf8'));
}

for (const engine of [chromium, firefox, webkit]) {
  test(engine.name() + ' saves with the real browser Origin and preserves manual reply links', async t => {
    const job = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-feedback-'));
    t.after(() => fs.rm(job, { recursive: true, force: true }));
    await fs.mkdir(path.join(job, 'trial'));
    execFileSync('python3', ['benchmarks/report.py', job]);
    const report = path.join(job, 'review.html');
    const feedback = path.join(job, 'review.feedback.json');
    const source = await fs.readFile(report, 'utf8');
    const [, reportId, reportRevision] = source.match(/data-report-id="([^"]+)" data-report-revision="([^"]+)"/);
    const [, revision] = source.match(/data-trial="trial:outcome" data-revision="([^"]+)"/);
    const reply = { author: 'agent', state: 'open', text: 'Check this case', link: 'https://example.org' };
    await fs.writeFile(feedback, JSON.stringify({
      schemaVersion: 3, reportId, reportRevision,
      notes: [{ anchor: 'trial:outcome', label: 'Outcome', revision, text: 'Original note', replies: [reply] }],
    }));

    const server = spawn('python3', ['benchmarks/serve-report.py', report, '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(async () => {
      if (server.kill()) await once(server, 'close');
    });
    const lines = createInterface({ input: server.stdout });
    const { value: url } = await lines[Symbol.asyncIterator]().next();
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    const idle = await browser.newPage();
    await idle.goto(url);
    await page.goto(url);
    const outcome = page.locator('#outcome');
    await outcome.getByLabel('Reviewer reply').fill('Confirmed');
    const upload = page.waitForResponse(response => response.url() === url + 'feedback');
    await outcome.getByText('Save reply locally').click();
    const response = await upload;
    assert.equal((await response.request().allHeaders()).origin, new URL(url).origin);
    assert.equal(response.status(), 200);
    await expect(page.locator('#notes-status')).toContainText('Saved to the local feedback file');
    await page.reload();
    await expect(outcome.getByText('Confirmed')).toBeVisible();
    const saved = JSON.parse(await fs.readFile(feedback, 'utf8'));
    assert.deepEqual(saved.notes[0].replies[0], reply);
    assert.equal(saved.notes[0].replies[1].text, 'Confirmed');

    // This tab hasn't reloaded or written anything since the reply was added.
    assert.deepEqual((await exportNotes(idle)).notes, saved.notes);

    await page.route('**/feedback', route => route.abort());
    await outcome.getByLabel('Reviewer reply').fill('Offline draft');
    await outcome.getByText('Save reply locally').click();
    await expect(page.locator('#notes-status')).toContainText('File save failed');
    assert.equal((await exportNotes(page)).notes[0].replies.at(-1).text, 'Offline draft');
    await expect(page.locator('#notes-status')).toContainText('this tab’s copy only');
    await expect(page.getByRole('button', { name: 'Retry local save' })).toBeVisible();
    assert.deepEqual(JSON.parse(await fs.readFile(feedback, 'utf8')), saved);
  });
}
