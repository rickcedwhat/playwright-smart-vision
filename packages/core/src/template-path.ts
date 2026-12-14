import fs from 'node:fs';
import path from 'node:path';

export function safeTemplatePath(base: string, filename: string): string {
  // Check Windows roots on every host so stored libraries remain portable.
  if (typeof filename !== 'string' || !filename || path.win32.parse(filename).root || filename.includes('\\') || filename.split('/').some(part => !part || part === '.' || part === '..') || !filename.toLowerCase().endsWith('.png')) {
    throw new Error(`Invalid template filename: ${JSON.stringify(filename)}. Use a relative PNG path within templates/.`);
  }
  const root = path.resolve(base);
  const file = path.resolve(root, filename);
  const relative = path.relative(root, file);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error(`Invalid template filename outside templates/: ${filename}`);
  }
  for (let current = file; ; current = path.dirname(current)) {
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error(`Template path must not contain symlinks: ${filename}`);
    if (current === root) break;
  }
  return file;
}
