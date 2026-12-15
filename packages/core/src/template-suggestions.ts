import { readdir, realpath, readFile } from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { readScreenIndex, resolveLibraryFile, resolveScreenDirectory } from './author/screen-evidence.js';
import type { Rect } from './types.js';
import { ensureCvReady, VisionUtil } from './utils/vision.js';

interface Suggestion {
  screen: string;
  element: string;
  variant?: string;
  template: string;
  confidence: number;
  bounds: Rect;
}

export interface Search {
  matches: Suggestion[];
  examined: number;
  complete: boolean;
}

function grayscale(vision: VisionUtil, png: Buffer) {
  const color = vision.loadImage(png);
  try { return vision.toGrayscale(color); }
  finally { color.delete(); }
}

function overlap(a: Rect, b: Rect) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, width) * Math.max(0, height) / (a.width * a.height);
}

function* appearances(row: unknown) {
  const entry = row as { name?: unknown; filename?: unknown; variants?: unknown } | null;
  if (!entry || typeof entry.name !== 'string') return;
  if (typeof entry.filename === 'string') yield { element: entry.name, filename: entry.filename };
  for (const [variant, option] of Object.entries(entry.variants ?? {})) {
    const filename = (option as { filename?: unknown } | null)?.filename;
    if (typeof filename === 'string') yield { element: entry.name, filename, variant };
  }
}

/** Advisory only. Search a small neighborhood because a wrong label can shift the best match. */
export async function findTemplateSuggestions(
  root: string, source: PNG, candidate: Rect, requested: { screen: string; element: string; files: string[] },
): Promise<Search> {
  const result: Search = { matches: [], examined: 0, complete: true };
  const deadline = Date.now() + 600;
  const excluded = new Set(await Promise.all(requested.files.map(file => realpath(file).catch(() => path.resolve(file)))));
  const screens = (await readdir(root, { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name).sort();
  screens.sort((a, b) => Number(b === requested.screen) - Number(a === requested.screen));
  await ensureCvReady();
  const vision = new VisionUtil();
  const x = Math.max(0, candidate.x - 32);
  const y = Math.max(0, candidate.y - 32);
  const width = Math.min(source.width, candidate.x + candidate.width + 32) - x;
  const height = Math.min(source.height, candidate.y + candidate.height + 32) - y;
  const crop = new PNG({ width, height });
  PNG.bitblt(source, crop, x, y, width, height, 0, 0);
  const gray = grayscale(vision, PNG.sync.write(crop));

  async function compare(file: string) {
    const png = await readFile(file);
    // Reject mismatched dimensions before decoding a potentially large image.
    const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
    if (w < candidate.width * .75 || w > candidate.width * 1.25 || w > width ||
        h < candidate.height * .75 || h > candidate.height * 1.25 || h > height) return;
    const template = grayscale(vision, png);
    try {
      let min = 255, max = 0;
      for (const value of template.data as Uint8Array) {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
      if (max - min < 16) return; // Flat images can score 1 with normalized correlation.
      const match = vision.matchTemplate(gray, template);
      const bounds = { ...match.rect, x: x + match.rect.x, y: y + match.rect.y };
      if (match.confidence >= .95 && overlap(candidate, bounds) >= .6) {
        return { confidence: match.confidence, bounds };
      }
    } finally { template.delete(); }
  }

  try {
    for (const screen of screens) {
      if (Date.now() >= deadline) { result.complete = false; break; }
      const directory = await resolveScreenDirectory(root, screen).catch(() => undefined);
      const rows = directory && await readScreenIndex(directory).catch(() => undefined);
      if (!directory || !rows) { result.complete = false; continue; }
      for (const row of rows) {
        for (const option of appearances(row)) {
          if (screen === requested.screen && option.element === requested.element) continue;
          if (Date.now() >= deadline || result.examined >= 200) { result.complete = false; return result; }
          result.examined++;
          try {
            const file = await resolveLibraryFile(path.join(directory, 'templates'), option.filename);
            if (excluded.has(file)) continue;
            const match = await compare(file);
            if (match) result.matches.push({
              screen, element: option.element, template: file, ...match,
              ...(option.variant !== undefined && { variant: option.variant }),
            });
          } catch { result.complete = false; }
        }
      }
    }
    return result;
  } finally {
    gray.delete();
    result.matches.sort((a, b) => b.confidence - a.confidence);
    result.matches = result.matches.slice(0, 3);
  }
}
