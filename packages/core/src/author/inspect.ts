import fs from 'node:fs/promises';
import path from 'node:path';
import { readScreenIndex, resolveLibraryFile } from './screen-evidence.js';

export interface LibraryAppearance {
  /** Omitted for the default template. */
  variant?: string;
  /** Path relative to storageRoot, if the file exists inside its screen. */
  preview?: string;
}

export interface LibraryElement {
  name: string;
  type?: string;
  parts: Array<{ name: string; type?: string }>;
  appearances: LibraryAppearance[];
  sectionPreview?: string;
}

export interface LibraryScreen {
  name: string;
  /** Paths relative to storageRoot. */
  index?: string;
  firstPass?: string;
  boxes?: string;
  preview?: string;
  elements: LibraryElement[];
  issues: Array<{ asset: string; message: string }>;
}

export interface LibraryInspection {
  screens: LibraryScreen[];
}

function namedEntry(value: unknown): value is { name: string; type?: unknown } {
  const entry = value as { name?: unknown } | null;
  return typeof entry?.name === 'string' && entry.name.length > 0;
}

function describeError(error: unknown): string {
  const code = (error as NodeJS.ErrnoException)?.code;
  return code ?? (error instanceof SyntaxError ? 'Invalid JSON' : (error instanceof Error ? error.message : String(error)));
}

async function readScreen(root: string, name: string): Promise<LibraryScreen | undefined> {
  const directory = path.join(root, name);
  const screen: LibraryScreen = { name, elements: [], issues: [] };

  async function asset(filename: string, required = false, parent = directory, label = filename): Promise<string | undefined> {
    try {
      return path.relative(root, await resolveLibraryFile(parent, filename)).split(path.sep).join('/');
    } catch (error) {
      const message = describeError(error);
      if (required || message !== 'ENOENT') screen.issues.push({ asset: label, message });
      return undefined;
    }
  }

  const index = await asset('index.json');
  const firstPass = await asset('first-pass.json');
  const boxes = await asset('boxes.json');
  const preview = await asset('blank.png', Boolean(index));
  if (index) screen.index = index;
  if (firstPass) screen.firstPass = firstPass;
  if (boxes) screen.boxes = boxes;
  if (preview) screen.preview = preview;
  if (!index && !firstPass && !boxes && !preview && !screen.issues.length) return undefined;
  if (!index) return screen;

  let rows: unknown[];
  try {
    rows = await readScreenIndex(directory);
  } catch (error) {
    screen.issues.push({ asset: 'index.json', message: describeError(error) });
    return screen;
  }

  const templateRoot = path.join(directory, 'templates');
  for (const [position, row] of rows.entries()) {
    const reference = `index.json elements[${position}]`;
    if (!namedEntry(row)) {
      screen.issues.push({ asset: reference, message: 'Expected a named element' });
      continue;
    }
    const { name, type, filename, variants, parts, section } = row as typeof row & {
      filename?: unknown; variants?: unknown; parts?: unknown; section?: unknown;
    };
    const assetName = `${reference} (${name})`;
    const element: LibraryElement = {
      name,
      ...(typeof type === 'string' && { type }),
      parts: [],
      appearances: [],
    };
    screen.elements.push(element);
    if (typeof section === 'string' && section) {
      const preview = await asset(section, true, templateRoot, `${assetName} section: ${section}`);
      if (preview) element.sectionPreview = preview;
    }
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (namedEntry(part)) element.parts.push({
          name: part.name,
          ...(typeof part.type === 'string' && { type: part.type }),
        });
        else screen.issues.push({ asset: assetName, message: 'Expected a named part' });
      }
    } else if (parts !== undefined) {
      screen.issues.push({ asset: assetName, message: 'Expected an array of parts' });
    }
    const appearances: Array<{ filename: unknown; variant?: string }> = [];
    if (filename !== undefined) appearances.push({ filename });
    if (variants && typeof variants === 'object' && !Array.isArray(variants)) {
      for (const [variant, value] of Object.entries(variants)) {
        appearances.push({ variant, filename: (value as { filename?: unknown } | null)?.filename });
      }
    } else if (variants !== undefined) {
      screen.issues.push({ asset: assetName, message: 'Expected a map of variants' });
    }
    for (const { filename, variant } of appearances) {
      const appearance: LibraryAppearance = { ...(variant !== undefined && { variant }) };
      element.appearances.push(appearance);
      if (typeof filename !== 'string' || !filename) {
        screen.issues.push({ asset: assetName, message: `Missing filename for ${variant ?? 'default'} template` });
        continue;
      }
      const preview = await asset(filename, true, templateRoot, `${assetName} ${variant ?? 'default template'}: ${filename}`);
      if (preview) appearance.preview = preview;
    }
  }
  return screen;
}

/** Inspect saved screen metadata and image paths without loading image contents. */
export async function inspectLibrary(options: { storageRoot: string }): Promise<LibraryInspection> {
  const root = await fs.realpath(options.storageRoot);
  const directories = (await fs.readdir(root, { withFileTypes: true }))
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();
  const screens: LibraryScreen[] = [];
  for (const name of directories) {
    const screen = await readScreen(root, name);
    if (screen) screens.push(screen);
  }
  return { screens };
}
