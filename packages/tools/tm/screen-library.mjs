import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { applyScreen, applyStagedScreen, captureDirectory, kebab, writeScreenCatalog } from '@rickcedwhat/playwright-smart-vision/author';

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
      if (stat.isDirectory()) return [{ directory: rel }, ...walk(file, rel)];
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
  const files = manifest.flatMap(entry => entry.file ? [entry.file] : []);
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
  const { appliedAt, ...saved } = index;
  const indexMtime = fs.statSync(path.join(dir, 'index.json')).mtimeMs;
  const captures = new Set([undefined, ...firstPass.elements.flatMap(element => [
    element.capture, ...Object.keys(element.captureBoxIds || {}),
  ])]);
  const pending = fs.statSync(path.join(dir, 'first-pass.json')).mtimeMs > indexMtime
    || [...captures].some(capture => {
      const source = captureDirectory(dir, capture);
      if (capture !== undefined && typeof appliedAt !== 'number') return true;
      return ['blank.png', 'boxes.json'].some(file => {
        const stat = fs.statSync(path.join(source, file), { throwIfNoEntry: false });
        return !stat?.isFile() || Math.floor(stat.mtimeMs) > (appliedAt ?? indexMtime);
      });
    });
  const name = path.basename(dir);
  // Option edits rewrite both files, so their timestamps alone cannot rule out pending definition changes.
  const current = !pending && applyScreen(name, firstPass, { dryRun: true });
  if (!current || !isDeepStrictEqual(current.index, saved)) {
    throw new Error(`Apply pending changes on "${name}" before previewing the move.`);
  }
}

function ownedTemplates(index) {
  return new Set([
    ...(index.sections || []).map(section => section.filename),
    ...index.elements.flatMap(element => [element.filename, ...Object.values(element.variants || {}).map(variant => variant.filename),
      ...Object.values(element.checkboxStates || {})]),
  ].filter(Boolean));
}

function keepUnrelatedTemplates(backup, dir, index) {
  const owned = ownedTemplates(index);
  for (const entry of screenManifest(backup)) {
    if (!entry.file?.startsWith('templates' + path.sep)) continue;
    const filename = entry.file.slice('templates'.length + 1).split(path.sep).join('/');
    if (owned.has(filename)) continue;
    const target = templatePath(dir, filename);
    if (fs.existsSync(target)) throw new Error(`The move would replace unrelated template "${filename}".`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(templatePath(backup, filename), target, fs.constants.COPYFILE_EXCL);
  }
}

function planElementMove(from, to, selection) {
  if (from === to) throw new Error('Choose a different screen.');
  const names = Array.isArray(selection) ? selection : [selection];
  const selected = new Set(names);
  if (!names.length || selected.size !== names.length || names.some(name => typeof name !== 'string' || !name)) {
    throw new Error('Choose one or more distinct elements to move.');
  }

  const sourceManifest = screenManifest(from);
  const destinationManifest = screenManifest(to);
  const source = readJson(path.join(from, 'first-pass.json'));
  const destination = readJson(path.join(to, 'first-pass.json'));
  const sourceIndex = readJson(path.join(from, 'index.json'));
  const destinationIndex = readJson(path.join(to, 'index.json'));
  const destinationNames = new Set([...destination.elements, ...destinationIndex.elements].map(el => kebab(el.name)));
  const pairs = names.map(name => {
    const element = source.elements.find(el => el.name === name && !el.section);
    const applied = sourceIndex.elements.find(el => el.name === name);
    if (!element || !applied || element.capture !== applied.capture) {
      throw new Error(`Cannot move "${name}". Apply the source screen first. Grouped elements must be moved through their first-pass definitions.`);
    }
    if (destinationNames.has(kebab(name))) {
      throw new Error(`The destination already uses the name or template filename for "${name}". Rename one of the elements before moving.`);
    }
    return { element, applied };
  });

  assertApplied(from, source, sourceIndex);
  assertApplied(to, destination, destinationIndex);
  const sourceElements = source.elements.filter(el => el.section || !selected.has(el.name));
  if (!sourceElements.length && source.sections?.length) throw new Error('Remove or reassign the remaining source sections before moving its last element.');
  const ready = source.ready ?? sourceIndex.ready ?? sourceIndex.elements[0]?.name;
  const readyNames = typeof ready === 'string' ? [ready] : Array.isArray(ready) ? ready : ready?.any || [];
  if (sourceElements.length && readyNames.some(name => selected.has(name))) {
    throw new Error('Change the source screen readiness target before moving a selected readiness element.');
  }

  const captureNames = new Map();
  const captures = new Set(pairs.flatMap(({ element }) => [element.capture, ...Object.keys(element.captureBoxIds || {})]));
  for (const capture of captures) {
    const base = capture ?? (kebab(path.basename(from)) || 'moved-capture');
    let name = base;
    for (let suffix = 2; fs.existsSync(captureDirectory(to, name)) || [...captureNames.values()].includes(name); suffix++) {
      name = `${base}-${suffix}`;
    }
    captureNames.set(capture, name);
  }

  const reserved = new Set([
    ...ownedTemplates(destinationIndex),
    ...destinationIndex.elements.map(el => kebab(el.name) + '.png'),
  ].map(filename => filename.toLowerCase()));
  const destinationStates = new Set(destinationIndex.elements.flatMap(el => Object.values(el.checkboxStates || {})));
  const reusedStates = new Set();
  const rows = pairs.map(({ element, applied }) => {
    const { name } = element;
    const variants = element.variants !== undefined ? element.variants : applied.variants;
    const states = Object.values(applied.checkboxStates || {});
    const filenames = [...new Set([applied.filename, ...Object.values(variants || {}).map(variant => variant.filename),
      ...states].filter(Boolean))];
    const generated = kebab(name) + '.png';
    if (reserved.has(generated) || (!filenames.includes(generated) && fs.existsSync(templatePath(to, generated)))) {
      throw new Error(`The destination reserves generated template "${generated}" for "${name}". Rename the conflicting target before moving.`);
    }
    for (const filename of filenames) {
      if (!fs.lstatSync(templatePath(from, filename), { throwIfNoEntry: false })?.isFile()) {
        throw new Error(`The source template "${filename}" for "${name}" is missing. Apply the source screen first.`);
      }
      // Only state images already owned as such on both screens may be
      // shared. Other reserved names and unrelated files remain protected.
      if (states.includes(filename) && destinationStates.has(filename) &&
          fs.readFileSync(templatePath(from, filename)).equals(fs.readFileSync(templatePath(to, filename)))) {
        reusedStates.add(filename);
        continue;
      }
      if (reserved.has(filename.toLowerCase()) || fs.existsSync(templatePath(to, filename))) {
        throw new Error(`The destination already contains template "${filename}" for "${name}". Rename the conflicting template before moving.`);
      }
    }
    return {
      name,
      capture: captureNames.get(element.capture),
      sourceCapture: element.capture,
      filename: filenames[0],
      filenames,
      bounds: { x: applied.x, y: applied.y, width: applied.width, height: applied.height },
      ocrRect: applied.ocrRect,
      ocrSource: applied.ocrSource,
      read: applied.read,
    };
  });
  const preview = {
    ...rows[0],
    token: tokenFor(from, to, names, [...captureNames], sourceManifest, destinationManifest),
    elements: rows,
    captures: [...captureNames.values()],
    sourceEmpty: sourceElements.length === 0,
  };
  return { preview, source, sourceIndex, destination, destinationIndex, sourceElements, pairs, captureNames, reusedStates, sourceManifest, destinationManifest };
}

export function previewElementMove(from, to, selection) {
  return planElementMove(from, to, selection).preview;
}

export function moveScreenElement(from, to, selection, token, catalogDefaults) {
  const { preview, source, sourceIndex, destination, destinationIndex, sourceElements, pairs, captureNames, reusedStates, sourceManifest, destinationManifest } =
    planElementMove(from, to, selection);
  if (preview.token !== token) throw new Error('The screen files changed after this preview. Preview the move again.');
  const root = path.dirname(from);
  const catalogPath = path.join(root, 'generated.ts');
  const stage = fs.mkdtempSync(path.join(root, '.move-'));
  const screens = [[from, sourceManifest], [to, destinationManifest]].map(([live, manifest], i) => ({
    live, manifest, incoming: path.join(stage, 'next-' + i), previous: path.join(stage, 'previous-' + i),
    detached: false, installed: false,
  }));
  const [sourceStage, destinationStage] = screens.map(screen => screen.incoming);
  let previousCatalog;
  let catalogAttempted = false;
  let keepBackup = false;
  let committed = false;
  const checkUnchanged = (dir, manifest) => {
    if (!isDeepStrictEqual(screenManifest(dir), manifest)) {
      throw new Error('The screen files changed while preparing the move. Preview the move again.');
    }
  };

  try {
    for (const { live, incoming } of screens) fs.cpSync(live, incoming, { recursive: true, preserveTimestamps: true });
    for (const [name, capture] of captureNames) {
      const original = captureDirectory(sourceStage, name);
      const target = captureDirectory(destinationStage, capture);
      fs.mkdirSync(target, { recursive: true });
      for (const file of ['blank.png', 'boxes.json', 'boxes-annotated.png']) {
        const source = path.join(original, file);
        if (fs.existsSync(source)) fs.copyFileSync(source, path.join(target, file), fs.constants.COPYFILE_EXCL);
      }
    }
    for (const filename of new Set(preview.elements.flatMap(element => element.filenames))) {
      if (reusedStates.has(filename)) continue;
      const target = templatePath(destinationStage, filename);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(templatePath(sourceStage, filename), target, fs.constants.COPYFILE_EXCL);
    }

    const moved = pairs.map(({ element, applied }) => {
      const output = { ...element, capture: captureNames.get(element.capture) };
      if (applied.type === 'message' && output.ocrSource === undefined && applied.ocrSource === undefined) {
        output.ocrSource = 'changes';
      }
      if (element.captureBoxIds) output.captureBoxIds = Object.fromEntries(
        Object.entries(element.captureBoxIds).map(([name, ids]) => [captureNames.get(name), ids])
      );
      return output;
    });
    const updatedIndex = { ...destinationIndex, elements: [
      ...destinationIndex.elements,
      ...pairs.map(({ applied }, i) => ({ ...applied, capture: moved[i].capture })),
    ] };
    fs.writeFileSync(path.join(destinationStage, 'index.json'), JSON.stringify(updatedIndex));

    // The staged Apply may replace templates. Recover unrelated files from the live
    // originals before checking and swapping them.
    applyStagedScreen(path.basename(to), destinationStage, { ...destination, elements: [...destination.elements, ...moved] });
    keepUnrelatedTemplates(to, destinationStage, destinationIndex);
    if (sourceElements.length) {
      applyStagedScreen(path.basename(from), sourceStage, { ...source, elements: sourceElements });
      keepUnrelatedTemplates(from, sourceStage, sourceIndex);
    } else {
      for (const filename of ownedTemplates(sourceIndex)) fs.rmSync(templatePath(sourceStage, filename), { force: true });
      for (const file of ['first-pass.json', 'index.json']) fs.rmSync(path.join(sourceStage, file), { force: true });
    }

    for (const screen of screens) {
      checkUnchanged(screen.live, screen.manifest);
      screen.installedManifest = screenManifest(screen.incoming);
      fs.renameSync(screen.live, screen.previous);
      screen.detached = true;
      checkUnchanged(screen.previous, screen.manifest);
    }
    for (const screen of screens) {
      if (fs.existsSync(screen.live)) throw new Error('A screen folder was recreated during the move.');
      fs.renameSync(screen.incoming, screen.live);
      screen.installed = true;
    }
    for (const screen of screens) checkUnchanged(screen.previous, screen.manifest);
    previousCatalog = fs.existsSync(catalogPath) ? fs.readFileSync(catalogPath) : undefined;
    catalogAttempted = true;
    writeScreenCatalog(undefined, undefined, catalogDefaults);
    committed = true;
    return preview;
  } catch (error) {
    try {
      for (const screen of screens) {
        if (!screen.detached) continue;
        if (screen.installed) {
          fs.renameSync(screen.live, screen.incoming);
          if (!isDeepStrictEqual(screenManifest(screen.incoming), screen.installedManifest)) keepBackup = true;
        }
        if (fs.existsSync(screen.live)) throw new Error('A writer recreated the original screen folder.');
        fs.renameSync(screen.previous, screen.live);
      }
      if (catalogAttempted) {
        if (previousCatalog) fs.writeFileSync(catalogPath, previousCatalog);
        else fs.rmSync(catalogPath, { force: true });
      }
    } catch (rollbackError) {
      keepBackup = true;
      throw new Error('The move could not be rolled back. Screen backups are in ' + stage + '.', { cause: rollbackError });
    }
    if (keepBackup) throw new Error('The move was rolled back. Concurrent edits were saved in ' + stage + '.', { cause: error });
    throw error;
  } finally {
    if (committed) {
      try {
        for (const screen of screens) checkUnchanged(screen.previous, screen.manifest);
      } catch {
        keepBackup = true;
        preview.backupWarning = 'The move succeeded. Changes to the old screen folders were saved in ' + stage + '.';
      }
    }
    if (!keepBackup) {
      try {
        fs.rmSync(stage, { recursive: true, force: true });
      } catch (error) {
        console.warn('[tm] Could not finish cleaning up move backups in ' + stage + ':', error.message);
        if (committed) preview.backupWarning = 'The move succeeded. Backup cleanup could not finish in ' + stage + '.';
      }
    }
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
    if (tokenFor(dir, screenManifest(destination)) !== token) {
      throw new Error('The screen files changed during archive. Preview deletion again.');
    }
    writeScreenCatalog(undefined, undefined, catalogDefaults);
  } catch (error) {
    if (fs.existsSync(dir)) throw new Error('The screen was recreated during archive. The original files are in ' + destination + '.', { cause: error });
    fs.renameSync(destination, dir);
    if (catalog) fs.writeFileSync(catalogPath, catalog);
    else fs.rmSync(catalogPath, { force: true });
    throw error;
  }
  return path.relative(root, destination);
}
