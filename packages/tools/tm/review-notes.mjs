import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { appearanceSnapshot } from '../generate.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const idPattern = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const conflict = () => { throw new Error('The note or selection changed. Reopen it before saving.'); };

function directory(root, name, create = false) {
  if (typeof name !== 'string' || !/^[\w.-]+$/.test(name) || name.startsWith('.') || name.includes('..')) throw new Error('Invalid review path.');
  const dir = path.join(root, name);
  if (create && !fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Expected a local directory without symlinks.');
  return dir;
}

function reviews(root, create = false) {
  // Keep private evidence outside both workspace roots, even for an older
  // Hub serving the same library. Resolve aliases to share one writer lock.
  const library = fs.realpathSync(root);
  if (path.dirname(library) === library) throw new Error('Reviews require a non-root library directory.');
  const dir = path.join(path.dirname(library), '.' + path.basename(library) + '-reviews');
  if (create) {
    try { fs.mkdirSync(dir, { mode: 0o700 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Unsafe review directory.');
  if (create) {
    try { fs.writeFileSync(path.join(dir, '.gitignore'), '*\n', { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  return dir;
}

function read(dir, name, limit = 1024 * 1024) {
  const file = path.join(dir, name);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit) throw new Error('Invalid or oversized review file.');
  return fs.readFileSync(file);
}

function crop(base, file) {
  const parts = file.split('/');
  const name = parts.pop();
  if (parts[0] !== 'templates' || !/^[\w-][\w.-]*\.png$/i.test(name)) throw new Error('Invalid template path.');
  return read(parts.reduce((dir, part) => directory(dir, part), base), name, 64 * 1024 * 1024);
}

function selection(root, note, copy) {
  const base = directory(root, note.screen);
  let groups;
  if (note.revision) {
    const snapshot = appearanceSnapshot(base);
    if (snapshot.revision !== note.revision) conflict();
    groups = snapshot.groups;
  } else {
    const index = read(base, 'index.json', 16 * 1024 * 1024);
    if (digest(index) !== note.indexSha256) conflict();
    groups = JSON.parse(index).elements.flatMap(el =>
      Object.entries(el.variants ?? { '': el }).map(([state, image]) => ({
        element: el.name, state, files: [image.filename], capture: el.capture, boxIds: el.boxIds,
      })));
  }
  const seen = new Map();
  const items = note.items.map(item => {
    const group = groups.find(g => g.element === item.element && g.state === (item.variant ?? '') &&
      g.files.some(file => 'templates/' + file === item.file));
    if (!group || !hashPattern.test(item.sha256)) conflict();
    if (!seen.has(item.file)) {
      const bytes = crop(base, item.file);
      if (digest(bytes) !== item.sha256) conflict();
      copy?.(item.sha256, bytes);
      seen.set(item.file, item.sha256);
    }
    if (seen.get(item.file) !== item.sha256) conflict();
    return { element: group.element, variant: group.state || undefined, capture: group.capture,
      boxIds: group.boxIds, file: item.file, sha256: item.sha256 };
  });
  return items;
}

function stored(dir, id) {
  if (!idPattern.test(id)) throw new Error('Invalid note ID.');
  const folder = directory(dir, id);
  const bytes = read(folder, 'note.json');
  const note = JSON.parse(bytes);
  if (note.id !== id || typeof note.note !== 'string' || typeof note.screen !== 'string' ||
      !Array.isArray(note.items) || !note.items.length || !note.items.every(item =>
        typeof item.file === 'string' && typeof item.element === 'string' && hashPattern.test(item.sha256))) {
    throw new Error('Invalid saved note.');
  }
  return { note, token: digest(bytes), path: path.join(folder, 'note.json') };
}

export function listNotes(root, countOnly = false) {
  let dir;
  try { dir = reviews(root); }
  catch (error) { if (error.code === 'ENOENT') return countOnly ? 0 : []; throw error; }
  const ids = fs.readdirSync(dir).filter(id => idPattern.test(id));
  if (countOnly) return ids.length;
  return ids.map(id => {
    let saved;
    try { saved = stored(dir, id); }
    catch { return { id, unreadable: true }; }
    let changed = false;
    try { selection(root, saved.note); } catch { changed = true; }
    return { ...saved, changed };
  }).sort((a, b) => String(b.note?.updatedAt ?? '').localeCompare(String(a.note?.updatedAt ?? '')));
}

export function originalCrop(root, id, hash) {
  if (!idPattern.test(id) || !hashPattern.test(hash)) throw new Error('Invalid preview.');
  const bytes = read(directory(reviews(root), id), hash + '.png', 64 * 1024 * 1024);
  if (digest(bytes) !== hash) throw new Error('Stored preview changed.');
  return bytes;
}

export function saveNote(root, { id, token, draft }) {
  if (typeof id !== 'string' || !idPattern.test(id) || typeof draft?.note !== 'string' || !draft.note.trim() || draft.note.length > 16000) {
    throw new Error('Enter a review note of up to 16,000 characters.');
  }
  if (!token && draft.items?.length > 500) throw new Error('Select at most 500 templates per note.');
  const dir = reviews(root, true);
  // Atomic acquisition across Hub/CLI processes, including the token read.
  const lock = path.join(dir, '.' + id + '.lock');
  try { fs.mkdirSync(lock, { mode: 0o700 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another writer is saving this note. Retry after it finishes.');
    throw error;
  }
  try { return writeNote(root, dir, id, token, draft); }
  finally { fs.rmdirSync(lock); }
}

function writeNote(root, dir, id, token, draft) {
  const now = new Date().toISOString();
  if (token) {
    const saved = stored(dir, id);
    if (saved.token !== token) conflict();
    const updated = { ...saved.note, note: draft.note.trim(), updatedAt: now };
    const temp = path.join(dir, '.' + randomUUID());
    try {
      fs.writeFileSync(temp, JSON.stringify(updated, null, 2), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, saved.path);
    } finally { fs.rmSync(temp, { force: true }); }
  } else {
    if (!Array.isArray(draft.items) || !draft.items.length || fs.existsSync(path.join(dir, id))) conflict();
    const temp = fs.mkdtempSync(path.join(dir, '.draft-'));
    try {
      const items = selection(root, draft, (hash, bytes) => {
        const target = path.join(temp, hash + '.png');
        if (!fs.existsSync(target)) fs.writeFileSync(target, bytes, { mode: 0o600, flag: 'wx' });
      });
      const note = { format: 'smart-vision-review/v1', id, screen: draft.screen, openedAt: draft.openedAt,
        updatedAt: now, revision: draft.revision, indexSha256: draft.indexSha256, note: draft.note.trim(), items };
      fs.writeFileSync(path.join(temp, 'note.json'), JSON.stringify(note, null, 2), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, path.join(dir, id));
    } catch (error) {
      fs.rmSync(temp, { recursive: true, force: true });
      throw error;
    }
  }
  return stored(dir, id);
}
