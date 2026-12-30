(() => {
  const { reportId, reportRevision } = document.querySelector('main').dataset;
  // Only serve-report.py injects a snapshot. Standalone reports never make a request.
  const bootstrap = document.querySelector('main').dataset.localFeedback;
  const service = bootstrap && location.protocol === 'http:' && location.hostname === '127.0.0.1'
    ? JSON.parse(bootstrap) : null;
  const storageKey = 'psv-review-notes:' + reportId;
  const legacyKey = 'psv-harbor-notes:' + location.pathname;
  const editors = [...document.querySelectorAll('textarea[data-revision]')];
  const archive = document.getElementById('previous-notes');
  const list = document.getElementById('previous-note-list');
  const status = document.getElementById('notes-status');
  const keyOf = note => JSON.stringify([note.anchor, note.revision]);
  const active = new Set(editors.map(editor => keyOf({
    anchor: editor.dataset.trial, revision: editor.dataset.revision,
  })));
  const notes = new Map();
  const dirty = new Map();

  // Keep the last saved version while retrying failed writes or working across tabs.
  function markDirty(key, baseline = notes) {
    if (!dirty.has(key)) dirty.set(key, JSON.stringify(baseline.get(key)));
  }

  const states = new Map([['open', 'Open'], ['needs-context', 'Needs context'], ['addressed', 'Addressed']]);

  function readReply(reply) {
    if (!['agent', 'reviewer'].includes(reply?.author) || !states.has(reply.state) ||
        typeof reply.text !== 'string' || !reply.text.trim()) {
      throw new Error('Each reply needs an author, a review state and text.');
    }
    const result = { author: reply.author, state: reply.state, text: reply.text };
    if (reply.link !== undefined) {
      const url = typeof reply.link === 'string' && URL.canParse(reply.link) && new URL(reply.link);
      if (!url || url.protocol !== 'https:' || url.username || url.password) {
        throw new Error('Reply links must be HTTPS URLs without credentials.');
      }
      // Keep the validated spelling so existing sidecar history stays identical.
      result.link = reply.link;
    }
    return result;
  }

  function load(payload) {
    if (![2, 3].includes(payload?.schemaVersion) || payload.reportId !== reportId || !Array.isArray(payload.notes)) {
      throw new Error('This notes file does not belong to this report or uses an unsupported format.');
    }
    const incoming = new Map();
    for (const note of payload.notes) {
      if (typeof note?.anchor !== 'string' || !note.anchor.trim() ||
          typeof note.revision !== 'string' || !/^(?:[a-f0-9]{64}|legacy)$/.test(note.revision) ||
          typeof note.label !== 'string' || typeof note.text !== 'string' || !note.text.trim()) {
        throw new Error('The notes file contains an invalid note.');
      }
      const key = keyOf(note);
      if (incoming.has(key)) throw new Error('The notes file contains duplicate notes.');
      const replies = payload.schemaVersion === 2 && note.replies === undefined ? [] : note.replies;
      if (!Array.isArray(replies)) throw new Error('Missing or invalid reply history.');
      incoming.set(key, {
        anchor: note.anchor, revision: note.revision, label: note.label, text: note.text,
        replies: replies.map(readReply),
      });
    }
    return incoming;
  }

  function legacyNotes(values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      throw new Error('The old notes file has an invalid format.');
    }
    const historical = new Map();
    for (const [anchor, text] of Object.entries(values)) {
      if (typeof text !== 'string' || !text.trim()) continue;
      if (!anchor.trim()) throw new Error('The old notes file contains an empty anchor.');
      const note = { anchor, revision: 'legacy', label: anchor, text, replies: [] };
      historical.set(keyOf(note), note);
    }
    return historical;
  }

  function payload(source = notes) {
    return { schemaVersion: 3, reportId, reportRevision, notes: [...source.values()].map(note => ({
      ...note,
      status: active.has(keyOf(note)) ? 'current' : 'stale',
    })) };
  }

  function readSaved() {
    if (service) return load(service.data);
    const saved = localStorage.getItem(storageKey);
    return saved ? load(JSON.parse(saved)) : new Map();
  }

  function syncSaved(stored = readSaved()) {
    for (const key of notes.keys()) {
      if (!dirty.has(key)) notes.delete(key);
    }
    for (const [key, note] of stored) {
      if (!dirty.has(key)) notes.set(key, note);
    }
    return stored;
  }

  function saveWarning() {
    status.textContent = 'Could not save notes in this browser. Export your notes before leaving.';
  }

  // All tabs for this report must read, validate and publish under the same
  // exclusive lock. Never fall back to an unlocked read-modify-write.
  async function withStorage(operation) {
    let started = false;
    const run = locked => {
      started = true;
      let stored;
      try { stored = readSaved(); } catch (error) {
        // A blocked browser can still exchange notes in memory. A malformed
        // stored report must never be overwritten.
        if (error.name !== 'SecurityError') throw error;
      }
      operation(stored, locked && !!stored);
    };
    try {
      await navigator.locks.request(storageKey, () => run(true));
    } catch (error) {
      if (started) throw error;
      run(false);
    }
  }

  function conflicts(key, saved, local) {
    const current = JSON.stringify(saved);
    return dirty.get(key) !== current && JSON.stringify(local) !== current;
  }

  function savedStatus() {
    status.textContent = dirty.size
      ? 'Another page changed a note. Export your unsaved version before reloading.'
      : 'Saved in this browser.';
  }

  function importAdditions(incoming, stored) {
    const additions = new Map();
    for (const [key, note] of incoming) {
      const saved = stored?.get(key);
      const local = notes.get(key);
      // A local fork must not hide a conflicting saved discussion, even
      // when the import is a valid continuation of the local version.
      if (dirty.has(key) && (service || !local || (stored && conflicts(key, saved, local)))) {
        throw new Error('Import conflicts with an unsaved edit. Existing notes were kept.');
      }
      // With an unchanged storage baseline, the local edit is the version
      // the reviewer exported. Compare the reply to that conversation.
      const existing = dirty.has(key) || !stored ? local : saved;
      if (existing) {
        const shared = Math.min(existing.replies.length, note.replies.length);
        if (existing.text !== note.text ||
            JSON.stringify(existing.replies.slice(0, shared)) !== JSON.stringify(note.replies.slice(0, shared))) {
          throw new Error('Import conflicts with an existing note or reply. Existing notes were kept.');
        }
        if (existing.replies.length >= note.replies.length) continue;
      }
      additions.set(key, note);
    }
    return additions;
  }

  async function readFile() {
    const response = await fetch('/feedback', {
      method: 'GET', mode: 'same-origin', credentials: 'omit', redirect: 'error',
      signal: AbortSignal.timeout(10000), headers: { 'X-Report-Token': service.token },
    });
    if (!response.ok) throw new Error();
    return response.json();
  }

  function acceptSnapshot({ version, data }, sent) {
    const latest = load(data);
    service.version = version;
    service.data = data;
    for (const [key, value] of sent) {
      // A lost response doesn't tell us whether the file changed. Only
      // acknowledge an exact match, including a deletion, on the next read.
      if (JSON.stringify(latest.get(key)) !== value) continue;
      if (JSON.stringify(notes.get(key)) === value) dirty.delete(key);
      else dirty.set(key, value);
    }
    syncSaved(latest);
    refreshEditors();
  }

  // Serialize sidecar writes. If a tab or a local editor changed the file,
  // rebase only independent conversations on the latest validated snapshot.
  let writing;
  let unconfirmed;
  async function saveFile(incoming = null) {
    // Let an import start from the acknowledged version. Edits made during
    // the import stay dirty and are saved separately after the transaction.
    const expected = incoming && [...incoming.keys()].filter(key => notes.has(key));
    if (incoming) {
      while (writing) await writing;
    } else if (writing) return;
    writing = flushFile(incoming, expected).finally(() => { writing = null; });
    await writing;
  }

  async function flushFile(incoming, expected) {
    let importError;
    status.textContent = 'Saving to the local feedback file…';
    try {
      if (unconfirmed) {
        acceptSnapshot(await readFile(), unconfirmed);
        unconfirmed = null;
      }
      let retries = 0;
      while (incoming || dirty.size) {
        const stored = readSaved();
        const sent = new Map();
        if (incoming) {
          // Never put imports in the ordinary per-note autosave queue.
          // Revalidate the complete file on every version conflict.
          try {
            if (expected.some(key => !stored.has(key))) {
              throw new Error('Import conflicts with a deleted note. Existing notes were kept.');
            }
            const additions = importAdditions(incoming, stored);
            for (const [key, note] of additions) stored.set(key, note);
          } catch (error) {
            importError = error.message;
            incoming = null;
            continue;
          }
        } else {
          for (const key of dirty.keys()) {
            const local = notes.get(key);
            if (conflicts(key, stored.get(key), local)) continue;
            sent.set(key, JSON.stringify(local));
            if (local) stored.set(key, local);
            else stored.delete(key);
          }
          if (!sent.size) break;
        }
        // Keep the exact submitted values until we have a response, even
        // if more input arrives while this request is in flight.
        unconfirmed = sent.size ? sent : null;
        const response = await fetch('/feedback', {
          method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
          signal: AbortSignal.timeout(10000),
          headers: { 'Content-Type': 'application/json', 'X-Report-Token': service.token, 'If-Match': service.version },
          body: JSON.stringify(payload(stored)),
        });
        if (!response.ok) unconfirmed = null;
        if (response.status === 412 || response.status === 403) {
          status.textContent = 'Report or server changed. Export your unsaved notes before reloading.';
          return;
        }
        if (!response.ok && (response.status !== 409 || ++retries > 3)) throw new Error();
        acceptSnapshot(await response.json(), response.ok ? sent : []);
        unconfirmed = null;
        if (response.ok) {
          incoming = null;
          retries = 0;
        }
      }
      if (importError) {
        status.textContent = importError;
        return;
      }
      status.textContent = dirty.size
        ? 'Conflicting edits. Export your unsaved notes before reloading.'
        : 'Saved to the local feedback file. No agent was notified.';
    } catch {
      status.textContent = 'File save failed. Retry or export your notes before leaving. ';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Retry local save';
      retry.addEventListener('click', () => saveFile(incoming));
      status.append(retry);
    }
  }

  function persist() {
    if (service) return saveFile();
    status.textContent = 'Saving in this browser…';
    withStorage((stored, writable) => {
      if (!writable) return saveWarning();
      // Merge only safe edits into the latest disk copy. Keep conflicting drafts
      // in memory for export without overwriting the other tab's version.
      const accepted = [];
      for (const key of dirty.keys()) {
        const local = notes.get(key);
        if (conflicts(key, stored.get(key), local)) continue;
        if (local) stored.set(key, local);
        else stored.delete(key);
        accepted.push(key);
      }
      if (accepted.length) localStorage.setItem(storageKey, JSON.stringify(payload(stored)));
      for (const key of accepted) dirty.delete(key);
      savedStatus();
    }).catch(saveWarning);
  }

  function renderHistory(container, note) {
    container.replaceChildren();
    if (!note) return;
    const heading = document.createElement('strong');
    heading.textContent = states.get(note.replies.at(-1)?.state ?? 'open');
    container.append(heading);
    for (const reply of note.replies) {
      const entry = document.createElement('p');
      const author = document.createElement('strong');
      author.textContent = (reply.author === 'agent' ? 'Agent' : 'Reviewer') + ' · ' + states.get(reply.state);
      const text = document.createElement('span');
      text.textContent = reply.text;
      entry.append(author, document.createElement('br'), text);
      if (reply.link) {
        const link = document.createElement('a');
        link.href = reply.link;
        link.textContent = reply.link;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        entry.append(document.createElement('br'), link);
      }
      container.append(entry);
    }
  }

  function showArchive() {
    list.replaceChildren();
    for (const note of notes.values()) {
      if (active.has(keyOf(note))) continue;
      const entry = document.createElement('div');
      const label = document.createElement('strong');
      label.textContent = note.label;
      const text = document.createElement('span');
      text.textContent = note.text;
      const history = document.createElement('div');
      renderHistory(history, note);
      entry.append(label, document.createElement('br'), text, history);
      list.append(entry);
    }
    archive.hidden = !list.childElementCount;
  }

  if (service) {
    syncSaved();
    status.textContent = 'Notes save to the local feedback file. No agent is notified.';
    status.className = 'file-status';
    document.body.prepend(status);
  } else try {
    syncSaved();
    // Older notes lack a fingerprint. Preserve them for review without guessing a revision.
    const oldNotes = JSON.parse(localStorage.getItem(legacyKey) || '{}');
    for (const [key, note] of legacyNotes(oldNotes)) {
      if (notes.has(key)) continue;
      markDirty(key);
      notes.set(key, note);
    }
    if (dirty.size) persist();
  } catch {
    status.textContent = 'Saved notes could not be read. Export new notes before leaving.';
  }

  const threads = editors.map(editor => {
    const { trial: anchor, revision, label } = editor.dataset;
    const key = keyOf({ anchor, revision });
    const panel = document.createElement('div');
    panel.className = 'review-thread';
    const history = document.createElement('div');
    const form = document.createElement('form');
    const draft = document.createElement('textarea');
    draft.placeholder = 'Add context or explain the status change';
    draft.rows = 2;
    draft.setAttribute('aria-label', 'Reviewer reply');
    draft.required = true;
    const state = document.createElement('select');
    state.setAttribute('aria-label', 'Review status');
    for (const [value, title] of states) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = title;
      state.append(option);
    }
    const submit = document.createElement('button');
    submit.textContent = 'Save reply locally';
    const warning = document.createElement('p');
    warning.setAttribute('role', 'alert');
    const reuse = document.createElement('button');
    reuse.type = 'button';
    reuse.textContent = 'Use draft for updated note';
    const discard = document.createElement('button');
    discard.type = 'button';
    discard.textContent = 'Discard draft';
    form.append(draft, state, submit, warning, reuse, discard);
    panel.append(history, form);
    editor.closest('details').append(panel);

    // Anchor a reply (including a status chosen before typing) to the
    // conversation the reviewer actually saw, not just its evidence key.
    let displayed;
    let draftBase;
    let initialState;
    const discussionState = () => notes.get(key)?.replies.at(-1)?.state ?? 'open';
    function updateDraft() {
      const stale = draftBase !== undefined && draftBase !== displayed;
      panel.hidden = !displayed && !stale;
      submit.disabled = !displayed || stale;
      warning.hidden = discard.hidden = !stale;
      reuse.hidden = !stale || !displayed;
      warning.textContent = !stale ? '' : displayed
        ? 'This discussion changed. Check the updated note and replies before using your draft.'
        : 'This note was removed. Copy your draft before leaving.';
    }

    function beginDraft() {
      // Clearing the text cancels the draft unless the reviewer also chose
      // a different status. Compare to the status shown before drafting.
      if (!draft.value.trim() && state.value === initialState) {
        draftBase = undefined;
        refresh();
        return;
      }
      draftBase ??= displayed;
      updateDraft();
    }
    draft.addEventListener('input', beginDraft);
    state.addEventListener('change', beginDraft);
    reuse.addEventListener('click', () => {
      draftBase = displayed;
      initialState = discussionState();
      updateDraft();
    });
    discard.addEventListener('click', () => {
      draft.value = '';
      draftBase = undefined;
      refresh();
    });

    function refresh() {
      const note = notes.get(key);
      const text = note?.text ?? '';
      if (editor.value !== text) editor.value = text;
      editor.readOnly = Boolean(note?.replies.length);
      if (note) editor.closest('details').open = true;
      displayed = JSON.stringify(note);
      if (draftBase === undefined) {
        initialState = discussionState();
        state.value = initialState;
      }
      updateDraft();
      renderHistory(history, note);
    }

    editor.addEventListener('input', () => {
      if (editor.readOnly || notes.get(key)?.replies.length) return refresh();
      markDirty(key);
      if (editor.value.trim()) notes.set(key, { anchor, revision, label, text: editor.value, replies: [] });
      else notes.delete(key);
      persist();
      refresh();
    });

    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!draft.value.trim()) return;
      beginDraft();
      // Storage events can arrive after the click. Recheck before attaching.
      try { syncSaved(); } catch { saveWarning(); }
      refreshEditors();
      const note = notes.get(key);
      if (!note || submit.disabled) return;
      markDirty(key);
      note.replies.push({ author: 'reviewer', state: state.value, text: draft.value });
      draft.value = '';
      draftBase = undefined;
      persist();
      refresh();
    });
    return { refresh, draft };
  });

  window.addEventListener('beforeunload', event => {
    if (dirty.size || threads.some(thread => thread.draft.value)) {
      event.preventDefault();
      event.returnValue = true;
    }
  });

  function refreshEditors() {
    for (const thread of threads) thread.refresh();
    showArchive();
  }
  refreshEditors();
  window.addEventListener('storage', event => {
    if (service || event.key !== storageKey) return;
    try {
      syncSaved();
      refreshEditors();
    } catch {
      saveWarning();
    }
  });

  document.getElementById('export').addEventListener('click', async () => {
    let exported = notes;
    if (service) {
      // Overlay drafts from the moment of the click without changing the
      // version or dirty baselines used by any concurrent autosave.
      const drafts = new Map([...dirty.keys()].map(key => [key, notes.get(key)]));
      try {
        exported = load((await readFile()).data);
        for (const [key, note] of drafts) {
          if (note) exported.set(key, note);
          else exported.delete(key);
        }
      } catch {
        status.append(' Could not refresh the file. Exported this tab’s copy only.');
      }
    } else {
      try {
        syncSaved();
      } catch {
        saveWarning();
      }
      refreshEditors();
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload(exported), null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'review-notes.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  const input = document.getElementById('notes-file');
  document.getElementById('import').addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    try {
      const imported = JSON.parse(await file.text());
      const incoming = imported?.schemaVersion === 1 && imported.job === location.pathname
        ? legacyNotes(imported.notes)
        : load(imported);
      if (service) return await saveFile(incoming);
      await withStorage((stored, writable) => {
        const additions = importAdditions(incoming, stored);
        // Publish the entire import before changing the editors. Ordinary
        // autosaves can retry unrelated dirty notes independently.
        if (writable) {
          for (const [key, note] of additions) stored.set(key, note);
          try {
            if (additions.size) localStorage.setItem(storageKey, JSON.stringify(payload(stored)));
          } catch {
            throw new Error('Could not save the import in this browser. No notes were imported.');
          }
          for (const key of additions.keys()) dirty.delete(key);
          syncSaved(stored);
          savedStatus();
        } else {
          for (const [key, note] of additions) {
            // The latest validated snapshot can be ahead of the displayed note.
            markDirty(key, stored ?? notes);
            notes.set(key, note);
          }
          saveWarning();
        }
        refreshEditors();
      });
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Notes could not be imported.';
    }
  });
})();
