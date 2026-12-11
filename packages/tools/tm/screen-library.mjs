import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { applyScreen, captureDirectory, kebab, writeScreenCatalog } from '@rickcedwhat/playwright-smart-vision/author';

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function validateDirectory(dir) {
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Screen folder is missing or is a symbolic link.');
  if (!fs.lstatSync(path.join(dir, 'blank.png'), { throwIfNoEntry: false })?.isFile()) throw new Error('Screen has no saved reference screenshot.');
}

// Check nested paths before copying or reading them, and bind confirmation to the previewed files.
function screenManifest(dir) {
  function walk(root, prefix = '') {
    return fs.readdirSync(root).sort().flatMap(name => {
      const file = path.join(root, name);
      const rel = path.join(prefix, name);
      const stat = fs.lstatSync(file, { bigint: true });
      if (stat.isDirectory()) return walk(file, rel);
      if (!stat.isFile()) throw new Error(`Unsupported file in screen: ${rel}`);
      return [{ file: rel, size: String(stat.size), mtime: String(stat.mtimeNs), ctime: String(stat.ctimeNs) }];
    });
  }
  validateDirectory(dir);
  return walk(dir);
}

function tokenFor(...values) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

export function previewScreenDeletion(dir) {
  const manifest = screenManifest(dir);
  const files = manifest.map(entry => entry.file);
  return { files, token: tokenFor(dir, manifest) };
}

function templatePath(dir, filename) {
  if (typeof filename !== 'string' || filename.includes('\\') || path.isAbsolute(filename)
    || filename.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Invalid template filename.');
  }
  return path.join(dir, 'templates', filename);
}

function assertApplied(dir, firstPass, index) {
  const indexMtime = fs.statSync(path.join(dir, 'index.json')).mtimeMs;
  const captures = new Set([undefined, ...firstPass.elements.flatMap(element => [
    element.capture, ...Object.keys(element.captureBoxIds || {}),
  ])]);
  const pending = fs.statSync(path.join(dir, 'first-pass.json')).mtimeMs > indexMtime
    || [...captures].some(capture => {
      const source = captureDirectory(dir, capture);
      if (capture !== undefined && typeof index.appliedAt !== 'number') return true;
      return ['blank.png', 'boxes.json'].some(file => {
        const stat = fs.statSync(path.join(source, file), { throwIfNoEntry: false });
        return !stat?.isFile() || Math.floor(stat.mtimeMs) > (index.appliedAt ?? indexMtime);
      });
    });
  const name = path.basename(dir);
  // Option edits rewrite both files, so their timestamps alone cannot rule out pending definition changes.
  const current = !pending && applyScreen(name, firstPass, { dryRun: true });
  if (!current || !isDeepStrictEqual(current.elements, index.elements)) {
    throw new Error(`Apply pending changes on "${name}" before previewing the move.`);
  }
}

function ownedTemplates(index) {
  return new Set([
    ...(index.sections || []).map(section => section.filename),
    ...index.elements.flatMap(element => [element.filename, ...Object.values(element.variants || {}).map(variant => variant.filename)]),
  ].filter(Boolean));
}

function keepUnrelatedTemplates(backup, dir, index) {
  const owned = ownedTemplates(index);
  for (const entry of screenManifest(backup)) {
    if (!entry.file.startsWith('templates' + path.sep)) continue;
    const filename = entry.file.slice('templates'.length + 1).split(path.sep).join('/');
    if (owned.has(filename)) continue;
    const target = templatePath(dir, filename);
    if (fs.existsSync(target)) throw new Error(`The move would replace unrelated template "${filename}".`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(templatePath(backup, filename), target, fs.constants.COPYFILE_EXCL);
  }
}

function planElementMove(from, to, elementName) {
  if (from === to) throw new Error('Choose a different screen.');
  const sourceManifest = screenManifest(from);
  const destinationManifest = screenManifest(to);
  const source = readJson(path.join(from, 'first-pass.json'));
  const destination = readJson(path.join(to, 'first-pass.json'));
  const sourceIndex = readJson(path.join(from, 'index.json'));
  const destinationIndex = readJson(path.join(to, 'index.json'));
  const element = source.elements.find(el => el.name === elementName && !el.section);
  const applied = sourceIndex.elements.find(el => el.name === elementName);
  if (!element || !applied || element.capture !== applied.capture) {
    throw new Error('Apply the source screen first. Grouped elements must be moved through their first-pass definitions.');
  }
  if ([...destination.elements, ...destinationIndex.elements].some(el => kebab(el.name) === kebab(elementName))) {
    throw new Error(`The destination already uses the name or template filename for "${elementName}". Rename one of the elements before moving.`);
  }
  assertApplied(from, source, sourceIndex);
  assertApplied(to, destination, destinationIndex);
  const captureNames = new Map();
  for (const capture of new Set([element.capture, ...Object.keys(element.captureBoxIds || {})])) {
    const base = capture ?? kebab(path.basename(from));
    let name = base;
    for (let suffix = 2; fs.existsSync(captureDirectory(to, name)) || [...captureNames.values()].includes(name); suffix++) {
      name = `${base}-${suffix}`;
    }
    captureNames.set(capture, name);
  }

  const variants = element.variants !== undefined ? element.variants : applied.variants;
  const filenames = [...new Set([applied.filename, ...Object.values(variants || {}).map(variant => variant.filename)].filter(Boolean))];
  for (const filename of filenames) {
    if (!fs.lstatSync(templatePath(from, filename), { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`The source template "${filename}" is missing. Apply the source screen first.`);
    }
    if (fs.existsSync(templatePath(to, filename))) {
      throw new Error(`The destination already contains template "${filename}". Rename the conflicting template before moving.`);
    }
  }
  const sourceElements = source.elements.filter(el => el !== element);
  if (!sourceElements.length && source.sections?.length) throw new Error('Remove or reassign the remaining source sections before moving its last element.');
  const ready = source.ready ?? sourceIndex.ready ?? sourceIndex.elements[0]?.name;
  const readyNames = typeof ready === 'string' ? [ready] : Array.isArray(ready) ? ready : ready?.any || [];
  if (sourceElements.length && readyNames.includes(elementName)) {
    throw new Error('Change the source screen readiness target before moving this element.');
  }
  const capture = captureNames.get(element.capture);
  const preview = {
    token: tokenFor(from, to, elementName, sourceManifest, destinationManifest),
    capture,
    captures: [...captureNames.values()],
    sourceCapture: element.capture,
    filename: filenames[0],
    filenames,
    sourceEmpty: sourceElements.length === 0,
    bounds: { x: applied.x, y: applied.y, width: applied.width, height: applied.height },
    ocrRect: applied.ocrRect,
    ocrSource: applied.ocrSource,
    read: applied.read,
  };
  return { preview, source, sourceIndex, destination, destinationIndex, sourceElements, element, applied, captureNames };
}

export function previewElementMove(from, to, element) {
  return planElementMove(from, to, element).preview;
}

export function moveScreenElement(from, to, elementName, token, catalogDefaults) {
  const { preview, source, sourceIndex, destination, destinationIndex, sourceElements, element, applied, captureNames } =
    planElementMove(from, to, elementName);
  if (preview.token !== token) throw new Error('The screen files changed after this preview. Preview the move again.');
  const root = path.dirname(from);
  const catalogPath = path.join(root, 'generated.ts');
  const catalog = fs.existsSync(catalogPath) ? fs.readFileSync(catalogPath) : undefined;
  const stage = fs.mkdtempSync(path.join(root, '.move-'));
  const backups = [path.join(stage, 'source'), path.join(stage, 'destination')];
  let backedUp = false;
  let keepBackup = false;
  try {
    fs.cpSync(from, backups[0], { recursive: true, preserveTimestamps: true });
    fs.cpSync(to, backups[1], { recursive: true, preserveTimestamps: true });
    backedUp = true;
    for (const [name, capture] of captureNames) {
      const sourceCapture = captureDirectory(from, name);
      const target = captureDirectory(to, capture);
      fs.mkdirSync(target, { recursive: true });
      for (const file of ['blank.png', 'boxes.json', 'boxes-annotated.png']) {
        const source = path.join(sourceCapture, file);
        if (fs.existsSync(source)) fs.copyFileSync(source, path.join(target, file), fs.constants.COPYFILE_EXCL);
      }
    }
    for (const filename of preview.filenames) {
      const target = templatePath(to, filename);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(templatePath(from, filename), target, fs.constants.COPYFILE_EXCL);
    }

    const moved = { ...element, capture: preview.capture };
    if (applied.type === 'message' && moved.ocrSource === undefined && applied.ocrSource === undefined) {
      moved.ocrSource = 'changes';
    }
    if (element.captureBoxIds) moved.captureBoxIds = Object.fromEntries(
      Object.entries(element.captureBoxIds).map(([name, ids]) => [captureNames.get(name), ids])
    );
    // Retain runtime refinements that Apply carries forward from the previous index.
    const updatedIndex = { ...destinationIndex, elements: [...destinationIndex.elements, { ...applied, capture: preview.capture }] };
    fs.writeFileSync(path.join(to, 'index.json'), JSON.stringify(updatedIndex));
    applyScreen(path.basename(to), { ...destination, elements: [...destination.elements, moved] }, { catalogDefaults });
    keepUnrelatedTemplates(backups[1], to, destinationIndex);
    if (sourceElements.length) {
      applyScreen(path.basename(from), { ...source, elements: sourceElements }, { catalogDefaults });
      keepUnrelatedTemplates(backups[0], from, sourceIndex);
    } else {
      for (const filename of ownedTemplates(sourceIndex)) fs.rmSync(templatePath(from, filename), { force: true });
      for (const file of ['first-pass.json', 'index.json']) fs.rmSync(path.join(from, file), { force: true });
      writeScreenCatalog(undefined, undefined, catalogDefaults);
    }
    return preview;
  } catch (error) {
    if (backedUp) {
      try {
        [from, to].forEach((dir, index) => {
          fs.rmSync(dir, { recursive: true });
          fs.cpSync(backups[index], dir, { recursive: true, preserveTimestamps: true });
        });
        if (catalog) fs.writeFileSync(catalogPath, catalog);
        else fs.rmSync(catalogPath, { force: true });
      } catch (rollbackError) {
        keepBackup = true;
        throw new Error(`The move could not be rolled back. Screen backups are in ${stage}.`, { cause: rollbackError });
      }
    }
    throw error;
  } finally {
    if (!keepBackup) fs.rmSync(stage, { recursive: true, force: true });
  }
}

export function archiveScreen(dir, token, catalogDefaults) {
  if (previewScreenDeletion(dir).token !== token) throw new Error('The screen files changed. Preview deletion again.');
  const root = path.dirname(dir);
  const trash = path.join(root, '.trash');
  fs.mkdirSync(trash, { recursive: true });
  if (!fs.lstatSync(trash).isDirectory()) throw new Error('Screen archive must be a local directory.');
  const archive = path.join(trash, randomUUID());
  fs.mkdirSync(archive);
  const destination = path.join(archive, path.basename(dir));
  const catalogPath = path.join(root, 'generated.ts');
  const catalog = fs.existsSync(catalogPath) ? fs.readFileSync(catalogPath) : undefined;
  fs.renameSync(dir, destination);
  try {
    writeScreenCatalog(undefined, undefined, catalogDefaults);
  } catch (error) {
    fs.renameSync(destination, dir);
    if (catalog) fs.writeFileSync(catalogPath, catalog);
    else fs.rmSync(catalogPath, { force: true });
    throw error;
  }
  return path.relative(root, destination);
}
