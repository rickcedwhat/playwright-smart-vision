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
  const dirty = new Set();

  function load(payload) {
    if (payload?.schemaVersion !== 2 || payload.reportId !== reportId || !Array.isArray(payload.notes)) {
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
      incoming.set(key, {
        anchor: note.anchor, revision: note.revision, label: note.label, text: note.text,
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
      const note = { anchor, revision: 'legacy', label: anchor, text };
      historical.set(keyOf(note), note);
    }
    return historical;
  }

  function payload() {
    return { schemaVersion: 2, reportId, reportRevision, notes: [...notes.values()].map(note => ({
      ...note,
      status: active.has(keyOf(note)) ? 'current' : 'stale',
    })) };
  }

  function syncSaved() {
    const saved = localStorage.getItem(storageKey);
    const stored = saved ? load(JSON.parse(saved)) : new Map();
    for (const key of notes.keys()) {
      if (!dirty.has(key)) notes.delete(key);
    }
    for (const [key, note] of stored) {
      if (!dirty.has(key)) notes.set(key, note);
    }
  }

  function saveWarning() {
    status.textContent = 'Could not save notes in this browser. Export your notes before leaving.';
  }

  function persist() {
    try {
      syncSaved();
      localStorage.setItem(storageKey, JSON.stringify(payload()));
      dirty.clear();
      status.textContent = 'Saved in this browser.';
    } catch {
      saveWarning();
    }
  }

  function showArchive() {
    list.replaceChildren();
    for (const note of notes.values()) {
      if (active.has(keyOf(note))) continue;
      const entry = document.createElement('p');
      const label = document.createElement('strong');
      label.textContent = note.label;
      const text = document.createElement('span');
      text.textContent = note.text;
      entry.append(label, document.createElement('br'), text);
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
      notes.set(key, note);
      dirty.add(key);
    }
    if (dirty.size) persist();
  } catch {
    status.textContent = 'Saved notes could not be read. Export new notes before leaving.';
  }

  function refreshEditors() {
    for (const editor of editors) {
      const key = keyOf({ anchor: editor.dataset.trial, revision: editor.dataset.revision });
      const text = notes.get(key)?.text ?? '';
      if (editor.value !== text) editor.value = text;
      if (editor.value) editor.closest('details').open = true;
    }
    showArchive();
  }

  for (const editor of editors) {
    editor.addEventListener('input', () => {
      const note = {
        anchor: editor.dataset.trial, revision: editor.dataset.revision,
        label: editor.dataset.label, text: editor.value,
      };
      const key = keyOf(note);
      if (note.text.trim()) notes.set(key, note);
      else notes.delete(key);
      dirty.add(key);
      persist();
    });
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
      syncSaved();
      for (const [key, note] of incoming) {
        if (notes.has(key) && notes.get(key).text !== note.text) {
          throw new Error('Import contains a different note for the same evidence. Existing notes were kept.');
        }
      }
      for (const [key, note] of incoming) {
        notes.set(key, note);
        dirty.add(key);
      }
      refreshEditors();
      persist();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Notes could not be imported.';
    }
  });
})();
