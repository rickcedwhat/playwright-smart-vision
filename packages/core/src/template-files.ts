import path from 'node:path';
import { ValueReadConfigurationError } from './types.js';

/** Preserve declaration order for equally good matches. */
export function templateFiles(name: string, input: string | readonly string[]): readonly string[] {
  const files = typeof input === 'string' ? [input] : input;
  if (!Array.isArray(files) || !files.length || Array.from(files).some(file => typeof file !== 'string' || !file.trim())) {
    throw new ValueReadConfigurationError(`Element "${name}" requires a non-empty template filename or list of filenames.`);
  }
  return files;
}

export function resolveTemplates(baseDir: string, name: string, input: string | readonly string[]) {
  const files = templateFiles(name, input).map(file => path.join(baseDir, 'templates', file));
  return files.length === 1 ? files[0]! : files;
}
