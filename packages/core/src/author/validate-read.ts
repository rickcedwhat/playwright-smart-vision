import { ReadGeometryError } from '../read-geometry.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { storageElementConfig, type StorageElement } from '../configure.js';
import { FieldExtractor, type FieldReadEvidence } from '../field-extractor.js';
import { LiveValueUnavailableError } from '../types.js';
import { OCRUtil, getOcrStrategy, ocrTextMatches, resolveCharsetSwaps } from '../utils/ocr.js';
import { ensureCvReady } from '../utils/vision.js';
import { readScreenIndex, resolveLibraryFile, resolveScreenDirectory } from './screen-evidence.js';

export type { FieldReadEvidence } from '../field-extractor.js';

export interface ValidateReadOptions {
  reader?: import('../ocr-reader.js').OcrReader;
  screenshot: string;
  storageRoot: string;
  screen: string;
  element: string;
  part?: string;
  expected?: string;
}

export type ReadValidation = {
  screen: string;
  element: string;
  part?: string;
} & (
  | {
    status: 'read' | 'empty';
    value: string;
    confidence?: number;
    variant?: string;
    reads: FieldReadEvidence[];
    comparison?: { expected: string; matches: boolean; requiredSwaps: boolean };
  }
  | { status: 'unavailable' | 'unsupported'; reason: string; confidence?: number }
);

/** Explain a saved target's OCR read on one screenshot using its authored settings. */
export async function validateRead(options: ValidateReadOptions): Promise<ReadValidation> {
  const { screen, element, part, expected } = options;
  const identity = { screen, element, ...(part !== undefined && { part }) };
  const directory = await resolveScreenDirectory(options.storageRoot, screen);
  const rows = (await readScreenIndex(directory)).filter(
    row => (row as Partial<StorageElement> | null)?.name === element,
  );
  if (rows.length !== 1) throw new Error(`Expected one target "${element}" in "${screen}", found ${rows.length}.`);

  const config = storageElementConfig(directory, rows[0] as StorageElement);
  const selectedPart = part === undefined ? undefined : config.parts?.find(entry => entry.name === part);
  if (part !== undefined && !selectedPart) throw new Error(`Unknown part "${part}" of "${element}".`);
  const strategy = getOcrStrategy();
  const defaultRead = config.read ?? strategy?.read;
  const parts = selectedPart ? [selectedPart] : config.parts;
  const needsClipboard = parts?.length
    ? parts.some(entry => (entry.read ?? defaultRead) === 'clipboard')
    : defaultRead === 'clipboard';
  if (needsClipboard) {
    return { ...identity, status: 'unsupported', reason: 'Clipboard reads require a live application.' };
  }
  if (config.type === 'checkbox' || config.animated) {
    return { ...identity, status: 'unsupported', reason: 'This target uses visual state detection instead of OCR.' };
  }

  const templateRoot = path.join(directory, 'templates');
  if (await fs.realpath(templateRoot) !== templateRoot) throw new Error('Expected a real templates directory.');
  const resolveTemplate = (file: string) => resolveLibraryFile(templateRoot, path.relative(templateRoot, file));
  const resolveFiles = (files: string | readonly string[]) => typeof files === 'string'
    ? resolveTemplate(files) : Promise.all(files.map(resolveTemplate));
  if (config.templatePath) config.templatePath = await resolveFiles(config.templatePath);
  if (config.sectionTemplatePath) config.sectionTemplatePath = await resolveTemplate(config.sectionTemplatePath);
  for (const variant of Object.values(config.variants ?? {})) {
    variant.template = await resolveFiles(variant.template);
  }

  const blank = await resolveLibraryFile(directory, 'blank.png');
  await ensureCvReady();
  const ocr = new OCRUtil(strategy?.language);
  const extractor = new FieldExtractor(ocr, false, options.reader);
  const reads: FieldReadEvidence[] = [];
  try {
    await extractor.loadForms(blank, options.screenshot);
    const extractionConfig = selectedPart ? { ...config, parts: [selectedPart] } : config;
    const result = await extractor.extractElement(extractionConfig, {
      onRead: evidence => { reads.push(evidence); },
    });
    const value = selectedPart ? result.parts![0]! : result;
    const overflow = selectedPart?.overflow ?? config.overflow ?? strategy?.overflow;
    const swaps = selectedPart?.swaps ?? resolveCharsetSwaps(selectedPart?.charset)
      ?? config.swaps ?? resolveCharsetSwaps(config.charset) ?? strategy?.swaps;
    const matchOptions = { exact: !overflow, ...(overflow !== undefined && { overflow }) };
    const matches = expected !== undefined && ocrTextMatches(value.value, expected, { ...matchOptions, ...(swaps && { swaps }) });
    return {
      ...identity,
      status: value.isEmpty ? 'empty' : 'read',
      value: value.value,
      ...(result.confidence !== undefined && { confidence: result.confidence }),
      ...(result.variant !== undefined && { variant: result.variant }),
      reads,
      ...(expected !== undefined && {
        comparison: { expected, matches, requiredSwaps: matches && !ocrTextMatches(value.value, expected, matchOptions) },
      }),
    };
  } catch (error) {
    if (error instanceof ReadGeometryError) throw new ReadGeometryError(error.geometry, screen);
    if (error instanceof LiveValueUnavailableError) return {
      ...identity, status: 'unavailable', reason: error.message,
      ...(error.result?.confidence !== undefined && { confidence: error.result.confidence }),
    };
    throw error;
  } finally {
    try { await extractor.dispose(); } finally { await ocr.terminate(); }
  }
}
