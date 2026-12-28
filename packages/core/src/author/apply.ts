import { readPng } from './validate-templates.js';
import { isCheckboxRegion, stateFiles, type CheckboxStates } from '../checkbox-states.js';
import { enabledFlag } from '../template-files.js';
import { safeTemplatePath } from '../template-path.js';
import { captureDirectory } from './captures.js';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { Charset, OcrSource } from '../utils/ocr.js';
import {
  cellRunsToRects,
  evenHorizontalSlices,
  expandLeftForLabel,
  findAlignedCells,
  insetRect,
  kebab,
  sectionParentName,
  sectionTemplateStem,
  ocrRectFromBoxes,
  valueBoxesForOcr,
  relativeToCrop,
  sliceRectHorizontal,
  unionRects,
  type DetectedBox,
} from './geometry.js';
import type { BoxesFile } from './detect.js';
import type { DetectedLabel } from './labels.js';
import { screenDir } from './storage.js';
import { writeScreenCatalog, screenCatalogPath } from './catalog.js';

export interface AuthoringRect { x: number; y: number; width: number; height: number }
export type AuthoringVariants = Record<string, { filename: string; enabled?: boolean }>;
export type AuthoringReady = string | string[] | { any: string[] };
export interface AuthoringRefinements {
  /** Relative to the template anchor; null requests generated geometry. */
  ocrRect?: AuthoringRect | null;
  /** Files relative to templates/. null explicitly removes inherited states. */
  variants?: AuthoringVariants | null;
}
export interface ApplyScreenOptions {
  /** Validate/build in a temporary directory without changing authored files. */
  dryRun?: boolean;
  /** Optional generated catalog OCR defaults, committed with the screen. */
  catalogDefaults?: Record<string, unknown>;
  /** Only after reviewing refinements against changed geometry. */
  confirmLayoutChange?: boolean;
}

export interface FirstPassPart {
  name: string;
  type?: string;
  /** Explicit value rectangle relative to the parent crop. */
  rect?: AuthoringRect | null;
  /** Detected box. Omit to split the parent field box left-to-right. */
  boxId?: number;
  /** Optional 0–1 span of the parent field union when boxId is omitted. */
  start?: number;
  end?: number;
  charset?: string | Charset;
  swaps?: Record<string, string | string[]>;
  overflow?: string;
  read?: string;
  ocrSource?: OcrSource;
}

export interface FirstPassElement extends AuthoringRefinements {
  /** Shared state images in templates/. null removes a previous mapping. */
  checkboxStates?: CheckboxStates | null;
  /** Source capture for this element’s box and label IDs. */
  capture?: string;
  /** Optional box IDs for displaying this same target on other named captures. */
  captureBoxIds?: Record<string, number[]>;
  name: string;
  type?: string;
  section?: string | null;
  boxIds: number[];
  /** Detected label ids to union into the crop (any side of the control). */
  labelIds?: number[];
  parts?: FirstPassPart[];
  charset?: string | Charset;
  swaps?: Record<string, string | string[]>;
  overflow?: string;
  /** How to read the value: `ocr` (default) or `clipboard`. */
  read?: string;
  ocrSource?: OcrSource;
  options?: string[];
  /** If true and labelIds is empty, grow the crop left (legacy). Default is box-only. */
  includeLabel?: boolean;
}

export interface FirstPassSection extends AuthoringRefinements {
  name: string;
  boxIds: number[];
}

export interface FirstPass {
  ready?: AuthoringReady | null;
  screen?: { name?: string; width?: number; height?: number };
  notes?: string[];
  unknowns?: string[];
  sections?: FirstPassSection[];
  elements: FirstPassElement[];
}

export interface AppliedSection {
  name: string;
  filename: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AppliedElement {
  checkboxStates?: CheckboxStates;
  capture?: string;
  captureRects?: Record<string, AuthoringRect>;
  name: string;
  filename?: string;
  variants?: AuthoringVariants;
  /** Generated baselines distinguish derived geometry from later runtime edits. */
  authoring?: {
    layout: string;
    generatedOcrRect?: AuthoringRect;
    generatedParts: Array<{ name: string; rect: AuthoringRect }>;
  };
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  boxIds?: number[];
  labelIds?: number[];
  charset?: string | Charset;
  swaps?: Record<string, string | string[]>;
  overflow?: string;
  read?: string;
  ocrSource?: OcrSource;
  options?: string[];
  section?: string;
  ocrRect?: { x: number; y: number; width: number; height: number };
  parts?: Array<{
    name: string;
    type?: string;
    x: number;
    y: number;
    width: number;
    height: number;
    charset?: string | Charset;
    swaps?: Record<string, string | string[]>;
    overflow?: string;
    read?: string;
  ocrSource?: OcrSource;
  }>;
}

export interface ApplyScreenResult {
  dir: string;
  indexPath: string;
  firstPassPath: string;
  elements: AppliedElement[];
  warnings: string[];
  index: ReturnType<typeof toIndex>;
}

function cropPng(pngBuffer: Buffer, x: number, y: number, width: number, height: number): Buffer {
  const png = PNG.sync.read(pngBuffer);
  const sx = Math.max(0, Math.round(x));
  const sy = Math.max(0, Math.round(y));
  const sw = Math.max(1, Math.min(png.width - sx, Math.round(width)));
  const sh = Math.max(1, Math.min(png.height - sy, Math.round(height)));
  const out = new PNG({ width: sw, height: sh });
  for (let row = 0; row < sh; row++) {
    const src = ((sy + row) * png.width + sx) * 4;
    out.data.set(png.data.subarray(src, src + sw * 4), row * sw * 4);
  }
  return PNG.sync.write(out);
}

function padRect(rect: { x: number; y: number; width: number; height: number }, pad: number) {
  return {
    x: Math.max(0, rect.x - pad),
    y: Math.max(0, rect.y - pad),
    width: rect.width + pad * 2,
    height: rect.height + pad * 2,
  };
}

/** Union of assigned boxes + labels. Left-grow only when includeLabel is true and no labelIds. */
function cropForElement(
  el: FirstPassElement,
  boxes: DetectedBox[],
  fieldBoxes: DetectedBox[],
  labelRects: DetectedLabel[],
  png: { width: number; height: number; data: Buffer | Uint8Array },
  extraBoxes: DetectedBox[] = [],
) {
  const joined = [...fieldBoxes, ...labelRects, ...extraBoxes];
  if (!joined.length) return undefined;
  if (labelRects.length) return padRect(unionRects(joined), 4);
  if (el.includeLabel === true && fieldBoxes.length) {
    const grown = expandLeftForLabel(boxes, fieldBoxes, 8, 140, png);
    return extraBoxes.length ? unionRects([grown, ...extraBoxes]) : grown;
  }
  if (extraBoxes.length) return padRect(unionRects(joined), 2);
  return unionRects(fieldBoxes);
}

function toIndex(name: string, elements: AppliedElement[], sections: AppliedSection[], ready?: AuthoringReady) {
  return {
    name,
    ...(ready !== undefined ? { ready } : {}),
    sections,
    elements,
  };
}

function columnMeans(png: { width: number; height: number; data: Buffer | Uint8Array }, rect: { x: number; y: number; width: number; height: number }): number[] {
  const y0 = Math.max(0, Math.round(rect.y) + 2);
  const y1 = Math.min(png.height, Math.round(rect.y + rect.height) - 2);
  const rows = Math.max(1, y1 - y0);
  const x0 = Math.round(rect.x);
  const width = Math.round(rect.width);
  const means: number[] = [];
  for (let dx = 0; dx < width; dx++) {
    const x = x0 + dx;
    if (x < 0 || x >= png.width) {
      means.push(0);
      continue;
    }
    let sum = 0;
    for (let y = y0; y < y1; y++) {
      const i = (y * png.width + x) * 4;
      sum += (png.data[i]! + png.data[i + 1]! + png.data[i + 2]!) / 3;
    }
    means.push(sum / rows);
  }
  return means;
}

function resolveParts(
  specs: FirstPassPart[],
  fieldBoxes: DetectedBox[],
  crop: { x: number; y: number; width: number; height: number },
  byId: Map<number, DetectedBox>,
  png?: { width: number; height: number; data: Buffer | Uint8Array },
  prevParts?: AppliedElement['parts'],
): NonNullable<AppliedElement['parts']> {
  if (!specs.length || !fieldBoxes.length) return [];
  const union = unionRects(fieldBoxes);
  const namesOnly = specs.every((part) => part.boxId == null);
  let cells: ReturnType<typeof cellRunsToRects> = [];
  if (namesOnly && png && specs.every((part) => part.start == null && part.end == null)) {
    const runs = findAlignedCells(columnMeans(png, union), specs.length);
    if (runs) cells = cellRunsToRects(union, runs);
  }
  const even = namesOnly && !cells.length
    ? evenHorizontalSlices(insetRect(union, 2), specs.length)
    : [];
  const prevByName = new Map((prevParts || []).map((part) => [part.name, part]));
  const out: NonNullable<AppliedElement['parts']> = [];
  for (let i = 0; i < specs.length; i++) {
    const part = specs[i]!;
    let rect;
    if (part.boxId != null) {
      const box = byId.get(part.boxId);
      if (!box) continue;
      rect = insetRect(box, 2);
    } else if (part.start != null && part.end != null) {
      rect = sliceRectHorizontal(insetRect(union, 2), part.start, part.end);
    } else if (cells[i]) {
      rect = cells[i]!;
    } else if (even[i]) {
      rect = even[i]!;
    } else if (part.rect) {
      rect = { ...part.rect, x: crop.x + part.rect.x, y: crop.y + part.rect.y };
    } else {
      continue;
    }
    const prev = prevByName.get(part.name);
    const row: NonNullable<AppliedElement['parts']>[number] = {
      name: part.name,
      ...relativeToCrop(rect, crop),
    };
    const type = part.type ?? prev?.type;
    const charset = part.charset ?? prev?.charset;
    const swaps = part.swaps ?? prev?.swaps;
    const overflow = part.overflow ?? prev?.overflow;
    const read = part.read ?? prev?.read;
    const ocrSource = part.ocrSource ?? prev?.ocrSource;
    if (type) row.type = type;
    if (charset) row.charset = charset;
    if (swaps) row.swaps = swaps;
    if (overflow) row.overflow = overflow;
    if (read) row.read = read;
    if (ocrSource) row.ocrSource = ocrSource;
    out.push(row);
  }
  return out;
}

function readPreviousIndex(dir: string): Map<string, AppliedElement> {
  const indexPath = path.join(dir, 'index.json');
  if (!fs.existsSync(indexPath)) return new Map();
  const raw = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as { elements?: AppliedElement[] };
  if (!Array.isArray(raw.elements)) throw new Error('Existing index.json has no elements array; repair it before Apply.');
  return new Map(raw.elements.map((el) => [el.name, el]));
}

function pickOption<T>(next: T | undefined, prev: T | undefined): T | undefined {
  return next !== undefined ? next : prev;
}

function rectOnly(rect: AuthoringRect): AuthoringRect {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}
function sameRect(a?: AuthoringRect, b?: AuthoringRect): boolean {
  return Boolean(a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
}
function clampRect(rect: AuthoringRect, width: number, height: number): AuthoringRect {
  return { x: rect.x, y: rect.y, width: Math.min(rect.width, width - rect.x), height: Math.min(rect.height, height - rect.y) };
}
function validateRect(rect: AuthoringRect, label: string): void {
  if (!rect || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(rect[key as keyof AuthoringRect])) || rect.width <= 0 || rect.height <= 0) {
    throw new Error(`${label}: expected a finite rectangle with positive width/height.`);
  }
}
function validateRelativeRect(rect: AuthoringRect, anchor: AuthoringRect, width: number, height: number, label: string): void {
  validateRect(rect, label);
  if (anchor.x + rect.x < 0 || anchor.y + rect.y < 0 || anchor.x + rect.x + rect.width > width || anchor.y + rect.y + rect.height > height) {
    throw new Error(`${label}: value region extends outside the reference screenshot.`);
  }
}
function validateVariantMap(variants: AuthoringVariants, label: string): void {
  if (!variants || typeof variants !== 'object' || Array.isArray(variants)) throw new Error(`${label}.variants must be a map of names to { filename }.`);
  for (const [name, value] of Object.entries(variants)) {
    if (!name.trim() || !value || typeof value !== 'object' || typeof value.filename !== 'string') throw new Error(`${label}: invalid variant ${JSON.stringify(name)}.`);
    enabledFlag(`${label}.${name}`, value.enabled);
    safeTemplatePath('/templates', value.filename);
  }
}
function validateReady(ready: AuthoringReady | undefined, names: string[]): void {
  if (ready === undefined) return;
  const required = typeof ready === 'string' ? [ready] : Array.isArray(ready) ? ready : ready && Array.isArray(ready.any) ? ready.any : [];
  if (!required.length || required.some(name => typeof name !== 'string' || !names.includes(name))) throw new Error('ready must reference existing element names (string, array, or { any: [...] }).');
}
function validateReadOptions(record: { type?: unknown; charset?: unknown; swaps?: unknown; read?: unknown; ocrSource?: unknown; overflow?: unknown; options?: unknown }, label: string): void {
  if (record.type !== undefined && (typeof record.type !== 'string' || !record.type)) throw new Error(`${label}.type must be a nonempty string.`);
  if (record.ocrSource !== undefined && !['changes', 'live'].includes(record.ocrSource as string)) throw new Error(`${label}.ocrSource must be changes or live.`);
  if (record.read !== undefined && !['ocr', 'clipboard'].includes(record.read as string)) throw new Error(`${label}.read must be ocr or clipboard.`);
  if (record.overflow !== undefined && !['none', 'left', 'right', 'start', 'end', 'both'].includes(record.overflow as string)) throw new Error(`${label}.overflow is invalid.`);
  if (record.options !== undefined && (!Array.isArray(record.options) || record.options.some(value => typeof value !== 'string'))) throw new Error(`${label}.options must be an array of strings.`);
  if (record.charset !== undefined && typeof record.charset !== 'string') {
    const charset = record.charset as { only?: unknown; exclude?: unknown } | null;
    if (!charset || !Array.isArray(charset.only) || !charset.only.length || charset.only.some(value => typeof value !== 'string') || (charset.exclude !== undefined && (!Array.isArray(charset.exclude) || charset.exclude.some(value => typeof value !== 'string')))) throw new Error(`${label}.charset must be a name or { only: string[], exclude?: string[] }.`);
  }
  if (record.swaps !== undefined && (!record.swaps || typeof record.swaps !== 'object' || Array.isArray(record.swaps) || Object.values(record.swaps).some(value => typeof value !== 'string' && (!Array.isArray(value) || value.some(item => typeof item !== 'string'))))) throw new Error(`${label}.swaps must map strings to strings or string arrays.`);
}
function captureGeometry(file: BoxesFile, width: number, height: number) {
  if (!file || !Array.isArray(file.boxes)) throw new Error('boxes.json needs a boxes array from detectScreen() or writeBoxes().');
  const validateBoxes = (boxes: DetectedBox[], label: string) => {
    const ids = new Set<number>();
    for (const box of boxes) {
      validateRect(box, `${label} ${box?.id}`);
      if (!Number.isInteger(box.id) || ids.has(box.id)) throw new Error(`${label}: duplicate or invalid ID ${box.id}.`);
      if (box.x < 0 || box.y < 0 || box.x + box.width > width || box.y + box.height > height) throw new Error(`${label} ${box.id}: outside reference screenshot.`);
      ids.add(box.id);
    }
    return ids;
  };
  const ids = validateBoxes(file.boxes, 'box');
  if (file.labels !== undefined && !Array.isArray(file.labels)) throw new Error('boxes.json labels must be an array.');
  const labels = validateBoxes(file.labels || [], 'label');
  return { ids, labels };
}

function readCaptureBoxes(dir: string, { width, height }: { width: number; height: number }) {
  const file = JSON.parse(fs.readFileSync(path.join(dir, 'boxes.json'), 'utf8')) as BoxesFile;
  const geometry = captureGeometry(file, width, height);
  return {
    boxes: file.boxes, ...geometry,
    byId: new Map(file.boxes.map(box => [box.id, box])),
    byLabel: new Map((file.labels || []).map(label => [label.id, label])),
  };
}

function validateInputs(pass: FirstPass, getCapture: (capture?: string) => ReturnType<typeof readCaptureBoxes>): void {
  if (!pass || !Array.isArray(pass.elements) || !pass.elements.length) throw new Error('first-pass.json needs a nonempty elements array with boxIds; runtime rectangles alone are not authoring input.');
  const references = (values: number[], available: Set<number>, label: string, required = false) => {
    if (!Array.isArray(values) || (required && !values.length) || values.some(id => !available.has(id))) throw new Error(`${label}: use existing ${label.includes('label') ? 'label' : 'box'} IDs from boxes.json.`);
  };
  const safeName = (name: string, label: string) => {
    if (typeof name !== 'string' || !name.trim() || !kebab(name)) throw new Error(`${label}: a nonempty name is required.`);
  };
  if (pass.sections !== undefined && !Array.isArray(pass.sections)) throw new Error('first-pass sections must be an array.');
  const sectionNames = new Set<string>();
  for (const section of pass.sections || []) {
    safeName(section.name, 'section');
    if (sectionNames.has(section.name)) throw new Error(`Duplicate section ${section.name}.`);
    sectionNames.add(section.name);references(section.boxIds, getCapture().ids, `${section.name}.boxIds`, true);
    if (!pass.elements.some(el => el?.section === section.name) && (section.variants != null || section.ocrRect != null)) throw new Error(`${section.name}: refinements require section member elements.`);
    if (section.variants != null) validateVariantMap(section.variants, section.name);
    if (section.ocrRect != null) validateRect(section.ocrRect, section.name + '.ocrRect');
  }
  const names = new Set<string>();
  for (const el of pass.elements) {
    if (!el || typeof el !== 'object') throw new Error('Each first-pass element must be an object.');
    safeName(el.name, 'element');
    validateReadOptions(el, el.name);
    const key = `${el.section || ''}:${el.name}`;
    if (names.has(key)) throw new Error(`Duplicate element ${el.name}.`);
    names.add(key);
    if (el.section && !sectionNames.has(el.section)) throw new Error(`${el.name}: unknown section ${el.section}.`);
    if (el.capture !== undefined && el.section) throw new Error(`${el.name}: grouped elements must use the default capture.`);
    const { ids, labels } = getCapture(el.capture);
    if (el.captureBoxIds !== undefined) {
      if (!el.captureBoxIds || typeof el.captureBoxIds !== 'object' || Array.isArray(el.captureBoxIds) || el.section) {
        throw new Error(`${el.name}: captureBoxIds must map capture names to arrays of box IDs on an ungrouped element.`);
      }
      for (const [capture, boxIds] of Object.entries(el.captureBoxIds)) {
        if (capture === el.capture) throw new Error(`${el.name}: use boxIds for the source capture.`);
        references(boxIds, getCapture(capture).ids, `${el.name}.captureBoxIds.${capture}`, true);
      }
    }
    references(el.boxIds, ids, `${el.name}.boxIds`, true);
    if (el.labelIds !== undefined) references(el.labelIds, labels, `${el.name}.labelIds`);
    if (el.ocrRect != null) validateRect(el.ocrRect, el.name + '.ocrRect');
    if (el.variants != null) validateVariantMap(el.variants, el.name);
    if (el.parts !== undefined && !Array.isArray(el.parts)) throw new Error(`${el.name}.parts must be an array.`);
    const parts = new Set<string>();
    for (const part of el.parts || []) {
      if (!part || typeof part !== 'object') throw new Error(`${el.name}: each part must be an object.`);
      safeName(part.name, `${el.name} part`);
      validateReadOptions(part, `${el.name}.${part.name}`);
      if (parts.has(part.name)) throw new Error(`${el.name}: duplicate part ${part.name}.`);
      parts.add(part.name);
      if (part.boxId != null && !ids.has(part.boxId)) throw new Error(`${el.name}.${part.name}: unknown boxId ${part.boxId}.`);
      if ((part.start != null || part.end != null) && !(Number.isFinite(part.start) && Number.isFinite(part.end) && part.start! >= 0 && part.end! <= 1 && part.start! < part.end!)) throw new Error(`${el.name}.${part.name}: invalid part span.`);
      if (part.rect != null) validateRect(part.rect, `${el.name}.${part.name}.rect`);
    }
  }
}

/** Stage fully, then replace; roll back ordinary I/O/catalog failures as a unit. */
function commitScreen(dir: string, stage: string, index: unknown, firstPass: FirstPass | undefined, catalogDefaults: Record<string, unknown> | undefined, updateCatalog: boolean): void {
  const templates = path.join(dir, 'templates');
  const backup = path.join(stage, 'previous-templates');
  const files = [path.join(dir, 'index.json'), path.join(dir, 'first-pass.json')];
  if (updateCatalog) files.push(screenCatalogPath());
  const previous = files.map(file => {
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    return stat && { bytes: fs.readFileSync(file), accessed: stat.atimeMs / 1000, modified: stat.mtimeMs / 1000 };
  });
  if (firstPass) fs.writeFileSync(path.join(stage, 'first-pass.json'), JSON.stringify(firstPass, null, 2) + '\n');
  fs.writeFileSync(path.join(stage, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  let movedOld = false, installed = false;
  try {
    if (fs.existsSync(templates)) { fs.renameSync(templates, backup); movedOld = true; }
    fs.renameSync(path.join(stage, 'templates'), templates); installed = true;
    fs.renameSync(path.join(stage, 'index.json'), files[0]!);
    if (firstPass) fs.renameSync(path.join(stage, 'first-pass.json'), files[1]!);
    if (updateCatalog) writeScreenCatalog(undefined, undefined, catalogDefaults);
  } catch (error) {
    if (installed) fs.rmSync(templates, { recursive: true, force: true });
    if (movedOld) fs.renameSync(backup, templates);
    files.forEach((file, i) => {
      const original = previous[i];
      if (original) {
        fs.writeFileSync(file, original.bytes);
        fs.utimesSync(file, original.accessed, original.modified);
      } else fs.rmSync(file, { force: true });
    });
    throw error;
  }
}

/**
 * Turn first-pass.json (boxIds) into templates/ + index.json.
 * Pass `firstPass` to write that file first if you're generating it programmatically.
 */
export function applyScreen(name: string, firstPass?: FirstPass, options: ApplyScreenOptions = {}): ApplyScreenResult {
  return applyScreenDirectory(name, screenDir(name), firstPass, options, true);
}

/** Regenerate a staged screen directory without publishing it to the library catalog. */
export function applyStagedScreen(name: string, dir: string, firstPass: FirstPass): ApplyScreenResult {
  return applyScreenDirectory(name, dir, firstPass, {}, false);
}

function applyScreenDirectory(name: string, dir: string, firstPass: FirstPass | undefined, options: ApplyScreenOptions, updateCatalog: boolean): ApplyScreenResult {
  if (['templates.generated.mts', 'screen.mts'].some(file => fs.existsSync(path.join(dir, file)))) {
    throw new Error('Apply would replace generated screen assets. Use a separate directory for first-pass authoring.');
  }
  const firstPassPath = path.join(dir, 'first-pass.json');
  const blankPath = path.join(dir, 'blank.png');
  const boxesPath = path.join(dir, 'boxes.json');
  if (!fs.existsSync(blankPath)) throw new Error(`applyScreen('${name}'): no blank.png at ${blankPath}`);
  if (!fs.existsSync(boxesPath)) throw new Error(`applyScreen('${name}'): no boxes.json — use detectScreen() or writeBoxes() first`);
  if (!firstPass && !fs.existsSync(firstPassPath)) throw new Error(`applyScreen('${name}'): no first-pass.json — supply box-ID authoring data`);
  const pass = firstPass ?? JSON.parse(fs.readFileSync(firstPassPath, 'utf8')) as FirstPass;
  const captures = new Map<string | undefined, ReturnType<typeof readCaptureBoxes>>();
  // Cache only geometry across captures. Keep decoded pixels for the default and
  // the most recently used alternate so many references do not accumulate images.
  const readSource = (capture?: string) => {
    const sourceDir = captureDirectory(dir, capture);
    const blank = fs.readFileSync(path.join(sourceDir, 'blank.png'));
    return { capture, blank, png: PNG.sync.read(blank), sourceDir };
  };
  const defaultSource = readSource();
  let alternate: ReturnType<typeof readSource> | undefined;
  const getSource = (capture?: string) => {
    if (capture === undefined) return defaultSource;
    if (alternate?.capture !== capture) alternate = readSource(capture);
    return alternate!;
  };
  const getCapture = (capture?: string) => {
    let geometry = captures.get(capture);
    if (!geometry) {
      const { sourceDir, png } = getSource(capture);
      geometry = readCaptureBoxes(sourceDir, png);
      captures.set(capture, geometry);
    }
    return geometry;
  };
  const { blank, png } = defaultSource;
  const { boxes, byId, byLabel } = getCapture();
  validateInputs(pass, getCapture);
  const previous = readPreviousIndex(dir);
  const oldIndex = fs.existsSync(path.join(dir, 'index.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')) as { ready?: AuthoringReady } : {};
  const originalTemplates = path.join(dir, 'templates');
  const stage = fs.mkdtempSync(path.join(dir, '.apply-'));
  const tmplDir = path.join(stage, 'templates');
  const warnings: string[] = [];
  fs.mkdirSync(tmplDir);
  try {
  // Sections whose members should be merged into a single parent element with named parts.
  // A section is absorbed when it has at least one member element; the parent name is the
  // section name with the trailing "Section" suffix stripped.
  const membersBySection = new Map<string, FirstPassElement[]>();
  for (const el of pass.elements || []) {
    if (el.section) {
      const group = membersBySection.get(el.section) ?? [];
      group.push(el);
      membersBySection.set(el.section, group);
    }
  }
  const absorbedSections = new Set<string>();
  const syntheticElements: FirstPassElement[] = [];
  const usedParentNames = new Set<string>();
  for (const sec of pass.sections || []) {
    const members = membersBySection.get(sec.name);
    if (!members?.length) continue;
    const parentName = sectionParentName(sec.name);
    if (usedParentNames.has(parentName)) throw new Error(`Sections generate the same parent name: ${parentName}. Rename one section.`);
    usedParentNames.add(parentName);
    absorbedSections.add(sec.name);
    const allLabelIds = [...new Set(members.flatMap((m) => m.labelIds ?? []))];
    const synthetic: FirstPassElement = {
      name: parentName,
      type: 'other',
      ...(sec.ocrRect !== undefined ? { ocrRect: sec.ocrRect } : {}),
      ...(sec.variants !== undefined ? { variants: sec.variants } : {}),
      boxIds: sec.boxIds,
      labelIds: allLabelIds,
      parts: members.map((m) => ({
        name: m.name,
        ...(m.type ? { type: m.type } : {}),
        ...(m.read ? { read: m.read } : {}),
        ...(m.ocrSource ? { ocrSource: m.ocrSource } : {}),
        ...(m.charset ? { charset: m.charset } : {}),
        ...(m.swaps ? { swaps: m.swaps } : {}),
        ...(m.overflow ? { overflow: m.overflow } : {}),
        ...((m.boxIds ?? [])[0] != null ? { boxId: (m.boxIds ?? [])[0] } : {}),
      })),
    };
    const parentCropRaw = cropForElement(synthetic, boxes, sec.boxIds.map(id => byId.get(id)!), allLabelIds.map(id => byLabel.get(id)!), png);
    const parentCrop = parentCropRaw && clampRect(parentCropRaw, png.width, png.height);
    for (const member of members) {
      if (pickOption(member.checkboxStates, previous.get(member.name)?.checkboxStates) != null) {
        throw new Error(`${sec.name}.${member.name}: checkboxStates needs a standalone checkbox.`);
      }
      if (member.variants !== undefined) throw new Error(`${sec.name}.${member.name}: variants belong on the section parent, not an absorbed member.`);
      if (member.parts?.length) throw new Error(`${sec.name}.${member.name}: nested parts are not supported for absorbed members.`);
      if (member.ocrRect !== undefined) {
        const part = synthetic.parts!.find(part => part.name === member.name)!;
        if (member.ocrRect === null) part.rect = null;
        else {
          const memberCropRaw = cropForElement(member, boxes, member.boxIds.map(id => byId.get(id)!), (member.labelIds || []).map(id => byLabel.get(id)!), png);
          if (!parentCrop || !memberCropRaw) throw new Error(`No crop for section member ${member.name}.`);
          const memberCrop = clampRect(memberCropRaw, png.width, png.height);
          part.rect = { ...member.ocrRect, x: memberCrop.x + member.ocrRect.x - parentCrop.x, y: memberCrop.y + member.ocrRect.y - parentCrop.y };
        }
      }
    }
    syntheticElements.push(synthetic);
  }

  const indexSections: AppliedSection[] = [];
  const sectionFile = new Map<string, string>();
  const sectionBoxesByName = new Map<string, DetectedBox[]>();
  for (const sec of pass.sections || []) {
    if (absorbedSections.has(sec.name)) continue;
    const secBoxes = (sec.boxIds || []).map((id) => byId.get(id)).filter((b): b is DetectedBox => Boolean(b));
    if (!sec.name || !secBoxes.length) continue;
    const memberLabels = (pass.elements || [])
      .filter((el) => el.section === sec.name)
      .flatMap((el) => (el.labelIds || []).map((id) => byLabel.get(id)).filter((l): l is DetectedLabel => Boolean(l)));
    const union = unionRects([...secBoxes, ...memberLabels]);
    const crop = clampRect(padRect(union, memberLabels.length ? 4 : 2), png.width, png.height);
    const filename = `${sectionTemplateStem(sec.name)}.png`;
    fs.writeFileSync(path.join(tmplDir, filename), cropPng(blank, crop.x, crop.y, crop.width, crop.height));
    indexSections.push({ name: sec.name, filename, ...crop });
    sectionFile.set(sec.name, filename);
    sectionBoxesByName.set(sec.name, secBoxes);
  }

  const allElements = [
    ...syntheticElements,
    ...(pass.elements || []).filter((el) => !el.section || !absorbedSections.has(el.section)),
  ];

  const owners = new Map<string, string>();
  for (const [filename, owner] of [
    ...indexSections.map(section => [section.filename, `section ${section.name}`]),
    ...allElements.map(el => [`${kebab(el.name)}.png`, el.name]),
  ] as Array<[string, string]>) {
    if (owners.has(filename)) throw new Error(`Generated filename collision: ${filename}. Rename the conflicting elements/sections.`);
    owners.set(filename, owner);
  }
  const sharedImages = new Map<string, { width: number; height: number; key: string }>();
  const elements: AppliedElement[] = [];
  for (const el of allElements) {
    const { blank, png } = getSource(el.capture);
    const { boxes, byId, byLabel } = getCapture(el.capture);
    const fieldBoxes = (el.boxIds || []).map((id) => byId.get(id)).filter((b): b is DetectedBox => Boolean(b));
    const labelRects = (el.labelIds || []).map((id) => byLabel.get(id)).filter((l): l is DetectedLabel => Boolean(l));
    const extraBoxes = el.section ? (sectionBoxesByName.get(el.section) || []) : [];
    const overlayRaw = cropForElement(el, boxes, fieldBoxes, labelRects, png);
    const matchRaw = cropForElement(el, boxes, fieldBoxes, labelRects, png, extraBoxes);
    const overlay = overlayRaw && clampRect(overlayRaw, png.width, png.height);
    const match = matchRaw && clampRect(matchRaw, png.width, png.height);
    if (!match) throw new Error(`No crop can be generated for "${el.name}".`);
    const filename = `${kebab(el.name)}.png`;
    fs.writeFileSync(path.join(tmplDir, filename), cropPng(blank, match.x, match.y, match.width, match.height));
    const prev = previous.get(el.name);
    const parts = resolveParts(el.parts || [], fieldBoxes, match, byId, png, prev?.parts);
    const shown = overlay || match;

    const applied: AppliedElement = {
      name: el.name,
      filename,
      type: el.type || 'field',
      x: shown.x,
      y: shown.y,
      width: shown.width,
      height: shown.height,
    };
    if (el.capture !== undefined) applied.capture = el.capture;
    if (el.captureBoxIds) {
      applied.captureRects = Object.fromEntries(Object.entries(el.captureBoxIds).map(([capture, ids]) =>
        [capture, unionRects(ids.map(id => getCapture(capture).byId.get(id)!))]));
    }
    if (el.boxIds?.length) applied.boxIds = el.boxIds;
    if (el.labelIds?.length) applied.labelIds = el.labelIds;
    const charset = pickOption(el.charset, prev?.charset);
    const swaps = pickOption(el.swaps, prev?.swaps);
    const overflow = pickOption(el.overflow, prev?.overflow);
    const read = pickOption(el.read, prev?.read);
    const defaultOcrSource = el.capture && el.type === 'message' && read !== 'clipboard' ? 'live' : undefined;
    const ocrSource = pickOption(el.ocrSource, prev?.ocrSource) ?? defaultOcrSource;
    if (charset) applied.charset = charset;
    if (swaps) applied.swaps = swaps;
    if (overflow) applied.overflow = overflow;
    if (read) applied.read = read;
    if (ocrSource) applied.ocrSource = ocrSource;
    const choices = pickOption(el.options, prev?.options);
    if (choices?.length) applied.options = choices;
    if (el.section) applied.section = sectionFile.get(el.section) || el.section;
    if (el.type !== 'other') {
      const ocrBoxes = parts.length
        ? parts.map((part) => ({
            x: match.x + part.x,
            y: match.y + part.y,
            width: part.width,
            height: part.height,
          }))
        : valueBoxesForOcr(fieldBoxes, el.type || 'field');
      if (ocrBoxes.length) applied.ocrRect = ocrRectFromBoxes(match, ocrBoxes, el.type || 'field');
    }
    if (parts.length) applied.parts = parts;
    const orderedRects = (rects: AuthoringRect[]) => rects.map(rect => relativeToCrop(rect, match)).sort((a, b) => a.x - b.x || a.y - b.y || a.width - b.width || a.height - b.height);
    const layout = JSON.stringify({
      width: match.width, height: match.height,
      fields: orderedRects(fieldBoxes),
      labels: orderedRects(labelRects),
      extra: orderedRects(extraBoxes),
      parts: parts.map(part => ({ name: part.name, rect: rectOnly(part) })).sort((a, b) => a.name.localeCompare(b.name)),
    });
    const generatedParts = parts.map(part => ({ name: part.name, rect: rectOnly(part) }));
    const generatedOcrRect = applied.ocrRect;
    const inheritedOcr = prev?.ocrRect && !sameRect(prev.ocrRect, prev.authoring ? prev.authoring.generatedOcrRect : generatedOcrRect) ? prev.ocrRect : undefined;
    const refinedParts = parts.flatMap(part => {
      const spec = (el.parts || []).find(p => p.name === part.name);
      const old = prev?.parts?.find(p => p.name === part.name);
      const baseline = prev?.authoring?.generatedParts.find(p => p.name === part.name)?.rect ?? rectOnly(part);
      const inherited = old && !sameRect(old, baseline) ? rectOnly(old) : undefined;
      return spec?.rect || (spec?.rect !== null && inherited) ? [{ part, rect: spec?.rect || inherited! }] : [];
    });
    const variants = el.variants !== undefined ? el.variants : prev?.variants;
    const explicitOcr = el.ocrRect !== undefined ? el.ocrRect : inheritedOcr;
    const checkboxStates = pickOption(el.checkboxStates, prev?.checkboxStates);
    const hasRefinements = Boolean(checkboxStates || explicitOcr || refinedParts.length || (variants && Object.keys(variants).length));
    const sameLayout = prev?.authoring ? prev.authoring.layout === layout : prev?.width === shown.width && prev?.height === shown.height;
    if (prev && hasRefinements && !sameLayout && !options.confirmLayoutChange) {
      throw new Error(`Layout changed for "${el.name}". Review its variants/value regions, then apply with { confirmLayoutChange: true }, or explicitly clear obsolete refinements.`);
    }
    if (explicitOcr) {
      validateRelativeRect(explicitOcr, match, png.width, png.height, `${el.name}.ocrRect`);
      applied.ocrRect = explicitOcr;
    }
    for (const { part, rect } of refinedParts) {
      validateRelativeRect(rect, match, png.width, png.height, `${el.name}.${part.name}.rect`);
      Object.assign(part, rect);
    }
    applied.authoring = { layout, generatedParts, ...(generatedOcrRect ? { generatedOcrRect } : {}) };
    if (variants && Object.keys(variants).length) {
      validateVariantMap(variants, el.name);
      for (const variant of Object.values(variants)) {
        const filename = variant.filename;
        if (owners.has(filename.toLowerCase()) && owners.get(filename.toLowerCase()) !== el.name) throw new Error(`Variant "${filename}" collides with a generated template.`);
        const source = safeTemplatePath(originalTemplates, filename);
        const destination = safeTemplatePath(tmplDir, filename);
        if (filename !== applied.filename && fs.existsSync(destination)) throw new Error(`Variant "${filename}" collides with a generated template.`);
        if (fs.existsSync(source)) {
          PNG.sync.read(fs.readFileSync(source));
          fs.mkdirSync(path.dirname(destination), { recursive: true });
          fs.copyFileSync(source, destination);
        } else if (filename !== applied.filename) throw new Error(`Missing variant image "${filename}" for "${el.name}".`);
      }
      if (prev?.filename && prev.variants) warnings.push(`${el.name}: normalized combined filename/variants to a variant-only definition.`);
      applied.variants = variants;
      delete applied.filename;
    }
    if (checkboxStates != null) {
      const region = applied.ocrRect;
      if (applied.type !== 'checkbox' || !isCheckboxRegion(region) || parts.length) {
        throw new Error(`${el.name}: checkboxStates requires a checkbox with one integer value region.`);
      }
      const states = new Map<string, string>();
      for (const [state, file] of stateFiles(checkboxStates)) {
        const source = safeTemplatePath(originalTemplates, file);
        const destination = safeTemplatePath(tmplDir, file);
        let image = sharedImages.get(file);
        if (!image) {
          if (owners.has(file.toLowerCase()) || fs.existsSync(destination)) {
            throw new Error(`Checkbox state "${file}" collides with another template.`);
          }
          const { bytes, width, height, key } = readPng(source, 'rgb');
          image = { width, height, key };
          sharedImages.set(file, image);
          fs.mkdirSync(path.dirname(destination), { recursive: true });
          fs.writeFileSync(destination, bytes);
        }
        const prior = states.get(image.key);
        if (prior) throw new Error(`${el.name}.checkboxStates.${state} duplicates ${prior}. Use distinct RGB images for each checkbox state.`);
        states.set(image.key, state);
        if (image.width !== region.width || image.height !== region.height) {
          throw new Error(`${el.name}.checkboxStates.${state}: "${file}" must match the ${region.width}×${region.height} value region.`);
        }
      }
      applied.checkboxStates = checkboxStates;
    }
    elements.push(applied);
  }

  const folder = pass.screen?.name || name;
  const indexPath = path.join(dir, 'index.json');
  const declaredReady = pass.ready !== undefined ? pass.ready ?? undefined : oldIndex.ready;
  const ready = declaredReady ?? (elements.some(el => el.capture) ? elements.find(el => !el.capture)?.name : undefined);
  if (!ready && elements.some(el => el.capture)) throw new Error('An alternate capture needs a default target or explicit ready targets.');
  validateReady(ready, elements.map(el => el.name));
  const index = toIndex(folder, elements, indexSections, ready);
  if (!options.dryRun) commitScreen(dir, stage, { ...index, appliedAt: Date.now() }, firstPass, options.catalogDefaults, updateCatalog);
  return { dir, indexPath, firstPassPath, elements, warnings, index };
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

/** Full read-only authoring preflight, including generated crops and referenced state images. */
export function validateScreenAuthoring(name: string, firstPass?: FirstPass, options: Omit<ApplyScreenOptions, 'dryRun'> = {}) {
  try {
    const result = applyScreen(name, firstPass, { ...options, dryRun: true });
    return { valid: true, errors: [] as string[], warnings: result.warnings, elements: result.elements.map(el => el.name) };
  } catch (error) {
    return { valid: false, errors: [error instanceof Error ? error.message : String(error)], warnings: [] as string[], elements: [] as string[] };
  }
}
