import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { screenDir } from './storage.js';

export interface CaptureOptions {
  /** Omit to use the screen's default blank.png. */
  capture?: string;
}

export function captureDirectory(dir: string, capture?: string): string {
  if (capture === undefined) return dir;
  if (typeof capture !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(capture)) {
    throw new Error('Use a lowercase capture name containing letters, numbers, hyphens or underscores.');
  }
  const root = path.join(dir, 'captures');
  const source = path.join(root, capture);
  for (const entry of [dir, root, source, ...['blank.png', 'boxes.json', 'boxes-annotated.png'].map(file => path.join(source, file))]) {
    if (fs.lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`Capture path must not contain symlinks: ${entry}`);
    }
  }
  return source;
}

/** Add a PNG reference to an existing screen without replacing its default reference. */
export function saveScreenCapture(name: string, capture: string, screenshot: Buffer): void {
  const dir = screenDir(name);
  if (!fs.existsSync(path.join(dir, 'blank.png'))) throw new Error(`Screen "${name}" has no default capture.`);
  const destination = captureDirectory(dir, capture);
  if (destination === dir) throw new Error('Provide a name for the alternate capture.');
  PNG.sync.read(screenshot);
  fs.mkdirSync(destination, { recursive: true });
  fs.writeFileSync(path.join(destination, 'blank.png'), screenshot, { flag: 'wx' });
}
