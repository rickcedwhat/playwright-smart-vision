import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../report-feedback.js', import.meta.url), 'utf8');
const storageKey = 'psv-review-notes:job';
const pathname = '/review.html';

function report(storage, { maxWrite = () => Infinity, blocked = false, locks = { request: (_, run) => run() }, beforeWrite, service, fetch } = {}) {
  const nodes = new Map();
  const listeners = new Map();
  function element(tag) {
    const events = new Map();
    return {
      tag, textContent: '', children: [], value: '',
      get childElementCount() { return this.children.length; },
      replaceChildren() { this.children = []; },
      append(...children) { this.children.push(...children); },
      setAttribute(name, value) { this[name] = value; },
      addEventListener(name, callback) { events.set(name, callback); },
      fire(name) { return events.get(name)({ preventDefault() {} }); },
    };
  }
  const editors = ['x', 'y'].map(anchor => {
    const details = element('details');
    return {
      ...element('textarea'),
      dataset: { trial: anchor, revision: 'a'.repeat(64), label: anchor },
      closest: () => details,
    };
  });
  const panel = index => editors[index].closest().children[0];
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  }
  vm.runInNewContext(source, {
    document: {
      querySelector: () => ({ dataset: { reportId: 'job', reportRevision: 'b'.repeat(64), localFeedback: JSON.stringify(service) } }),
      querySelectorAll: () => editors,
      getElementById: node,
      createElement: element,
      body: { prepend() {} },
    },
    URL,
    navigator: { locks },
    location: { pathname, protocol: 'http:', hostname: '127.0.0.1' },
    fetch, AbortSignal,
    localStorage: {
      getItem(key) {
        if (blocked) throw new DOMException('Storage unavailable', 'SecurityError');
        return storage.get(key) ?? null;
      },
      setItem(key, value) {
        if (value.length > maxWrite()) throw new Error('QuotaExceededError');
        beforeWrite?.();
        storage.set(key, value);
      },
    },
    window: { addEventListener: (event, callback) => listeners.set(event, callback) },
  });
  return {
    value: index => editors[index].value,
    status: () => node('notes-status').textContent,
    retry: () => node('notes-status').children.at(-1).fire('click'),
    edit(index, value) {
      editors[index].value = value;
      editors[index].fire('input');
    },
    history: index => panel(index).children[0],
    archive: () => node('previous-note-list'),
    readOnly: index => editors[index].readOnly,
    form: index => panel(index).children[1],
    choose(index, state) {
      const select = this.form(index).children[1];
      select.value = state;
      select.fire('change');
    },
    startReply(index, text) {
      const input = this.form(index).children[0];
      input.value = text;
      input.fire('input');
    },
    reply(index, text, state) {
      const form = panel(index).children[1];
      this.startReply(index, text);
      this.choose(index, state);
      form.fire('submit');
    },
    storageChanged: () => listeners.get('storage')({ key: storageKey }),
    importNotes: payload => {
      node('notes-file').files = [{ text: async () => JSON.stringify(payload) }];
      return node('notes-file').fire('change');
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

test('a failed draft save merges a second page’s changes before retrying', async () => {
  const storage = new Map();
  let limit = 900;
  const first = report(storage, { maxWrite: () => limit });
  const second = report(storage);

  const draft = 'x'.repeat(1_000);
  first.edit(0, draft);  await Promise.resolve();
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

const agentReply = {
  author: 'agent', state: 'needs-context', text: '<strong>Which record?</strong>',
  link: 'https://example.org/commit/123',
};

test('imports an agent reply on a v2 note and keeps the reviewer response across older imports', async () => {
  const old = { schemaVersion: 2, reportId: 'job', notes: [
    { anchor: 'x', revision: 'a'.repeat(64), label: 'x', text: 'Check the ID' },
  ] };
  const storage = new Map([[storageKey, JSON.stringify(old)]]);
  const page = report(storage);
  assert.equal(page.history(0).children[0].textContent, 'Open');
  page.edit(0, 'Check the customer ID');
  const exported = JSON.parse(storage.get(storageKey));
  assert.equal(exported.schemaVersion, 3);
  assert.deepEqual(exported.notes[0].replies, []);
  exported.notes[0].replies.push(agentReply);
  await page.importNotes(exported);
  assert.equal(page.readOnly(0), true);
  const [state, reply] = page.history(0).children;
  assert.equal(state.textContent, 'Needs context');
  assert.equal(reply.children[2].textContent, agentReply.text);
  assert.equal(reply.children[4].href, agentReply.link);
  assert.equal(reply.children[4].rel, 'noopener noreferrer');

  page.reply(0, 'Confirmed the ID for Ada', 'addressed');
  await page.importNotes(exported);
  const reloaded = report(storage);
  assert.equal(reloaded.history(0).children[0].textContent, 'Addressed');
  assert.deepEqual(JSON.parse(storage.get(storageKey)).notes[0].replies, [
    agentReply, { author: 'reviewer', state: 'addressed', text: 'Confirmed the ID for Ada' },
  ]);
  reloaded.reply(0, 'Please also check John', 'open');
  assert.equal(report(storage).history(0).children[0].textContent, 'Open');
});

test('a changed revision archives the entire discussion and leaves the current note editable', async () => {
  const storage = new Map();
  const page = report(storage);
  page.edit(0, 'old evidence');
  const old = JSON.parse(storage.get(storageKey));
  old.notes[0].revision = 'b'.repeat(64);
  old.notes[0].replies.push(agentReply);
  page.edit(0, 'different evidence');
  await page.importNotes(old);
  const reloaded = report(storage);
  assert.equal(reloaded.value(0), 'different evidence');
  assert.equal(reloaded.readOnly(0), false);
  assert.equal(reloaded.archive().children[0].children[3].children[0].textContent, 'Needs context');
  const archived = JSON.parse(storage.get(storageKey)).notes.find(note => note.status === 'stale');
  assert.deepEqual(archived.replies, [agentReply]);
});

test('rejects conflicting histories and malformed replies before applying any notes', async () => {
  const storage = new Map();
  const page = report(storage);
  page.edit(0, 'a note');
  page.reply(0, 'my reply', 'open');
  const saved = storage.get(storageKey);
  for (const change of [
    {}, { author: 'other' }, { state: 'current' }, { text: '  ' }, { link: 'javascript:alert(1)' },
    { link: 'https://someone@example.com' }, { link: '/relative' },
  ]) {
    const file = JSON.parse(saved);
    file.notes.unshift({ ...file.notes[0], anchor: 'y' });
    file.notes[1].replies = [{ ...agentReply, ...change }];
    await page.importNotes(file);
    assert.match(page.status(), /conflicts|reply|links/i);
    assert.equal(storage.get(storageKey), saved);
    assert.equal(page.value(1), '');
  }
});

test('a delayed storage event cannot let another tab silently replace a reply', () => {
  const storage = new Map();
  const first = report(storage);
  first.edit(0, 'the original');
  const second = report(storage);
  first.reply(0, 'my answer', 'addressed');
  second.edit(0, 'parallel edit');
  second.storageChanged();
  assert.match(second.status(), /Another page changed/);
  assert.equal(second.value(0), 'parallel edit');
  assert.equal(report(storage).history(0).children[0].textContent, 'Addressed');
});

test('with storage blocked, a reviewer can import and answer in memory with a save warning', async () => {
  const storage = new Map();
  report(storage).edit(0, 'a note');
  const page = report(new Map(), { blocked: true });
  const file = JSON.parse(storage.get(storageKey));
  file.notes[0].replies.push(agentReply);
  await page.importNotes(file);
  assert.equal(page.history(0).children[0].textContent, 'Needs context');
  page.reply(0, 'response', 'addressed');
  assert.equal(page.history(0).children[0].textContent, 'Addressed');
  assert.match(page.status(), /Export your notes/);
});

test('a conflicting note stays local while another note saves and survives reload', () => {
  const storage = new Map();
  const first = report(storage);
  first.edit(0, 'before');
  const second = report(storage);
  first.edit(0, 'newer saved note');
  second.edit(0, 'unsaved local edit');
  second.edit(1, 'save independently');
  assert.match(second.status(), /Another page changed/);
  second.storageChanged();
  assert.equal(second.value(0), 'unsaved local edit');
  const reloaded = report(storage);
  assert.equal(reloaded.value(0), 'newer saved note');
  assert.equal(reloaded.value(1), 'save independently');
  second.edit(0, 'newer saved note');
  assert.match(second.status(), /Saved in this browser/);
});

test('choosing a status before typing survives a refresh for a different note', () => {
  const storage = new Map();
  const page = report(storage);
  page.edit(0, 'please check');
  page.choose(0, 'needs-context');
  report(storage).edit(1, 'unrelated');
  page.storageChanged();
  assert.equal(page.form(0).children[1].value, 'needs-context');
  page.startReply(0, 'Which customer?');
  page.form(0).fire('submit');
  assert.equal(report(storage).history(0).children[0].textContent, 'Needs context');
});

for (const delayed of [false, true]) {
  test('replacing a note preserves a draft without attaching it to the new note, delayed event = ' + delayed, () => {
    const storage = new Map();
    const first = report(storage);
    first.edit(0, 'old question');
    const second = report(storage);
    second.startReply(0, 'my answer');
    second.choose(0, 'addressed');
    first.edit(0, 'replacement question');
    if (!delayed) second.storageChanged();
    const form = second.form(0);
    form.fire('submit');
    assert.equal(second.value(0), 'replacement question');
    assert.equal(form.children[0].value, 'my answer');
    assert.equal(form.children[1].value, 'addressed');
    assert.equal(form.children[2].disabled, true);
    assert.equal(report(storage).history(0).children.length, 1);
    second.startReply(0, 'my revised answer');
    assert.equal(form.children[2].disabled, true);
    form.children.find(child => child.textContent === 'Use draft for updated note').fire('click');
    assert.equal(form.children[2].disabled, false);
    form.fire('submit');
    assert.equal(report(storage).history(0).children[1].children[2].textContent, 'my revised answer');
  });
}

test('a deleted note keeps the draft available to copy or discard without recreating the note', () => {
  const storage = new Map();
  const first = report(storage);
  first.edit(0, 'temporary note');
  const second = report(storage);
  second.startReply(0, 'keep my text');
  first.edit(0, '');
  second.storageChanged();
  const form = second.form(0);
  assert.equal(form.children[0].value, 'keep my text');
  assert.equal(form.children[2].disabled, true);
  assert.equal(form.children.find(child => child.textContent === 'Use draft for updated note').hidden, true);
  form.children.find(child => child.textContent === 'Discard draft').fire('click');
  assert.equal(form.children[0].value, '');
  assert.equal(report(storage).value(0), '');
});

// A second tab starts saving after the first has read the shared snapshot
// but before its setItem completes. Only the lock can defer the second read.
function interleavedTabs(sameNote) {
  const storage = new Map();
  const seed = report(storage);
  seed.edit(0, 'first');
  seed.edit(1, 'second');
  const queued = [];
  let held = false;
  const locks = {
    request(name, run) {
      assert.equal(name, storageKey);
      if (held) return queued.push(run);
      held = true;
      try {
        run();
        while (queued.length) queued.shift()();
      } finally { held = false; }
    },
  };
  const second = report(storage, { locks });
  const first = report(storage, {
    locks, beforeWrite: () => second.reply(sameNote ? 0 : 1, 'second reply', 'addressed'),
  });
  first.reply(0, 'first reply', 'needs-context');
  return { storage, second };
}

test('interleaved saves preserve replies to separate notes', () => {
  const { storage } = interleavedTabs(false);
  const saved = report(storage);
  assert.equal(saved.history(0).children[1].children[2].textContent, 'first reply');
  assert.equal(saved.history(1).children[1].children[2].textContent, 'second reply');
});

test('interleaved edits of the same conversation retain the unsaved fork with a warning', () => {
  const { storage, second } = interleavedTabs(true);
  assert.equal(report(storage).history(0).children[1].children[2].textContent, 'first reply');
  assert.match(second.status(), /Another page changed/);
  assert.equal(second.history(0).children[1].children[2].textContent, 'second reply');
});

test('an import matching a dirty fork rejects every entry when stored history diverged', async () => {
  const storage = new Map();
  const first = report(storage);
  first.edit(0, 'original');
  const second = report(storage);
  const file = JSON.parse(storage.get(storageKey));
  first.reply(0, 'newer response', 'addressed');
  second.edit(0, 'local question');
  const before = storage.get(storageKey);
  file.notes[0].text = 'local question';
  file.notes[0].replies.push(agentReply);
  file.notes.unshift({ ...file.notes[0], anchor: 'y', text: 'unrelated' });
  await second.importNotes(file);
  assert.match(second.status(), /Import conflicts/);
  assert.equal(storage.get(storageKey), before);
  assert.equal(second.value(0), 'local question');
  assert.equal(second.history(0).children.length, 1);
  assert.equal(second.value(1), '');
});

test('without Web Locks notes and imports stay in memory without an unsafe write', async () => {
  const storage = new Map();
  report(storage).edit(0, 'stored');
  const saved = storage.get(storageKey);
  const page = report(storage, { locks: null });
  page.edit(1, 'offline edit');
  const file = JSON.parse(saved);
  file.notes[0].replies.push(agentReply);
  await page.importNotes(file);
  assert.equal(storage.get(storageKey), saved);
  assert.equal(page.value(1), 'offline edit');
  assert.equal(page.history(0).children.length, 2);
  assert.match(page.status(), /Export your notes/);
});

test('a rejected storage write leaves the complete import unapplied', async () => {
  const storage = new Map();
  report(storage).edit(0, 'stored');
  const saved = storage.get(storageKey);
  const page = report(storage, { maxWrite: () => 0 });
  const file = JSON.parse(saved);
  file.notes[0].replies.push(agentReply);
  file.notes.push({ ...file.notes[0], anchor: 'y' });
  await page.importNotes(file);
  assert.match(page.status(), /No notes were imported/);
  assert.equal(storage.get(storageKey), saved);
  assert.equal(page.history(0).children.length, 1);
  assert.equal(page.value(1), '');
});

test('without Web Locks a reply can extend a local edit until the stored note changes', async () => {
  const storage = new Map();
  const writer = report(storage);
  writer.edit(0, 'saved question');
  const saved = storage.get(storageKey);
  const page = report(storage, { locks: null });
  page.edit(0, 'revised question');
  const file = JSON.parse(saved);
  file.notes[0].replies.push(agentReply);
  await page.importNotes(file);
  assert.match(page.status(), /Import conflicts/);
  file.notes[0].text = page.value(0);
  await page.importNotes(file);
  assert.equal(page.history(0).children[0].textContent, 'Needs context');
  assert.equal(page.value(0), 'revised question');
  assert.equal(storage.get(storageKey), saved);
  assert.match(page.status(), /Export your notes/);

  writer.edit(0, 'concurrent question');
  file.notes[0].replies.push({ ...agentReply, state: 'addressed' });
  await page.importNotes(file);
  assert.match(page.status(), /Import conflicts/);
  assert.equal(page.history(0).children.length, 2);
  assert.equal(report(storage).value(0), 'concurrent question');
});

test('clearing reply text releases the old discussion before or after a remote reply', () => {
  for (const clearFirst of [true, false]) {
    const storage = new Map();
    const writer = report(storage);
    writer.edit(0, 'question');
    const page = report(storage);
    page.startReply(0, 'discard this');
    if (clearFirst) page.startReply(0, '');
    writer.reply(0, 'answer', 'addressed');
    page.storageChanged();
    if (!clearFirst) page.startReply(0, '');
    const form = page.form(0);
    assert.equal(form.children[1].value, 'addressed');
    assert.equal(form.children[2].disabled, false);
    assert.equal(form.children.find(child => child.role === 'alert').hidden, true);
    page.reply(0, 'follow-up', 'open');
    assert.equal(report(storage).history(0).children.length, 3);
  }
});

test('clearing reply text preserves a separate status choice until it is reverted', () => {
  const storage = new Map();
  const writer = report(storage);
  writer.edit(0, 'question');
  const page = report(storage);
  page.choose(0, 'needs-context');
  page.startReply(0, 'temporary');
  page.startReply(0, '');
  writer.edit(0, 'updated question');
  page.storageChanged();
  const form = page.form(0);
  assert.equal(form.children[1].value, 'needs-context');
  assert.equal(form.children[2].disabled, true);
  page.choose(0, 'open');
  assert.equal(form.children[2].disabled, false);
});

test('offline follow-up imports use the validated saved note even before its storage event arrives', async () => {
  const storage = new Map();
  const writer = report(storage);
  writer.edit(0, 'original');
  const page = report(storage, { locks: null });
  writer.edit(0, 'updated in another tab');
  assert.equal(page.value(0), 'original');

  const saved = storage.get(storageKey);
  const file = JSON.parse(saved);
  file.notes[0].replies.push(agentReply);
  await page.importNotes(file);
  assert.equal(page.value(0), 'updated in another tab');
  page.storageChanged();
  file.notes[0].replies.push({ ...agentReply, text: 'Confirmed', state: 'addressed' });
  await page.importNotes(file);
  assert.equal(page.history(0).children[0].textContent, 'Addressed');
  assert.equal(page.history(0).children.length, 3);
  assert.equal(storage.get(storageKey), saved);

  writer.edit(0, 'changed again');
  file.notes[0].replies.push(agentReply);
  await page.importNotes(file);
  assert.match(page.status(), /Import conflicts/);
  assert.equal(page.history(0).children.length, 3);
});

test('reusing a draft compares status edits with the acknowledged discussion', () => {
  const storage = new Map();
  const writer = report(storage);
  writer.edit(0, 'question');
  const page = report(storage);
  page.startReply(0, 'thinking');
  writer.reply(0, 'done', 'addressed');
  page.storageChanged();

  const form = page.form(0);
  form.children.find(child => child.textContent === 'Use draft for updated note').fire('click');
  page.startReply(0, '');
  assert.equal(form.children[1].value, 'open');
  assert.equal(form.children[2].disabled, false);
  page.startReply(0, 'Please check again');
  form.fire('submit');
  assert.equal(report(storage).history(0).children[0].textContent, 'Open');
});

const service = {
  version: 'initial', token: 'test-token',
  data: { reportId: 'job', schemaVersion: 3, notes: [] },
};
const response = (data, version, status = 200) => ({
  ok: status === 200, status, json: async () => ({ data, version }),
});
const saved = () => new Promise(resolve => setImmediate(resolve));

test('file saves serialize later keystrokes and replies, even when browser storage is blocked', async () => {
  const requests = [];
  const page = report(new Map(), {
    service, blocked: true,
    fetch: (path, options) => new Promise(resolve => {
      requests.push({ path, ...options, data: JSON.parse(options.body), resolve });
    }),
  });
  page.edit(0, 'a');
  page.edit(0, 'a question');
  page.reply(0, 'an answer', 'addressed');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/feedback');
  assert.equal(requests[0].headers['X-Report-Token'], service.token);
  requests[0].resolve(response(requests[0].data, 'v1'));
  await saved();
  assert.equal(requests[1].headers['If-Match'], 'v1');
  assert.equal(requests[1].data.notes[0].text, 'a question');
  assert.equal(requests[1].data.notes[0].replies[0].state, 'addressed');
  requests[1].resolve(response(requests[1].data, 'v2'));
  await saved();
  assert.match(page.status(), /Saved to the local feedback file/);
});

test('a stale file version keeps a competing draft separate and saves unrelated notes', async () => {
  const latest = { ...service.data, notes: [
    { anchor: 'x', label: 'x', revision: 'a'.repeat(64), text: 'other reviewer', replies: [agentReply] },
  ] };
  let file;
  const page = report(new Map(), {
    service, fetch: async (_, { body, headers }) => {
      if (headers['If-Match'] === 'initial') return response(latest, 'v1', 409);
      file = JSON.parse(body);
      return response(file, 'v2');
    },
  });
  page.edit(0, 'my draft');
  page.edit(1, 'unrelated');
  await saved();
  assert.equal(file.notes.find(note => note.anchor === 'x').text, 'other reviewer');
  assert.equal(file.notes.find(note => note.anchor === 'y').text, 'unrelated');
  assert.equal(page.value(0), 'my draft');
  assert.match(page.status(), /Conflicting edits/);
});

test('an interrupted save can be retried without losing an imported reply', async () => {
  let online = false;
  const page = report(new Map(), {
    service, fetch: async (_, { body }) => {
      if (!online) throw new Error('offline');
      return response(JSON.parse(body), 'v1');
    },
  });
  await page.importNotes({ ...service.data, notes: [
    { anchor: 'x', label: 'x', revision: 'a'.repeat(64), text: 'why?', replies: [agentReply] },
  ] });
  assert.match(page.status(), /File save failed/);
  online = true;
  await page.retry();
  assert.match(page.status(), /Saved to the local feedback file/);
  assert.equal(page.history(0).children[0].textContent, 'Needs context');
});

const firstNote = { anchor: 'x', label: 'x', revision: 'a'.repeat(64), text: 'question', replies: [] };
const secondNote = { ...firstNote, anchor: 'y', label: 'y', text: 'unrelated addition' };
const imported = { ...service.data, notes: [secondNote, { ...firstNote, replies: [agentReply] }] };

for (const [change, latest] of [
  ['a conflicting reply', [{ ...firstNote, replies: [{ ...agentReply, text: 'different answer' }] }]],
  ['a deletion', []],
]) {
  test('an import is rejected as a whole after ' + change + ' in another tab', async () => {
    const requests = [];
    const page = report(new Map(), {
      service: { ...service, data: { ...service.data, notes: [firstNote] } },
      fetch: async (_, { body }) => {
        requests.push(JSON.parse(body));
        return response({ ...service.data, notes: latest }, 'v1', 409);
      },
    });
    await page.importNotes(imported);
    assert.match(page.status(), /Import conflicts/);
    assert.equal(requests.length, 1);
    assert.equal(page.value(1), '');
    assert.equal(page.value(0), latest[0]?.text ?? '');
  });
}

for (const competing of [false, true]) {
  test('a lost save response ' + (competing ? 'still protects a competing edit' : 'allows continued typing'), async () => {
    let file;
    let posts = 0;
    const page = report(new Map(), {
      service, fetch: async (_, { method, body, headers }) => {
        if (method === 'GET') return response(file, 'v1');
        if (++posts === 1) {
          file = JSON.parse(body);
          throw new Error('connection lost after commit');
        }
        if (headers['If-Match'] === 'initial') return response(file, 'v1', 409);
        file = JSON.parse(body);
        return response(file, 'v2');
      },
    });
    page.edit(0, 'partial');
    await saved();
    assert.match(page.status(), /File save failed/);
    if (competing) file.notes[0].text = 'another person';
    page.edit(0, 'complete');
    await saved();
    assert.equal(page.value(0), 'complete');
    assert.equal(file.notes[0].text, competing ? 'another person' : 'complete');
    assert.match(page.status(), competing ? /Conflicting edits/ : /Saved to the local feedback file/);
  });
}

test('a concurrent unrelated change is preserved while retrying the full import', async () => {
  const third = { ...firstNote, anchor: 'z' };
  let file;
  const page = report(new Map(), {
    service, fetch: async (_, { body, headers }) => {
      if (headers['If-Match'] === 'initial') return response({ ...service.data, notes: [third] }, 'v1', 409);
      file = JSON.parse(body);
      return response(file, 'v2');
    },
  });
  await page.importNotes(imported);
  assert.deepEqual(file.notes.map(note => note.anchor).sort(), ['x', 'y', 'z']);
  assert.equal(page.history(0).children[0].textContent, 'Needs context');
});

test('manual HTTPS spelling survives an unrelated save without rewriting reply history', async () => {
  const manual = { ...agentReply, link: 'https://example.org' };
  let file;
  const page = report(new Map(), {
    service: { ...service, data: { ...service.data, notes: [{ ...firstNote, replies: [manual] }] } },
    fetch: async (_, { body }) => {
      file = JSON.parse(body);
      return response(file, 'v1');
    },
  });
  page.edit(1, 'a new note');
  await saved();
  assert.deepEqual(file.notes.find(note => note.anchor === 'x').replies, [manual]);
});

test('an import waits for an outstanding save and uses its acknowledged version', async () => {
  const requests = [];
  const page = report(new Map(), {
    service, fetch: (_, { headers, body }) => new Promise(resolve => {
      requests.push({ version: headers['If-Match'], data: JSON.parse(body), resolve });
    }),
  });
  page.edit(0, firstNote.text);
  const pending = page.importNotes(imported);
  await saved();
  assert.equal(requests.length, 1);
  assert.equal(page.value(1), '');
  requests[0].resolve(response(requests[0].data, 'v1'));
  await saved();
  assert.equal(requests[1].version, 'v1');
  assert.equal(requests[1].data.notes.length, 2);
  assert.equal(page.value(1), '');
  requests[1].resolve(response(requests[1].data, 'v2'));
  await pending;
  assert.equal(page.value(1), secondNote.text);
});
