import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export function treeHash(dir, include = () => true) {
  if (fs.lstatSync(dir).isSymbolicLink()) throw new Error('Fingerprint root must not be a symlink.');
  const digest = crypto.createHash('sha256');
  const walk = folder => fs.readdirSync(folder, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name)).forEach(entry => {
    const file = path.join(folder, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Recovery baseline must not contain symlinks.');
    if (!include(file)) return;
    if (entry.isDirectory()) walk(file);else digest.update(path.relative(dir,file)+'\0'+hash(file)+'\n');
  });
  walk(dir);return digest.digest('hex');
}
