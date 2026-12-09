import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../report-feedback.js', import.meta.url), 'utf8');
const storageKey = 'psv-review-notes:job';
const pathname = '/review.html';

function report(storage, { maxWrite = () => Infinity } = {}) {
  const nodes = new Map();
  const listeners = new Map();
  const editor = anchor => ({
    dataset: { trial: anchor, revision: 'a'.repeat(64), label: anchor },
    value: '',
    closest: () => ({}),
    addEventListener: (_, callback) => listeners.set(anchor, callback),
  });
  const editors = [editor('x'), editor('y')];
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, {
      textContent: '', childElementCount: 0,
      replaceChildren() { this.childElementCount = 0; },
      append() { this.childElementCount++; },
      addEventListener: (event, callback) => listeners.set(id + ':' + event, callback),
    });
    return nodes.get(id);
  }
  vm.runInNewContext(source, {
    document: {
      querySelector: () => ({ dataset: { reportId: 'job', reportRevision: 'b'.repeat(64) } }),
      querySelectorAll: () => editors,
      getElementById: node,
      createElement: node,
    },
    location: { pathname },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem(key, value) {
        if (value.length > maxWrite()) throw new Error('QuotaExceededError');
        storage.set(key, value);
      },
    },
    window: { addEventListener: (event, callback) => listeners.set(event, callback) },
  });
  return {
    value: index => editors[index].value,
    status: () => node('notes-status').textContent,
    edit(index, value) {
      editors[index].value = value;
      listeners.get(editors[index].dataset.trial)();
    },
    storageChanged: () => listeners.get('storage')({ key: storageKey }),
    importNotes: payload => {
      node('notes-file').files = [{ text: async () => JSON.stringify(payload) }];
      return listeners.get('notes-file:change')();
    },
  };
}

test('rejects an empty legacy anchor without losing existing notes on reload', async () => {
  const storage = new Map();
  const page = report(storage);
  page.edit(0, 'keep this note');
  const saved = storage.get(storageKey);
  await page.importNotes({ schemaVersion: 1, job: pathname, notes: { valid: 'legacy note', '': 'invalid anchor' } });
  assert.match(page.status(), /empty anchor/);
  assert.equal(storage.get(storageKey), saved);
  assert.equal(report(storage).value(0), 'keep this note');

  await page.importNotes({ schemaVersion: 1, job: pathname, notes: { valid: 'legacy note' } });
  assert(JSON.parse(storage.get(storageKey)).notes.some(note => note.anchor === 'valid' && note.status === 'stale'));
});

test('a failed draft save merges a second page’s changes before retrying', () => {
  const storage = new Map();
  let limit = 900;
  const first = report(storage, { maxWrite: () => limit });
  const second = report(storage);

  const draft = 'x'.repeat(1_000);
  first.edit(0, draft);
  assert.match(first.status(), /Could not save/);
  second.edit(1, 'the other page saved this');
  first.storageChanged();

  assert.equal(first.value(0), draft);
  assert.equal(first.value(1), 'the other page saved this');
  limit = Infinity;
  first.edit(0, 'draft shortened');
  const reloaded = report(storage);
  assert.equal(reloaded.value(0), 'draft shortened');
  assert.equal(reloaded.value(1), 'the other page saved this');
});

test('an unsaved deletion and another page’s update both survive retry', () => {
  const storage = new Map();
  let allowWrite = true;
  const first = report(storage, { maxWrite: () => allowWrite ? Infinity : 0 });
  first.edit(0, 'delete me');
  allowWrite = false;
  first.edit(0, '');
  const second = report(storage);
  second.edit(1, 'keep me');

  allowWrite = true;
  first.edit(1, 'keep me');
  const reloaded = report(storage);
  assert.equal(reloaded.value(0), '');
  assert.equal(reloaded.value(1), 'keep me');
});
