import type { ScaledAssets } from '../screen-scale.js';
import fs from 'node:fs/promises';
import { PNG } from 'pngjs';
import { probeTarget } from '../author/probe.js';
import { getOCRUtil } from '../utils/ocr.js';
import { ensureCvReady, VisionUtil } from '../utils/vision.js';
import type { WordBox } from '../text-element.js';
import type { TableColumn, TableRect, TableSnapshot } from './index.js';

/** Visual anchors are names of existing screen templates. No screen coordinates are authored here. */
export interface VisualTableDefinition {
  columns: Readonly<Record<string, string>>;
  /** Its left edge ends the last column. */
  rightBoundary: string;
  /** Its top edge ends the table body, if there is content below it. */
  bottomBoundary?: string;
}

export interface TableLandmarks {
  columns: readonly { name: string; anchor: string }[];
  rightBoundary: string;
  bottomBoundary?: string;
}

async function locateLandmarks(image: Buffer, templates: ReadonlyMap<string, readonly string[]>, references?: ScaledAssets): Promise<Map<string, TableRect>> {
  await ensureCvReady();
  const vision = new VisionUtil();
  const color = vision.loadImage(image);
  let frame: ReturnType<VisionUtil['toGrayscale']>;
  try {
    frame = vision.toGrayscale(color);
    const locations = new Map<string, TableRect>();
    for (const [name, files] of templates) {
      const images = await Promise.all(files.map(async file => {
        const bytes = await fs.readFile(file);
        return { image: references?.image(file, bytes) ?? bytes };
      }));
      const result = probeTarget(vision, frame, { templates: images, errors: [] }, { skipOversized: images.length > 1 });
      if (result.status !== 'likely match') {
        const scores = result.candidates.map(candidate => candidate.confidence.toFixed(3)).join(', ');
        const detail = [...result.errors, ...(scores ? [`candidate scores: ${scores}`] : [])].join('; ');
        throw new Error(`Table landmark "${name}" is ${result.status === 'ambiguous' ? 'ambiguous' : 'missing or uncertain'}${detail ? ` (${detail})` : ''}.`);
      }
      locations.set(name, result.candidates[0]!.bounds);
    }
    return locations;
  } finally {
    frame?.delete();
    color.delete();
  }
}

function tableGeometry(
  landmarks: TableLandmarks, locations: ReadonlyMap<string, TableRect>, image: PNG,
): { columns: TableColumn[]; bounds: TableRect } {
  const columns = landmarks.columns.map(({ name, anchor }) => ({ name, headerBounds: locations.get(anchor)! }))
    .sort((a, b) => a.headerBounds.x - b.headerBounds.x);
  const head = columns[0]!.headerBounds;
  const right = locations.get(landmarks.rightBoundary)!.x;
  const bottom = landmarks.bottomBoundary ? locations.get(landmarks.bottomBoundary)!.y : image.height;
  const top = Math.max(...columns.map(({ headerBounds }) => headerBounds.y + headerBounds.height));
  const commonTop = Math.max(...columns.map(({ headerBounds }) => headerBounds.y));
  const commonBottom = Math.min(...columns.map(({ headerBounds }) => headerBounds.y + headerBounds.height));
  if (right <= head.x || bottom <= top || commonTop >= commonBottom ||
    columns.some(({ headerBounds: rect }, i) => rect.x + rect.width > (columns[i + 1]?.headerBounds.x ?? right))) {
    throw new Error('Table landmarks do not define a single header band with non-overlapping columns and a visible body.');
  }
  return { columns, bounds: { x: head.x, y: top, width: right - head.x, height: bottom - top } };
}

function sameLine(a: WordBox, b: WordBox): boolean {
  const overlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return overlap >= Math.min(a.height, b.height) / 2;
}

function assembleRows(words: WordBox[], columns: readonly TableColumn[], bounds: TableRect): Pick<TableSnapshot, 'rows' | 'warnings'> {
  const lines: WordBox[][] = [];
  const warnings: string[] = [];
  for (const word of words.filter(word => word.text.trim()).sort((a, b) => a.y - b.y)) {
    const line = lines.find(candidate => sameLine(candidate[0]!, word));
    if (line) line.push(word);
    else lines.push([word]);
  }
  const rows = lines.map((line, index) => {
    const top = Math.min(...line.map(word => word.y));
    const bottom = Math.max(...line.map(word => word.y + word.height));
    const rowBounds = { x: bounds.x, y: bounds.y + top, width: bounds.width, height: bottom - top };
    const cells = columns.map(({ name, headerBounds }, col) => {
      const left = headerBounds.x - bounds.x;
      const right = (columns[col + 1]?.headerBounds.x ?? bounds.x + bounds.width) - bounds.x;
      const overlapping = line.filter(word => word.x < right && word.x + word.width > left);
      const crossesBoundary = overlapping.some(word => word.x < left || word.x + word.width > right);
      const tokens = crossesBoundary ? [] : overlapping.sort((a, b) => a.x - b.x);
      const confidence = tokens.length
        ? Math.min(...tokens.map(word => Math.min(100, Math.max(0, word.confidence)))) / 100
        : null;
      if (crossesBoundary) {
        warnings.push(`OCR text crosses the boundary of "${name}" in visible row ${index + 1}.`);
      } else if (confidence === null || confidence < 0.65) {
        warnings.push(`OCR has ${confidence === null ? 'no text' : 'low confidence'} for "${name}" in visible row ${index + 1}.`);
      }
      return {
        column: name, text: tokens.map(word => word.text.trim()).join(' '),
        bounds: { ...rowBounds, x: bounds.x + left, width: right - left }, confidence,
      };
    });
    return { bounds: rowBounds, cells };
  });
  if (!rows.length) warnings.push('OCR found no visible table rows.');
  return { rows, warnings };
}

/** Resolve geometry and OCR from the same screenshot. Bounds are screenshot pixels. */
export async function readVisualTable(
  image: Buffer, landmarks: TableLandmarks, templates: ReadonlyMap<string, readonly string[]>, references?: ScaledAssets,
): Promise<TableSnapshot> {
  const locations = await locateLandmarks(image, templates, references);
  const frame = PNG.sync.read(image);
  const { columns, bounds } = tableGeometry(landmarks, locations, frame);
  const crop = new PNG({ width: bounds.width, height: bounds.height });
  PNG.bitblt(frame, crop, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0);
  const words = await (await getOCRUtil()).extractPageWords(PNG.sync.write(crop));
  return { bounds, columns, ...assembleRows(words, columns, bounds) };
}
