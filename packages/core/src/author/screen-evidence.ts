import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Rect } from '../types.js';

type Template = { image: Buffer; identity: string; variant?: string };
export type Target = { name: string; reference: Rect; templates: Template[]; errors: string[] };
export const digest = (image: Buffer) => createHash('sha256').update(image).digest('hex');

function targetRect(value: Rect): boolean {
  return [value.x, value.y, value.width, value.height].every(Number.isFinite) &&
    value.width > 0 && value.height > 0 && value.x >= 0 && value.y >= 0;
}

export async function resolveLibraryFile(directory: string, filename: string): Promise<string> {
  const requested = path.resolve(directory, filename);
  const prefix = directory + path.sep;
  if (!requested.startsWith(prefix)) throw new Error('Asset escapes its screen directory');
  const file = await fs.realpath(requested);
  if (!file.startsWith(prefix)) throw new Error('Asset escapes its screen directory');
  if (!(await fs.stat(file)).isFile()) throw new Error('Asset must be a regular file');
  return file;
}

export async function readLibraryFile(directory: string, filename: string): Promise<Buffer> {
  return fs.readFile(await resolveLibraryFile(directory, filename));
}

export async function readScreenIndex(directory: string): Promise<unknown[]> {
  const index = JSON.parse((await readLibraryFile(directory, 'index.json')).toString('utf8'));
  if (!Array.isArray(index?.elements)) throw new Error('Missing elements array in index.json');
  return index.elements;
}

export async function readTarget(directory: string, row: unknown): Promise<Target> {
  const entry = row as Partial<Rect> & { name?: unknown; filename?: unknown; variants?: unknown } | null;
  if (!entry || typeof entry.name !== 'string' || !targetRect(entry as Rect)) {
    throw new Error('Invalid target name or reference bounds');
  }
  const target: Target = { name: entry.name, reference: entry as Rect, templates: [], errors: [] };
  const templateRoot = path.join(directory, 'templates');
  const files: Array<{ filename: unknown; variant?: string }> = [
    ...(entry.filename ? [{ filename: entry.filename }] : []),
    ...Object.entries(entry.variants ?? {}).map(([variant, value]) => ({
      variant, filename: (value as { filename?: string } | null)?.filename,
    })),
  ];
  for (const { filename, variant } of files) {
    try {
      if (typeof filename !== 'string') throw new Error('Missing template filename');
      const image = await readLibraryFile(templateRoot, filename);
      target.templates.push({ image, identity: digest(image), ...(variant !== undefined && { variant }) });
    } catch (error) {
      target.errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return target;
}
