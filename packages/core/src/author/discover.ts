import fs from 'node:fs';
import path from 'node:path';

type Images = string | string[];

/** Paths relative to templates/, ready to use as defineScreen elements. */
export type DiscoveredElement =
  | { name: string; template: Images }
  | { name: string; variants: Record<string, { template: Images }> };

function checkName(name: string, file: string): void {
  // Keep names portable and safe for object keys and generated references.
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name) || Object.hasOwn(Object.prototype, name) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) {
    throw new Error(`Invalid template name "${name}" in ${file}. Start with a letter and use letters, digits, _ or -.`);
  }
}

function entries(dir: string) {
  const names = fs.readdirSync(dir).filter(name => !name.startsWith('.')).sort();
  const seen = new Map<string, string>();
  return names.map(name => {
    const full = path.join(dir, name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) throw new Error(`Template discovery does not follow symlinks: ${full}`);
    if (!stat.isDirectory() && !/\.png$/i.test(name)) return;
    if (!stat.isDirectory() && !stat.isFile()) throw new Error(`Expected a regular PNG file: ${full}`);
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error(`Template case conflict in ${dir}: ${seen.get(key)} and ${name}`);
    seen.set(key, name);
    return { name, directory: stat.isDirectory() };
  }).filter(entry => entry !== undefined);
}

/** One level contains plain elements or the named states of a single element. */
function groupFiles(files: string[], prefix: string) {
  const groups = new Map<string, { name: string; files: string[] }>();
  for (const file of files) {
    const relative = prefix + file;
    const parts = file.slice(0, -4).split('.');
    if (parts.length > 2) throw new Error(`Expected name[.appearance].png: ${relative}`);
    for (const part of parts) checkName(part, relative);
    const name = parts[0]!;
    const key = name.toLowerCase();
    const group = groups.get(key) ?? { name, files: [] };
    if (group.name !== name) throw new Error(`Template case conflict: ${group.files[0]} and ${relative}`);
    // Prefer the unsuffixed image on ties, then the sorted named images.
    if (parts.length === 1) group.files.unshift(relative);
    else group.files.push(relative);
    groups.set(key, group);
  }
  return groups;
}

function images(files: string[]): Images {
  return files.length === 1 ? files[0]! : files;
}

/**
 * Discover hand-authored images without reading their pixels or writing files.
 * Refuse managed screens because Apply emits ordinary PNGs in the same layout.
 */
export function discoverTemplates(baseDir: string): DiscoveredElement[] {
  const screen = path.resolve(baseDir);
  const root = path.join(screen, 'templates');
  if (fs.lstatSync(screen).isSymbolicLink()) throw new Error(`Template discovery does not follow symlinks: ${screen}`);
  const managed = fs.readdirSync(screen).sort().find(file => /^(index|first-pass)\.json$/i.test(file));
  if (managed) throw new Error(`Found ${managed} in ${screen}. Use inspectLibrary for managed screens or a separate source directory.`);
  if (fs.lstatSync(root).isSymbolicLink()) throw new Error(`Template discovery does not follow symlinks: ${root}`);
  const top = entries(root);
  const plain = groupFiles(top.filter(entry => !entry.directory).map(entry => entry.name), '');
  const elements: DiscoveredElement[] = Array.from(plain.values(), group => ({
    name: group.name, template: images(group.files),
  }));
  for (const { name, directory } of top) {
    if (!directory) continue;
    checkName(name, name + '/');
    const conflict = plain.get(name.toLowerCase());
    if (conflict) throw new Error(`Cannot combine ${conflict.files[0]} and ${name}/. Choose plain images or named variants.`);
    const files = entries(path.join(root, name)).map(entry => {
      if (entry.directory) throw new Error(`Nested variant directory ${name}/${entry.name}/. Use ${name}/state[.appearance].png.`);
      return entry.name;
    });
    const groups = groupFiles(files, name + '/');
    if (!groups.size) throw Object.assign(new Error(`No variant PNG images found in ${name}/`), { emptyTemplatePrefix: name + '/' });
    const variants = Object.fromEntries(Array.from(groups.values(), group => [
      group.name, { template: images(group.files) },
    ]));
    elements.push({ name, variants });
  }
  if (!elements.length) throw Object.assign(new Error(`No template PNG images found in ${root}`), { emptyTemplatePrefix: '' });
  return elements.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}
