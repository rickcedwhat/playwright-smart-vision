(() => {
  const { reportId, reportRevision } = document.querySelector('main').dataset;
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
  function markDirty(key) {
    if (!dirty.has(key)) dirty.set(key, JSON.stringify(notes.get(key)));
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
      result.link = url.href;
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
    const saved = localStorage.getItem(storageKey);
    return saved ? load(JSON.parse(saved)) : new Map();
  }

  function syncSaved() {
    const stored = readSaved();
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

  function persist() {
    try {
      // Merge only safe edits into the latest disk copy. Keep conflicting drafts
      // in memory for export without overwriting the other tab's version.
      const stored = readSaved();
      const accepted = [];
      for (const [key, previous] of dirty) {
        const saved = JSON.stringify(stored.get(key));
        const local = notes.get(key);
        if (previous !== saved && JSON.stringify(local) !== saved) continue;
        if (local) stored.set(key, local);
        else stored.delete(key);
        accepted.push(key);
      }
      if (accepted.length) localStorage.setItem(storageKey, JSON.stringify(payload(stored)));
      for (const key of accepted) dirty.delete(key);
      status.textContent = dirty.size
        ? 'Another page changed a note. Export your unsaved version before reloading.'
        : 'Saved in this browser.';
    } catch {
      saveWarning();
    }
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

  try {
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
      draftBase ??= displayed;
      updateDraft();
    }
    draft.addEventListener('input', beginDraft);
    state.addEventListener('change', beginDraft);
    reuse.addEventListener('click', () => {
      draftBase = displayed;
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
      if (draftBase === undefined) state.value = note?.replies.at(-1)?.state ?? 'open';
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
    if (event.key !== storageKey) return;
    try {
      syncSaved();
      refreshEditors();
    } catch {
      saveWarning();
    }
  });

  document.getElementById('export').addEventListener('click', () => {
    try {
      syncSaved();
    } catch {
      saveWarning();
    }
    refreshEditors();
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload(), null, 2)], { type: 'application/json' }));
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
      // With storage disabled the page can still exchange notes in memory.
      try { syncSaved(); } catch { saveWarning(); }
      for (const [key, note] of incoming) {
        const existing = notes.get(key);
        if (!existing) continue;
        // Only accept a continuation of the same conversation. Never overwrite a fork.
        const shared = Math.min(existing.replies.length, note.replies.length);
        if (existing.text !== note.text ||
            JSON.stringify(existing.replies.slice(0, shared)) !== JSON.stringify(note.replies.slice(0, shared))) {
          throw new Error('Import conflicts with an existing note or reply. Existing notes were kept.');
        }
        if (existing.replies.length >= note.replies.length) incoming.delete(key);
      }
      for (const [key, note] of incoming) {
        markDirty(key);
        notes.set(key, note);
      }
      refreshEditors();
      persist();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Notes could not be imported.';
    }
  });
})();
