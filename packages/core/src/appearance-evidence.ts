import { realpath } from 'node:fs/promises';
import path from 'node:path';
import type { PNG } from 'pngjs';
import type { StorageElement } from './configure.js';
import type { Rect } from './types.js';
import { observeFrame } from './author/detect.js';
import { containedRatio, unionRects } from './author/geometry.js';
import type { OcrWord } from './author/labels.js';
import type { Observation } from './author/observations.js';
import { probeImage } from './author/probe.js';
import { readScreenIndex, readTarget, resolveScreenDirectory } from './author/screen-evidence.js';
import { screenParts } from './author/storage.js';
import { findTemplateSuggestions } from './template-suggestions.js';
import { getOcrStrategy, OCRUtil } from './utils/ocr.js';
import { withOcrTimeout } from './ocr-timeout.js';

type Row = StorageElement & Rect;
type Landmark = { name: string; confidence: number; bounds: Rect; reference: Rect };
const normalize = (text: string) => text.trim().replace(/\s+/g, ' ');
function rect({ x, y, width, height }: Rect): Rect { return { x, y, width, height }; }

// Align each phrase to its first word. An unrelated word on another baseline
// should neither split the phrase nor join distant columns into one reading.
function phraseAt(sorted: OcrWord[], start: number, phrase: string[]): OcrWord[] | undefined {
  const first = sorted[start]!;
  if (normalize(first.text) !== phrase[0]) return;
  const words = [first];
  const center = first.y + first.height / 2;
  for (let i = start + 1; i < sorted.length; i++) {
    const next = sorted[i]!;
    const prev = words.at(-1)!;
    if (next.x - (prev.x + prev.width) > Math.max(16, prev.height)) break;
    if (Math.abs(next.y + next.height / 2 - center) > 6) continue;
    if (normalize(next.text) !== phrase[words.length]) break;
    words.push(next);
    if (words.length === phrase.length) return words;
  }
}

// Full-frame words outside Detect regions are separate observations. Reassemble
// exact phrases for ambiguity checks without changing public word or crop IDs.
function matchingRegions(texts: string[], observations: Observation[]) {
  const matches = observations.filter(o => [o.detected, o.words.map(w => w.text).join(' ')]
    .some(value => value && texts.includes(normalize(value))));
  const phrases = texts.filter(text => text.includes(' ')).map(text => text.split(' '));
  if (!phrases.length) return matches;

  const fullFrame = observations.flatMap(o => o.words).sort((a, b) => a.x - b.x);
  for (const phrase of phrases) {
    for (let i = 0; i <= fullFrame.length - phrase.length; i++) {
      const words = phraseAt(fullFrame, i, phrase);
      if (!words) continue;
      const bounds = unionRects(words);
      // A label can own both words even when their union extends past its edge.
      // Compare the original word objects so a distant copy still counts.
      if (matches.some(m => words.every(word => m.words.includes(word)) ||
        containedRatio(bounds, m.bounds) >= .9)) continue;
      // Split words can veto an edit but cannot establish identity on their own.
      matches.push({ id: 'phrase' + (matches.length + 1), bounds, words, status: 'uncertain' });
    }
  }
  return matches;
}

export function compareAppearance(reference: Rect, texts: string[], observations: Observation[], landmarks: Landmark[]) {
  const matches = matchingRegions(texts, observations);
  const evidence = { texts, observations: matches, landmarks };
  const [match] = matches;
  if (!match || matches.length !== 1 || match.status !== 'read') {
    return { ...evidence, status: match ? 'ambiguous' : 'missing' } as const;
  }
  // Translate the saved layout using independent visual evidence, even when the window moved.
  const regions = landmarks.map(({ bounds, reference: saved }) => ({
    ...rect(reference), x: reference.x + bounds.x - saved.x, y: reference.y + bounds.y - saved.y,
  }));
  const bounds = regions[0];
  if (!bounds || regions.some(region => containedRatio(match.bounds, region) < .9)) {
    return { ...evidence, status: 'unconfirmed' } as const;
  }
  return { ...evidence, status: 'possible appearance', bounds } as const;
}

async function diagnosticTarget(directory: string, row: Row) {
  const target = await readTarget(directory, row, 2_000_000);
  if (target.errors.length || !target.templates.length) return;
  for (const { image } of target.templates) {
    if (image.length < 24 || image.toString('hex', 0, 8) !== '89504e470d0a1a0a') return;
    const width = image.readUInt32BE(16), height = image.readUInt32BE(20);
    if (!width || !height || width > 4096 || height > 4096 || width * height > 500_000) return;
  }
  return target;
}

export async function inspectAppearance(root: string, screen: string, element: string, image: Buffer,
  source: PNG, files: string[]) {
  // Bound the wait and stop scheduling work if an in-flight OCR pass overruns.
  return withOcrTimeout(3000, async signal => {
    if (source.width * source.height > 4_000_000) return;
    let directory = root;
    for (const part of screenParts(screen)) directory = await resolveScreenDirectory(directory, part);
    const rows = (await readScreenIndex(directory)) as Row[];
    const entries = rows.filter(r => r.name === element);
    if (entries.length !== 1) return;
    const row = entries[0];
    if (!row || row.capture || row.section || !['label', 'button', 'link', 'tab'].includes(row.type ?? '')) return;
    if (files.length > 4 || Object.keys(row.variants ?? {}).length > 4) return;
    const target = await diagnosticTarget(directory, row);
    if (!target || target.templates.length !== files.length) return;
    // A manually bound screen can share a name with a different stored target.
    const requested = new Set(await Promise.all(files.map(file => realpath(file))));
    if (target.templates.some(t => !requested.has(path.join(directory, t.path)))) return;
    const distance = (r: Row) => Math.hypot(r.x - row.x, r.y - row.y);
    const nearby = rows.filter(r => r.name !== element && !r.capture && r.filename && !r.variants &&
      distance(r) <= 400 && !containedRatio(row, r)).sort((a, b) => distance(a) - distance(b)).slice(0, 3);
    if (!nearby.length) return;

    const texts = new Set<string>();
    const language = getOcrStrategy()?.language ?? 'eng';
    const ocr = await OCRUtil.forDiagnostics(language, signal);
    let observations: Observation[];
    try {
      for (const template of target.templates) {
        signal.throwIfAborted();
        const read = await ocr.extractDetailedText(template.image);
        const text = normalize(read.text);
        if (read.confidence >= 80 && /\p{L}{3}/u.test(text)) texts.add(text);
      }
      if (!texts.size) return;
      signal.throwIfAborted();
      observations = await observeFrame(image, language, ocr, signal);
    } finally { await ocr.terminate(); }
    const landmarks: Landmark[] = [];
    for (const neighbor of nearby) {
      signal.throwIfAborted();
      const anchor = await diagnosticTarget(directory, neighbor);
      if (!anchor) continue;
      signal.throwIfAborted();
      const probe = await probeImage(image, anchor);
      const best = probe.candidates[0];
      if (probe.status === 'likely match' && best && best.confidence >= .95) {
        landmarks.push({ name: neighbor.name, confidence: best.confidence, bounds: best.bounds, reference: rect(neighbor) });
      }
    }
    const result = compareAppearance(row, [...texts], observations, landmarks);
    if (result.status !== 'possible appearance') return result;
    if (!Object.values(result.bounds).every(Number.isInteger)) return;
    if (containedRatio(result.bounds, { x: 0, y: 0, width: source.width, height: source.height }) !== 1) return;
    signal.throwIfAborted();
    const library = await findTemplateSuggestions(root, source, result.bounds, { screen, element, files });
    return { ...result, status: library.matches.length ? 'saved match' as const : result.status, library };
  });
}
