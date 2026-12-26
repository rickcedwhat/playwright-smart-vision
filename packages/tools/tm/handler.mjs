import { listNotes, originalCrop, saveNote } from './review-notes.mjs';
import { appearances, editAppearance } from '../generate.mjs';
import { archiveScreen, moveScreenElement, previewElementMove, previewScreenDeletion } from './screen-library.mjs';
/**
 * Template Manager — Local screen authoring and management.
 * Mounted under /template-manager on the main tools server (port 2020).
 */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { configure } from '@rickcedwhat/playwright-smart-vision/configure';
import { suggestElements, captureDirectory, saveScreenCapture, applyScreen, detectScreen, writeBoxes, writeScreenCatalog, patchElementOptions, patchPartOptions, kebab, screenCatalogKey, validateScreenAuthoring } from '@rickcedwhat/playwright-smart-vision/author';
import { VisionUtil, ensureCvReady, getCv } from '@rickcedwhat/playwright-smart-vision/utils/vision';

export const TM_V2_BASE = '/template-manager';

const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url));
const HTML_FILE = path.join(TOOLS_DIR, 'index.html');
const SETTINGS_DIR = path.resolve(expandHomeDir(process.env.SMART_VISION_HOME) || path.join(os.homedir(), '.smart-vision'));
const SETTINGS_FILE = path.join(SETTINGS_DIR, 'tm.json');
const CHARSETS_FILE = path.join(SETTINGS_DIR, 'charsets.json');
const DEFAULTS_FILE = path.join(SETTINGS_DIR, 'defaults.json');

function expandHomeDir(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (value === '~') return os.homedir();
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

/** Screens root: SMART_VISION_SCREENS, else ~/.smart-vision/screens. */
function resolveScreensRoot() {
  const fromEnv = expandHomeDir(process.env.SMART_VISION_SCREENS);
  if (fromEnv) return path.resolve(fromEnv);
  return path.join(SETTINGS_DIR, 'screens');
}

const CACHE_DIR = resolveScreensRoot();
const RECORDINGS_DIR = path.join(path.dirname(CACHE_DIR), 'recordings');
const WORKSPACE_ROOTS = {
  screens: CACHE_DIR,
  recordings: RECORDINGS_DIR,
};

function readDefaults() {
  try {
    const raw = JSON.parse(fs.readFileSync(DEFAULTS_FILE, 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}

function readSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function writeSettings(next) {
  fs.mkdirSync(SETTINGS_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, `${JSON.stringify(next, null, 2)}\n`);
}

function assertScreenName(name) {
  if (typeof name !== 'string' || !name || name.startsWith('.') || name.includes('..') || name.includes('/') || name.includes('\\')) {
    throw new Error(`invalid screen name: ${JSON.stringify(name)}`);
  }
  return name;
}

function screenDir(name) {
  return path.join(CACHE_DIR, assertScreenName(name));
}

function splitWorkspaceRel(rel) {
  const clean = String(rel || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!clean) return { root: '', parts: [] };
  const parts = clean.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error('invalid path');
  }
  if (!parts.every((part) => /^[a-zA-Z0-9._-]+$/.test(part))) {
    throw new Error('invalid path');
  }
  if (parts[1]?.toLowerCase() === '.smart-vision') throw new Error('Private workspace files.');
  return { root: parts[0], parts: parts.slice(1) };
}

function resolveWorkspaceDir(rel) {
  const { root, parts } = splitWorkspaceRel(rel);
  if (!root) return null;
  const base = WORKSPACE_ROOTS[root];
  if (!base) throw new Error('invalid path');
  return parts.length ? path.join(base, ...parts) : base;
}

function resolveWorkspaceFile(rel) {
  const { root, parts } = splitWorkspaceRel(rel);
  if (!root || !parts.length) throw new Error('invalid path');
  const base = WORKSPACE_ROOTS[root];
  if (!base) throw new Error('invalid path');
  return path.join(base, ...parts);
}

function safeCachePath(rel) {
  return resolveWorkspaceFile(rel);
}

function cropPng(pngBuffer, x, y, width, height) {
  const png = PNG.sync.read(pngBuffer);
  const sx = Math.max(0, Math.round(x));
  const sy = Math.max(0, Math.round(y));
  const sw = Math.max(1, Math.min(png.width - sx, Math.round(width)));
  const sh = Math.max(1, Math.min(png.height - sy, Math.round(height)));
  const out = new PNG({ width: sw, height: sh });
  for (let row = 0; row < sh; row++) {
    const src = ((sy + row) * png.width + sx) * 4;
    out.data.set(png.data.subarray(src, src + sw * 4), row * sw * 4);
  }
  return PNG.sync.write(out);
}

function listDirEntries(dir) {
  if (!dir || !fs.existsSync(dir)) return { dirs: [], files: [] };
  const dirs = [];
  const files = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    if (ent.isDirectory()) dirs.push(ent.name);
    else files.push(ent.name);
  }
  return { dirs: dirs.sort(), files: files.sort() };
}

function listLocalPrefix(relPath) {
  const { root } = splitWorkspaceRel(relPath);
  if (!root) return { dirs: Object.keys(WORKSPACE_ROOTS), files: [] };
  return listDirEntries(resolveWorkspaceDir(relPath));
}

function listLocalScreens() {
  if (!fs.existsSync(CACHE_DIR)) return [];
  return fs
    .readdirSync(CACHE_DIR)
    .filter(name => !name.startsWith('.') && fs.existsSync(path.join(CACHE_DIR, name, 'blank.png')))
    .sort();
}

function isSafeFileName(name) {
  return /^[a-zA-Z0-9._-]+$/.test(name);
}

/** Find a template *inside* a frame, trying a few scales. */
function matchTemplateInFrame(vision, frame, tmpl) {
  const cv = getCv();
  const scales = [0.55, 0.7, 0.85, 1, 1.15, 1.35, 1.6];
  let best = { confidence: -1, x: 0, y: 0, width: tmpl.cols, height: tmpl.rows, scale: 1 };
  for (const scale of scales) {
    let needle = tmpl;
    let allocated = false;
    const width = Math.max(8, Math.round(tmpl.cols * scale));
    const height = Math.max(8, Math.round(tmpl.rows * scale));
    if (height > frame.rows || width > frame.cols) continue;
    if (scale !== 1) {
      needle = new cv.Mat();
      cv.resize(tmpl, needle, new cv.Size(width, height), 0, 0, cv.INTER_CUBIC);
      allocated = true;
    }
    const match = vision.matchTemplate(frame, needle);
    if (allocated) needle.delete();
    if (match.confidence > best.confidence) {
      best = {
        confidence: match.confidence,
        x: match.rect.x,
        y: match.rect.y,
        width: match.rect.width,
        height: match.rect.height,
        scale,
      };
    }
  }
  return best;
}

let _configured = false;
async function ensureConfigured() {
  if (_configured) return;
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  await configure({ storage: { root: CACHE_DIR, catalogCharsetsFile: CHARSETS_FILE } });
  writeScreenCatalog(undefined, undefined, readDefaults());
  _configured = true;
}

function generatedScreen(dir) {
  return ['screen.mts', 'templates.generated.mts'].some(file => fs.existsSync(path.join(dir, file)));
}

function resetScreenDir(name) {
  const dir = screenDir(name);
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() || generatedScreen(dir)) return false;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'blank.png') continue;
    if (ent.name === 'captures' && ent.isDirectory()) {
      const capturesPath = path.join(dir, ent.name);
      for (const capture of fs.readdirSync(capturesPath, { withFileTypes: true })) {
        if (!capture.isDirectory()) continue;
        for (const file of ['boxes.json', 'boxes-annotated.png']) {
          fs.rmSync(path.join(capturesPath, capture.name, file), { force: true });
        }
      }
      continue;
    }
    fs.rmSync(path.join(dir, ent.name), { recursive: true, force: true });
  }
  return true;
}

// The same boxes can mean something different after Detect or an agent edit.
function reviewVersion(dir, source) {
  const files = ['first-pass.json', 'index.json'].map(file => path.join(dir, file));
  // Apply rebuilds the whole screen, including controls from other captures.
  for (const folder of [dir, ...listCaptures(dir).map(id => path.join(dir, 'captures', id))]) {
    files.push(path.join(folder, 'boxes.json'), path.join(folder, 'blank.png'));
  }
  const hash = createHash('sha256').update(source);
  for (const file of files) {
    const stat = fs.statSync(file, { throwIfNoEntry: false, bigint: true });
    hash.update(file).update(stat ? `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs};` : 'missing;');
  }
  return hash.digest('hex');
}

function reviewFor(dir, source, capture, geometry, pass, version) {
  if (!geometry?.boxes?.length || !Array.isArray(geometry.boxes)) return;
  if (!pass && ['first-pass.json', 'index.json'].some(file => fs.existsSync(path.join(dir, file)))) return;
  try {
    if (version !== reviewVersion(dir, source)) return;
    return {
      version,
      suggestions: suggestElements(geometry, pass ?? undefined, { capture }),
    };
  } catch { return; } // Malformed authoring data remains inspectable.
}

function hasNewerAuthoring(name) {
  const dir = screenDir(name);
  const firstPassPath = path.join(dir, 'first-pass.json');
  const indexPath = path.join(dir, 'index.json');
  if (!fs.existsSync(firstPassPath)) return false;
  if (!fs.existsSync(indexPath)) return true;
  const indexMtime = fs.statSync(indexPath).mtimeMs;
  if (fs.statSync(firstPassPath).mtimeMs > indexMtime) return true;
  const { appliedAt } = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  // The caller has validated first-pass and all referenced capture files.
  const firstPass = JSON.parse(fs.readFileSync(firstPassPath, 'utf8'));
  const captures = new Set(firstPass.elements.flatMap(element => [
    ...(element.capture === undefined ? [] : [element.capture]),
    ...Object.keys(element.captureBoxIds || {}),
  ]));
  if (captures.size && typeof appliedAt !== 'number') return true;
  return [...captures].some(capture => {
    const source = captureDirectory(dir, capture);
    return ['blank.png', 'boxes.json'].some(file => fs.statSync(path.join(source, file)).mtimeMs > appliedAt);
  });
}

function listCaptures(dir) {
  const root = path.join(dir, 'captures');
  if (!fs.lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^[a-z0-9][a-z0-9_-]*$/.test(entry.name)
      && fs.lstatSync(path.join(root, entry.name, 'blank.png'), { throwIfNoEntry: false })?.isFile())
    .map(entry => entry.name).sort();
}

function send(res, status, body, type = 'application/json') {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : `${JSON.stringify(body)}\n`;
  res.writeHead(status, { 'content-type': type });
  res.end(payload);
}

function sendFile(res, file, type) {
  if (!fs.existsSync(file)) {
    send(res, 404, { error: 'not found' });
    return;
  }
  send(res, 200, fs.readFileSync(file), type);
}

async function readBody(req, limit = Infinity) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) { bytes += chunk.length; if (bytes > limit) throw new Error('Request body too large.'); chunks.push(chunk); }
  return Buffer.concat(chunks).toString('utf8');
}

function matchesTmV2(url) {
  return url.pathname === TM_V2_BASE
    || url.pathname === `${TM_V2_BASE}/`
    || url.pathname.startsWith(`${TM_V2_BASE}/`);
}

function stripTmV2Base(url) {
  if (url.pathname === TM_V2_BASE || url.pathname === `${TM_V2_BASE}/`) {
    return new URL(`/${url.search}`, url.origin);
  }
  return new URL(`${url.pathname.slice(TM_V2_BASE.length)}${url.search}`, url.origin);
}

async function handleInternal(req, res, url, standalone) {
  const name = url.searchParams.get('name') || '';

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    const html = fs.readFileSync(HTML_FILE, 'utf8');
    res.end(standalone ? html.replace('data-launch-mode="hub"', 'data-launch-mode="standalone"') : html);
    return;
  }

  if (req.method === 'GET' && ['/workspace.css', '/workspace.js'].includes(url.pathname)) {
    sendFile(res, path.join(TOOLS_DIR, url.pathname.slice(1)), url.pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
    return;
  }

  if (['/api/review-notes', '/api/appearances', '/api/import-screen', '/api/import-capture', '/api/move-element', '/api/delete-screen', '/api/element-definition', '/api/detect', '/api/boxes'].includes(url.pathname)) {
    if ((req.headers.origin && req.headers.origin !== url.origin) || req.headers['sec-fetch-site'] === 'cross-site') {
      send(res, 403, { error: 'Open this action from the local Template Manager.' });
      return;
    }
  }

  if (url.pathname === '/api/review-notes' ||
      (req.method === 'POST' && ['/api/move-element', '/api/delete-screen', '/api/appearances'].includes(url.pathname))) {
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    if (!loopback) {
      send(res, 403, { error: 'Open Library editing on this machine using localhost.' });
      return;
    }
    if (url.pathname === '/api/review-notes') {
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'GET') {
        const id = url.searchParams.get('id');
        if (id) send(res, 200, originalCrop(CACHE_DIR, id, url.searchParams.get('hash')), 'image/png');
        else if (url.searchParams.has('count')) send(res, 200, { count: listNotes(CACHE_DIR, true) });
        else send(res, 200, listNotes(CACHE_DIR));
        return;
      }
      if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== 'application/json') {
        send(res, 400, { error: 'Expected a JSON note.' });
        return;
      }
      try { send(res, 200, saveNote(CACHE_DIR, JSON.parse(await readBody(req, 256 * 1024)))); }
      catch (error) { send(res, 409, { error: error.message }); }
      return;
    }
    if (url.pathname === '/api/appearances') {
      if (!name || name === '.') throw new Error('Choose a screen.');
      send(res, 200, await editAppearance(screenDir(name), JSON.parse(await readBody(req, 8192))));
      return;
    }
    await ensureConfigured();
    const body = JSON.parse(await readBody(req, 64 * 1024));
    const existingScreen = screen => {
      if (typeof screen !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(screen) || !listLocalScreens().includes(screen)) {
        throw new Error('Choose an existing screen in the library.');
      }
      return screenDir(screen);
    };
    const source = existingScreen(name);
    if (url.pathname === '/api/delete-screen') {
      const result = body.token ? { archive: archiveScreen(source, body.token, readDefaults()) } : previewScreenDeletion(source);
      send(res, 200, result);
      return;
    }
    const destination = existingScreen(body.destination);
    if ('elements' in body && !Array.isArray(body.elements)) throw new Error('Provide an array of selected element names.');
    const selection = body.elements ?? body.element;
    const result = body.token
      ? moveScreenElement(source, destination, selection, body.token, readDefaults())
      : previewElementMove(source, destination, selection);
    send(res, 200, result);
    return;
  }

  if (req.method === 'POST' && ['/api/import-screen', '/api/import-capture'].includes(url.pathname)) {
    const alternate = url.pathname === '/api/import-capture';
    const screen = assertScreenName(name);
    if (!/^[a-zA-Z0-9_-]+$/.test(screen) || !screenCatalogKey(screen)) throw new Error('Use letters, numbers, hyphens or underscores for the screen name.');
    const dir = screenDir(screen);
    if (!alternate && fs.existsSync(dir)) { send(res, 409, { error: 'That screen already exists. Choose a new name.' }); return; }
    const catalogKeyExists = () => fs.existsSync(CACHE_DIR) && fs.readdirSync(CACHE_DIR, { withFileTypes: true }).some(entry => entry.isDirectory() && screenCatalogKey(entry.name) === screenCatalogKey(screen));
    if (!alternate && catalogKeyExists()) {
      send(res, 409, { error: 'That screen name would duplicate an existing generated catalog key.' }); return;
    }
    const body = JSON.parse(await readBody(req, 15 * 1024 * 1024));
    const encoded = String(body.image || '').replace(/^data:image\/png;base64,/, '');
    if (!encoded || encoded.length > 14 * 1024 * 1024) throw new Error('Choose a PNG smaller than 10 MB.');
    const png = Buffer.from(encoded, 'base64');
    if (png.length < 33 || !png.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error('The file must be a PNG screenshot.');
    // Validate chunk boundaries and the sole header before trusting decoder dimensions.
    let offset = 8, headers = 0;
    while (offset < png.length) {
      if (png.length - offset < 12) throw new Error('Invalid PNG chunk length.');
      const length = png.readUInt32BE(offset);
      if (length > png.length - offset - 12) throw new Error('Invalid PNG chunk length.');
      const type = png.toString('ascii', offset + 4, offset + 8);
      if (offset === 8 && (type !== 'IHDR' || length !== 13)) throw new Error('Invalid PNG header.');
      if (type === 'IHDR' && (++headers !== 1 || length !== 13)) throw new Error('PNG must contain exactly one IHDR header.');
      offset += length + 12;
    }
    if (headers !== 1) throw new Error('PNG must contain exactly one IHDR header.');
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    if (!width || !height || width * height > 32000000) throw new Error('Screenshot dimensions are too large.');
    if (png[28] !== 0) throw new Error('Use a non-interlaced PNG screenshot. Re-export this image before importing.');
    if (alternate) {
      await ensureConfigured();
      const capture = url.searchParams.get('capture') ?? '';
      saveScreenCapture(screen, capture, png);
      send(res, 201, { name: screen, capture, width, height });
      return;
    }
    PNG.sync.read(png); // Validate before creating any files.
    // Another upload can finish while this request awaits its body. Check and write atomically.
    if (catalogKeyExists()) { send(res, 409, { error: 'That screen name would duplicate an existing generated catalog key.' }); return; }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'blank.png'), png, { flag: 'wx' });
    send(res, 201, { name: screen, width, height });
    return;
  }

  if (req.method === 'PUT' && url.pathname === '/api/element-definition') {
    await ensureConfigured();
    const screen = assertScreenName(name);
    const body = JSON.parse(await readBody(req));
    const oldName = String(body.element || '');
    const newName = String(body.newName || '').trim();
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(newName)) throw new Error('Use a camelCase element name with letters, numbers or underscores.');
    const dir = screenDir(screen);
    const indexPath = path.join(dir, 'index.json'), firstPassPath = path.join(dir, 'first-pass.json');
    const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    const firstPass = JSON.parse(fs.readFileSync(firstPassPath, 'utf8'));
    const element = (index.elements || []).find(el => el.name === oldName);
    const authored = (firstPass.elements || []).find(el => el.name === oldName && !el.section);
    if (!element || !authored) throw new Error('This grouped element must be renamed through its first-pass definition. Use Copy revision.');
    if (oldName !== newName && (index.elements.some(el => el.name === newName) || firstPass.elements.some(el => el.name === newName))) throw new Error('That element name is already used.');
    if (!kebab(newName) || [...index.elements, ...firstPass.elements].some(el => el.name !== oldName && kebab(el.name) === kebab(newName))) {
      throw new Error('That element name would reuse another element’s generated template filename.');
    }
    const filename = `${kebab(newName)}.png`;
    const sectionFiles = [
      ...(index.sections || []).map(section => section.filename || `section-${kebab(section.name)}.png`),
      ...(firstPass.sections || [])
        .filter(section => !(firstPass.elements || []).some(el => el.section === section.name))
        .map(section => `section-${kebab(section.name)}.png`),
    ];
    if (sectionFiles.includes(filename)) throw new Error('That element name would reuse a section’s generated template filename.');
    element.name = newName;
    authored.name = newName;
    const replace = value => value === oldName ? newName : value;
    for (const definition of [index, firstPass]) {
      if (typeof definition.ready === 'string') definition.ready = replace(definition.ready);
      else if (Array.isArray(definition.ready)) definition.ready = definition.ready.map(replace);
      else if (definition.ready?.any) definition.ready.any = definition.ready.any.map(replace);
    }
    // Options and existing filenames remain attached to the same logical target.
    fs.writeFileSync(firstPassPath, JSON.stringify(firstPass, null, 2) + '\n');
    fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');
    writeScreenCatalog(undefined, undefined, readDefaults());
    send(res, 200, { name: screen, oldName, newName });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/settings') {
    send(res, 200, {
      ...(standalone ? {} : readSettings()),
      cacheDir: CACHE_DIR,
      recordingsDir: RECORDINGS_DIR,
      localScreens: listLocalScreens(),
    });
    return;
  }

  if (!standalone && req.method === 'PUT' && url.pathname === '/api/settings') {
    const body = JSON.parse(await readBody(req));
    const settings = body && typeof body === 'object' ? body : {};
    writeSettings(settings);
    send(res, 200, { ...settings, cacheDir: CACHE_DIR });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/charsets') {
    let data = {};
    if (fs.existsSync(CHARSETS_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(CHARSETS_FILE, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
      } catch (_) {}
    }
    send(res, 200, { charsets: data });
    return;
  }

  if (req.method === 'PUT' && url.pathname === '/api/charsets') {
    const body = JSON.parse(await readBody(req) || '{}');
    const incoming = (body && body.charsets) ?? {};
    if (typeof incoming !== 'object' || incoming === null || Array.isArray(incoming)) {
      send(res, 400, { error: 'charsets must be a plain object' });
      return;
    }
    for (const [csName, cs] of Object.entries(incoming)) {
      if (!cs || typeof cs !== 'object' || !Array.isArray(cs.only)) {
        send(res, 400, { error: `charset "${csName}" must have an "only" array field` });
        return;
      }
    }
    fs.mkdirSync(SETTINGS_DIR, { recursive: true });
    fs.writeFileSync(CHARSETS_FILE, `${JSON.stringify(incoming, null, 2)}\n`);
    try {
      writeScreenCatalog(undefined, incoming, readDefaults());
    } catch (err) {
      console.error('[tm] catalog regeneration failed after charset save:', err);
    }
    send(res, 200, { charsets: incoming });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/defaults') {
    send(res, 200, { defaults: readDefaults() });
    return;
  }

  if (req.method === 'PUT' && url.pathname === '/api/defaults') {
    const body = JSON.parse(await readBody(req) || '{}');
    const incoming = (body && body.defaults) ?? {};
    if (typeof incoming !== 'object' || incoming === null || Array.isArray(incoming)) {
      send(res, 400, { error: 'defaults must be a plain object' });
      return;
    }
    fs.mkdirSync(SETTINGS_DIR, { recursive: true });
    fs.writeFileSync(DEFAULTS_FILE, `${JSON.stringify(incoming, null, 2)}\n`);
    try {
      writeScreenCatalog(undefined, undefined, incoming);
    } catch (err) {
      console.error('[tm] catalog regeneration failed after defaults save:', err);
    }
    send(res, 200, { defaults: incoming });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/ls') {
    const rel = (url.searchParams.get('path') || '').replace(/^\/+|\/+$/g, '');
    if (rel.includes('..')) throw new Error('invalid path');
    const local = listLocalPrefix(rel);
    send(res, 200, { path: rel, local });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/validate' && name) {
    await ensureConfigured();
    send(res, 200, validateScreenAuthoring(assertScreenName(name)));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/appearances' && name && name !== '.') {
    send(res, 200, await appearances(screenDir(name)));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/screen' && name) {
    const dir = screenDir(name);
    await ensureConfigured();
    const authoringValidation = fs.existsSync(path.join(dir, 'first-pass.json'))
      ? validateScreenAuthoring(assertScreenName(name))
      : { valid: false, errors: [], warnings: [], elements: [], status: 'not-authored' };
    const newerFirstPass = authoringValidation.valid && hasNewerAuthoring(name);
    const applied = newerFirstPass && !standalone;
    if (applied) applyScreen(name, undefined, { catalogDefaults: readDefaults() });
    const indexPath = path.join(dir, 'index.json');
    const capture = url.searchParams.get('capture') ?? undefined;
    const source = captureDirectory(dir, capture);
    const version = reviewVersion(dir, source);
    const captures = listCaptures(dir);
    const boxesPath = path.join(source, 'boxes.json');
    const firstPassPath = path.join(dir, 'first-pass.json');
    let width = 0;
    let height = 0;
    let elements = [];
    let sections = [];
    let boxes = [];
    let labels = [];
    let firstPass = null;
    let geometry;
    let indexSha256;
    if (fs.existsSync(indexPath)) {
      const bytes = fs.readFileSync(indexPath);
      indexSha256 = createHash('sha256').update(bytes).digest('hex');
      const index = JSON.parse(bytes.toString('utf8'));
      elements = index.elements || [];
      sections = index.sections || [];
    }
    if (fs.existsSync(boxesPath)) {
      try {
        const file = JSON.parse(fs.readFileSync(boxesPath, 'utf8'));
        geometry = file;
        boxes = Array.isArray(file.boxes) ? file.boxes : [];
        labels = Array.isArray(file.labels) ? file.labels : [];
        width = file.width || 0; height = file.height || 0;
      } catch (_) { /* Authoring diagnostics accompany the last applied runtime. */ }
    }
    if (fs.existsSync(firstPassPath)) {
      try { firstPass = JSON.parse(fs.readFileSync(firstPassPath, 'utf8')); } catch (_) { /* See authoringValidation. */ }
    }
    send(res, 200, {
      name,
      width,
      height,
      elements,
      indexSha256,
      sections,
      boxes,
      labels,
      firstPass,
      review: !generatedScreen(dir) && (!firstPass || (authoringValidation.valid && !(standalone && newerFirstPass))) ? reviewFor(dir, source, capture, geometry, firstPass, version) : undefined,
      authoringValidation,
      captures,
      generated: generatedScreen(dir),
      hasBlank: fs.existsSync(path.join(source, 'blank.png')),
      hasAnnotated: fs.existsSync(path.join(source, 'boxes-annotated.png')),
      applied,
      pendingApply: standalone && newerFirstPass,
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/detect' && name) {
    await ensureConfigured();
    const result = await detectScreen(assertScreenName(name), { capture: url.searchParams.get('capture') ?? undefined });
    send(res, 200, {
      name,
      width: result.width,
      height: result.height,
      boxes: result.boxes,
      labels: result.labels,
    });
    return;
  }

  if (req.method === 'PUT' && url.pathname === '/api/boxes' && name) {
    await ensureConfigured();
    const body = JSON.parse(await readBody(req) || '{}');
    const capture = url.searchParams.get('capture') ?? undefined;
    const result = await writeBoxes(assertScreenName(name), body.boxes || [], { capture });
    const dir = screenDir(name);
    const version = reviewVersion(dir, result.dir);
    const passPath = path.join(dir, 'first-pass.json');
    const firstPass = fs.existsSync(passPath) && validateScreenAuthoring(name).valid
      ? JSON.parse(fs.readFileSync(passPath, 'utf8')) : null;
    send(res, 200, {
      firstPass,
      review: standalone && firstPass && hasNewerAuthoring(name) ? undefined : reviewFor(dir, result.dir, capture, result, firstPass, version),
      name,
      width: result.width,
      height: result.height,
      boxes: result.boxes,
      labels: result.labels,
    });
    return;
  }

  if (req.method === 'PUT' && url.pathname === '/api/element-options' && name) {
    await ensureConfigured();
    const body = JSON.parse(await readBody(req) || '{}');
    const element = String(body.element || '');
    if (!element) {
      send(res, 400, { error: 'body.element is required' });
      return;
    }
    const patch = {
      ...('type' in body && { type: body.type }),
      ...('charset' in body && { charset: body.charset }),
      ...('swaps' in body && { swaps: body.swaps }),
      ...('overflow' in body && { overflow: body.overflow }),
      ...('read' in body && { read: body.read }),
      ...('ocrSource' in body && { ocrSource: body.ocrSource }),
    };
    if (body.part) {
      const result = patchPartOptions(assertScreenName(name), element, String(body.part), patch);
      send(res, 200, { name, element, part: body.part, firstPass: result.firstPass, index: result.index });
      return;
    }
    const result = patchElementOptions(assertScreenName(name), element, patch);
    send(res, 200, { name, element, firstPass: result.firstPass, index: result.index });
    return;
  }

  if (req.method === 'PUT' && url.pathname === '/api/first-pass' && name) {
    const firstPass = JSON.parse(await readBody(req));
    if (!firstPass || typeof firstPass !== 'object' || Array.isArray(firstPass)) { send(res, 422, { error: 'Upload must be a non-null authoring object.' }); return; }
    const options = { confirmLayoutChange: url.searchParams.get('confirmLayoutChange') === 'true', catalogDefaults: readDefaults() };
    await ensureConfigured();
    if (req.headers['if-match']) {
      const dir = screenDir(name);
      const source = captureDirectory(dir, url.searchParams.get('capture') ?? undefined);
      if (req.headers['if-match'] !== reviewVersion(dir, source)) {
        send(res, 412, { error: 'Screen changed during review. Reload and check the latest suggestions.' });
        return;
      }
    }
    const validation = validateScreenAuthoring(assertScreenName(name), firstPass, options);
    if (!validation.valid) { send(res, 422, { ...validation, error: validation.errors.join(' ') }); return; }
    const result = applyScreen(assertScreenName(name), firstPass, options);
    send(res, 200, { saved: name, applied: true, warnings: result.warnings });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/reset') {
    const body = JSON.parse(await readBody(req) || '{}');
    if (body.all) {
      const names = listLocalScreens();
      send(res, 200, { ok: true, reset: names.filter(resetScreenDir) });
      return;
    }
    const target = body.name || name;
    if (typeof target !== 'string' || target.startsWith('.')) {
      send(res, 400, { error: 'Choose a screen, not an internal directory.' });
      return;
    }
    const screen = assertScreenName(target);
    if (generatedScreen(screenDir(screen))) {
      send(res, 409, { error: 'Reset is unavailable for generated screens.' });
      return;
    }
    if (!resetScreenDir(screen)) {
      send(res, 404, { error: 'screen not in local cache' });
      return;
    }
    send(res, 200, { ok: true, reset: [screen] });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/apply' && name) {
    await ensureConfigured();
    const firstPassPath = path.join(screenDir(name), 'first-pass.json');
    if (!fs.existsSync(firstPassPath)) {
      send(res, 400, { error: 'no first-pass.json — assign names first' });
      return;
    }
    const body = JSON.parse(await readBody(req) || '{}');
    const options = { confirmLayoutChange: body.confirmLayoutChange === true, catalogDefaults: readDefaults() };
    const validation = validateScreenAuthoring(assertScreenName(name), undefined, options);
    if (!validation.valid) { send(res, 422, { ...validation, error: validation.errors.join(' ') }); return; }
    const result = applyScreen(assertScreenName(name), undefined, options);
    send(res, 200, {
      name,
      elements: result.elements.map((el) => el.name),
      warnings: result.warnings,
    });
    return;
  }

  if (req.method === 'PUT' && url.pathname === '/api/elements' && name) {
    if (generatedScreen(screenDir(name))) {
      send(res, 409, { error: 'Use Manage appearances for generated screen assets.' });
      return;
    }
    const dir = screenDir(name);
    const blankPath = path.join(dir, 'blank.png');
    if (!fs.existsSync(blankPath)) {
      send(res, 400, { error: 'no blank.png — pull this screen first' });
      return;
    }
    const body = JSON.parse(await readBody(req));
    const elements = body.elements || [];
    const blank = fs.readFileSync(blankPath);
    const tmplDir = path.join(dir, 'templates');
    fs.mkdirSync(tmplDir, { recursive: true });
    const written = [];
    for (const el of elements) {
      const filename = el.filename || `${kebab(el.name)}.png`;
      fs.writeFileSync(path.join(tmplDir, filename), cropPng(blank, el.x, el.y, el.width, el.height));
      written.push({ ...el, filename });
    }
    const indexPath = path.join(dir, 'index.json');
    const prev = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8')) : {};
    fs.writeFileSync(
      indexPath,
      `${JSON.stringify({ name: prev.name || name, sections: prev.sections || [], elements: written }, null, 2)}\n`,
    );
    send(res, 200, { saved: name, count: written.length });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/file') {
    const rel = url.searchParams.get('path') || '';
    const file = safeCachePath(rel);
    const types = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.webm': 'video/webm',
      '.mp4': 'video/mp4',
      '.json': 'application/json',
      '.txt': 'text/plain; charset=utf-8',
      '.ts': 'text/plain; charset=utf-8',
    };
    const type = types[path.extname(file).toLowerCase()];
    if (!type) {
      send(res, 400, { error: 'unsupported file type' });
      return;
    }
    sendFile(res, file, type);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/file/blank' && name) {
    sendFile(res, path.join(captureDirectory(screenDir(name), url.searchParams.get('capture') ?? undefined), 'blank.png'), 'image/png');
    return;
  }
  if (req.method === 'GET' && url.pathname === '/file/annotated' && name) {
    sendFile(res, path.join(captureDirectory(screenDir(name), url.searchParams.get('capture') ?? undefined), 'boxes-annotated.png'), 'image/png');
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/fs/rename') {
    const body = JSON.parse(await readBody(req) || '{}');
    const fromRel = String(body.path || '');
    const newName = String(body.name || '').trim();
    if (!isSafeFileName(newName)) throw new Error('invalid name');
    const from = resolveWorkspaceFile(fromRel);
    if (!fs.existsSync(from)) {
      send(res, 404, { error: 'not found' });
      return;
    }
    const dest = path.join(path.dirname(from), newName);
    if (from === dest) {
      send(res, 200, { ok: true, path: fromRel });
      return;
    }
    if (fs.existsSync(dest)) throw new Error('a file or folder with that name already exists');
    fs.renameSync(from, dest);
    const parent = fromRel.split('/').slice(0, -1).join('/');
    const nextPath = parent ? `${parent}/${newName}` : newName;
    const indexPath = path.join(dest, 'index.json');
    if (fs.existsSync(indexPath) && fs.statSync(dest).isDirectory()) {
      try {
        const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        if (index && typeof index === 'object') {
          index.name = newName;
          fs.writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`);
        }
      } catch { /* leave index as-is */ }
    }
    send(res, 200, { ok: true, path: nextPath });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/fs/delete') {
    const body = JSON.parse(await readBody(req) || '{}');
    const rel = String(body.path || '');
    const target = resolveWorkspaceFile(rel);
    if (!fs.existsSync(target)) {
      send(res, 404, { error: 'not found' });
      return;
    }
    fs.rmSync(target, { recursive: true, force: true });
    send(res, 200, { ok: true, path: rel });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/locate-template') {
    await ensureConfigured();
    await ensureCvReady();
    const body = JSON.parse(await readBody(req) || '{}');
    const screen = assertScreenName(body.name || name);
    const templateRel = String(body.template || '').replace(/\\/g, '/');
    if (!templateRel || templateRel.includes('..')) throw new Error('invalid template');
    const tmplPath = path.join(screenDir(screen), 'templates', ...templateRel.split('/'));
    if (!fs.existsSync(tmplPath)) {
      send(res, 404, { error: 'template not found' });
      return;
    }
    const frames = Array.isArray(body.frames) ? body.frames : [body.frame];
    const vision = new VisionUtil();
    const tmplColor = vision.loadImage(fs.readFileSync(tmplPath));
    const tmpl = vision.toGrayscale(tmplColor);
    tmplColor.delete();
    const results = [];
    for (const raw of frames) {
      const frameB64 = String(raw || '').replace(/^data:[^;]+;base64,/, '');
      if (!frameB64) {
        results.push({ found: false, reason: 'frame is required' });
        continue;
      }
      const frameColor = vision.loadImage(Buffer.from(frameB64, 'base64'));
      const frame = vision.toGrayscale(frameColor);
      frameColor.delete();
      const match = matchTemplateInFrame(vision, frame, tmpl);
      frame.delete();
      results.push({
        found: match.confidence >= 0.5,
        confidence: match.confidence,
        scale: match.scale,
        x: match.x,
        y: match.y,
        width: match.width,
        height: match.height,
      });
    }
    tmpl.delete();
    send(res, 200, frames.length === 1 ? results[0] : { results });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/element-variants') {
    await ensureConfigured();
    const body = JSON.parse(await readBody(req) || '{}');
    const screen = assertScreenName(body.name || name);
    const elementName = String(body.element || '');
    if (!elementName) throw new Error('element is required');
    const indexPath = path.join(screenDir(screen), 'index.json');
    if (!fs.existsSync(indexPath)) throw new Error('no index.json for this screen');
    const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    const el = (index.elements || []).find((item) => item.name === elementName);
    if (!el) throw new Error('element not found: ' + elementName);
    const incoming = [];
    for (const item of body.variants || []) {
      const variantName = String(item.name || '').trim();
      if (!variantName || !isSafeFileName(variantName)) continue;
      const b64 = String(item.b64 || '').replace(/^data:[^;]+;base64,/, '');
      if (!b64) continue;
      incoming.push({ name: variantName, b64 });
    }
    if (!incoming.length) throw new Error('no named variants to save');
    const defaultName = String(body.default || incoming[0].name);
    incoming.sort((a, b) => (a.name === defaultName ? -1 : b.name === defaultName ? 1 : 0));
    const folder = kebab(elementName);
    const tmplRoot = path.join(screenDir(screen), 'templates');
    const leftover = el.filename && !String(el.filename).includes('/')
      ? path.join(tmplRoot, el.filename)
      : path.join(tmplRoot, `${folder}.png`);
    fs.mkdirSync(path.join(tmplRoot, folder), { recursive: true });
    const variants = {};
    for (const item of incoming) {
      const file = `${folder}/${kebab(item.name)}.png`;
      fs.writeFileSync(path.join(tmplRoot, ...file.split('/')), Buffer.from(item.b64, 'base64'));
      // Recapturing a state changes its image, not its declared availability.
      const enabled = el.variants?.[item.name]?.enabled;
      variants[item.name] = { filename: file, ...(typeof enabled === 'boolean' && { enabled }) };
    }
    delete el.filename;
    el.variants = variants;
    if (fs.existsSync(leftover) && leftover !== path.join(tmplRoot, folder)) {
      fs.unlinkSync(leftover);
    }
    fs.writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`);
    writeScreenCatalog(undefined, undefined, readDefaults());
    send(res, 200, { saved: screen, element: elementName, variants: Object.keys(variants), folder });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/fs/write') {
    const body = JSON.parse(await readBody(req) || '{}');
    const rel = String(body.path || '');
    const { root, parts } = splitWorkspaceRel(rel);
    if (root !== 'recordings' || parts.length < 2) {
      throw new Error('can only write files under recordings/<id>/');
    }
    if (!/\.(png|json)$/i.test(parts[parts.length - 1])) {
      throw new Error('unsupported write type');
    }
    const dest = resolveWorkspaceFile(rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const b64 = String(body.b64 || '').replace(/^data:[^;]+;base64,/, '');
    fs.writeFileSync(dest, Buffer.from(b64, 'base64'));
    send(res, 200, { ok: true, path: rel });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/restart') {
    if (standalone) {
      send(res, 409, { error: 'Restart from the terminal: stop smart-vision with Ctrl+C and run it again.' });
      return;
    }
    send(res, 200, { ok: true });
    setTimeout(() => {
      const child = spawn(process.execPath, process.argv.slice(1), {
        detached: true,
        stdio: 'inherit',
        env: { ...process.env, TM_NO_OPEN: '1' },
      });
      child.unref();
      process.exit(0);
    }, 100);
    return;
  }

  send(res, 404, { error: 'not found' });
}

/** One-time startup (cache dir, recordings, catalog). */
export function initTmV2() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
  return ensureConfigured();
}

/** Returns true when the request was handled. */
export async function handleTmV2Request(req, res, url, { standalone = false } = {}) {
  if (!matchesTmV2(url)) return false;
  try {
    await handleInternal(req, res, stripTmV2Base(url), standalone);
  } catch (err) {
    const msg = String(err instanceof Error ? err.message : err);
    console.error('[tm]', msg);
    send(res, 500, { error: msg });
  }
  return true;
}

export function tmV2StartupLines(port, host = 'localhost') {
  return [
    `Template Manager: http://${host}:${port}${TM_V2_BASE}`,
    `Local screens: ${CACHE_DIR}`,
    `Recordings: ${RECORDINGS_DIR}`,
    `Settings directory: ${SETTINGS_DIR}`,
  ];
}
