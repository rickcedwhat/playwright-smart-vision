import fs from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { LocatorScope, type OcrLocator } from '../ocr-locator.js';
import { getOcrStrategy, OCRUtil } from '../utils/ocr.js';
import type { Rect } from '../types.js';
import { captureDirectory } from './captures.js';
import { containedRatio, type DetectedBox, type BoxCluster } from './geometry.js';
import type { DetectedLabel, OcrWord } from './labels.js';
import { digest, readLibraryFile, resolveScreenDirectory } from './screen-evidence.js';
import { screenParts, storageRoot } from './storage.js';

export type ObservationInput = (
  | { screenshot: string; screen?: never; capture?: never }
  | { screen: string; capture?: string; screenshot?: never }
) & {
  /** Explicitly choose the full-frame word pass. Never inherited from live tests. */
  locator?: OcrLocator;
};

export interface Observation {
  /** bN = Detect box, lN = Detect label, wN = additional word. Local to this report. */
  id: string;
  bounds: Rect;
  detected?: string;
  confidence?: number;
  /** Full-frame OCR in reading order. Confidence is recognition only, 0–100. */
  words: OcrWord[];
  status: 'missing' | 'uncertain' | 'conflict' | 'read';
}

type Geometry = {
  width: number;
  height: number;
  boxes: DetectedBox[];
  boxValues: Map<number, { text: string; confidence: number }>;
  labels: DetectedLabel[];
  clusters: BoxCluster[];
};

export interface ObservationReport {
  sha256: string;
  width: number;
  height: number;
  language: string;
  sources: { detected: string; words: string };
  observations: Observation[];
  clusters: BoxCluster[];
  /** Original pixels for this observation, even if the source file is replaced. */
  crop(id: string): Buffer;
}

function rect({ x, y, width, height }: Rect): Rect {
  return { x, y, width, height };
}

// Locators may return words in arbitrary order. Compare rows top to bottom
// and words left to right so small differences in baseline do not imply conflict.
function readingOrder(words: OcrWord[]): OcrWord[] {
  const center = (word: OcrWord) => word.y + word.height / 2;
  const lines: OcrWord[][] = [];
  for (const word of [...words].sort((a, b) => center(a) - center(b))) {
    const row = lines.at(-1);
    if (row && center(word) - center(row[0]!) <= 6) row.push(word);
    else lines.push([word]);
  }
  return lines.flatMap((row) => row.sort((a, b) => a.x - b.x));
}

export function observationsFor(frame: Geometry, words: OcrWord[]): Observation[] {
  const regions = [
    ...frame.boxes.map((box) => ({
      id: 'b' + box.id,
      bounds: rect(box),
      detected: box.value,
      confidence: frame.boxValues.get(box.id)?.confidence,
    })),
    ...frame.labels.map((label) => ({
      id: 'l' + label.id,
      bounds: rect(label),
      detected: label.text,
      confidence: label.confidence,
    })),
  ];
  const detectedRegions = regions.slice();
  const grouped = new Map<string, OcrWord[]>();
  for (const [i, word] of words.entries()) {
    if (!word.text.trim()) continue;
    // Keep one observation for an existing region only when most of the
    // word is inside it. Never collapse repeated strings by text.
    const region = detectedRegions.find((r) => containedRatio(word, r.bounds) >= 0.6);
    const id = region?.id ?? 'w' + (i + 1);
    if (!region) regions.push({ id, bounds: rect(word), detected: undefined, confidence: undefined });
    const list = grouped.get(id) ?? [];
    list.push(word);
    grouped.set(id, list);
  }
  return regions.map(({ id, bounds, detected, confidence }) => {
    const matches = readingOrder(grouped.get(id) ?? []);
    const texts = matches.map((w) => w.text);
    const conflict = detected && texts.length && detected !== texts.join(' ');
    const uncertain = (confidence ?? 100) < 70 || matches.some((w) => w.confidence < 70);
    return {
      id,
      bounds,
      ...(detected && { detected }),
      ...(confidence !== undefined && { confidence }),
      words: matches,
      status: conflict ? 'conflict' : uncertain ? 'uncertain' : detected || texts.length ? 'read' : 'missing',
    };
  });
}

type Analysis = Omit<ObservationReport, 'crop'>;
// Only one built-in frame. Custom provider settings can change independently.
let last: Analysis | undefined;

async function readSavedCapture(screen: string, capture?: string): Promise<Buffer> {
  if (typeof screen !== 'string' || path.win32.parse(screen).root) {
    throw new Error('invalid screen name: expected a relative screen path');
  }
  let directory = storageRoot();
  // Validate every component before descending, including intermediate symlinks.
  for (const part of screenParts(screen)) {
    directory = await resolveScreenDirectory(directory, part);
  }
  return readLibraryFile(captureDirectory(directory, capture), 'blank.png');
}

export async function observe(
  input: ObservationInput,
  analyze: (png: Buffer, language: string) => Promise<Geometry>,
): Promise<ObservationReport> {
  if (input.screenshot !== undefined && (input.screen !== undefined || input.capture !== undefined)) {
    throw new Error('Choose either a screenshot or a saved screen capture.');
  }
  const { locator } = input;
  const language = getOcrStrategy()?.language ?? 'eng';
  const png =
    input.screenshot !== undefined
      ? await fs.readFile(input.screenshot)
      : await readSavedCapture(input.screen, input.capture);
  const sha256 = digest(png);
  let data = !locator && last?.sha256 === sha256 && last.language === language ? last : undefined;
  if (!data) {
    const geometry = await analyze(png, language);
    let words: OcrWord[];
    if (locator) {
      const scope = new LocatorScope(locator, language);
      try {
        words = await scope.words(Buffer.from(png));
      } finally {
        await scope.dispose();
      }
    } else {
      const ocr = new OCRUtil(language);
      try {
        words = await ocr.extractPageWords(png);
      } finally {
        await ocr.terminate();
      }
    }
    data = {
      sha256,
      language,
      width: geometry.width,
      height: geometry.height,
      clusters: geometry.clusters,
      sources: { detected: 'Detect (OpenCV + Tesseract)', words: locator?.name ?? 'Tesseract' },
      observations: observationsFor(geometry, words),
    };
    if (!locator) last = data;
  }
  const bounds = new Map(data.observations.map((row) => [row.id, row.bounds]));
  let decoded: PNG | undefined;
  return {
    ...structuredClone(data),
    crop(id) {
      const box = bounds.get(id);
      if (!box) throw new Error(`Unknown observation "${id}"`);
      decoded ??= PNG.sync.read(png);
      const x = Math.floor(box.x),
        y = Math.floor(box.y);
      const width = Math.min(decoded.width, Math.ceil(box.x + box.width)) - x;
      const height = Math.min(decoded.height, Math.ceil(box.y + box.height)) - y;
      const crop = new PNG({ width, height });
      PNG.bitblt(decoded, crop, x, y, width, height, 0, 0);
      return PNG.sync.write(crop);
    },
  };
}
