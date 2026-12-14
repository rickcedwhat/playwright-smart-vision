import fs from 'node:fs';
import path from 'node:path';

export function safeTemplatePath(base: string, filename: string): string {
  if (typeof filename !== 'string' || !filename || path.isAbsolute(filename) || filename.includes('\\') || filename.split('/').some(part => !part || part === '.' || part === '..') || !filename.toLowerCase().endsWith('.png')) {
    throw new Error(`Invalid template filename: ${JSON.stringify(filename)}. Use a relative PNG path within templates/.`);
  }
  const root = path.resolve(base);
  const file = path.resolve(root, filename);
  for (let current = file; current.startsWith(root); current = path.dirname(current)) {
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error(`Template path must not contain symlinks: ${filename}`);
    if (current === root) break;
  }
  return file;
}
