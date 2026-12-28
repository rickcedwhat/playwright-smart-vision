import path from 'node:path';
import { storageElementConfig, type StorageElement } from '../configure.js';
import { boundedValueRect, FieldExtractor, partReadSource, requestedRect } from '../field-extractor.js';
import { safeTemplatePath } from '../template-path.js';
import { AmbiguousPlacementError, type ElementConfig, type Rect } from '../types.js';
import { OCRUtil } from '../utils/ocr.js';
import { ensureCvReady } from '../utils/vision.js';
import { VISIBLE_CONFIDENCE } from '../visual-confidence.js';
import { readScreenDefinition, resolveScreenDirectory } from './screen-evidence.js';
import { readPng, checkTemplates, type TemplateIssue } from './validate-templates.js';
import { renderValidation } from './validation-report.js';

export interface ValidateScreenOptions {
  storageRoot: string;
  screen: string;
  screenshots: readonly string[];
  /** Include local wall-clock measurements. Omit for repeatable results. */
  timings?: boolean;
  /** Include standalone HTML containing the supplied screenshots. */
  includeReport?: boolean;
}

export interface TargetValidation {
  element: string;
  status: 'matched' | 'ambiguous' | 'unmatched' | 'invalid';
  candidates: Array<{ bounds: Rect; confidence: number }>;
  regions: Array<{ part?: string; bounds: Rect; fits: boolean; referenceFits?: boolean }>;
  errors: string[];
  elapsedMs?: number;
}

export interface ScreenValidation {
  screen: string;
  status: 'ok' | 'review' | 'invalid';
  issues: TemplateIssue[];
  captures: Array<{ screenshot: string; targets: TargetValidation[]; error?: string }>;
  reportHtml?: string;
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function readRegions(config: ElementConfig) {
  const regions = (config.parts ?? []).map(part => ({
    part: part.name, relative: part, needsReference: partReadSource(config, part) !== 'live',
  }));
  return config.ocrRect
    ? [{ relative: config.ocrRect, part: undefined, needsReference: false }, ...regions]
    : regions;
}

function checkConfig(config: ElementConfig, entry: Partial<Rect>, reference?: { width: number; height: number }): string[] {
  const errors: string[] = [];
  const parts = config.parts ?? [];
  if (reference && ['x', 'y', 'width', 'height'].some(key => Object.hasOwn(entry, key)) &&
      !boundedValueRect({ x: 0, y: 0, ...reference }, entry as Rect, reference.width, reference.height)) {
    errors.push('Authored crop is invalid or outside the reference capture.');
  }
  for (const { part, relative } of readRegions(config)) {
    if (![relative.x, relative.y, relative.width, relative.height].every(Number.isFinite) ||
        Math.round(relative.width) <= 0 || Math.round(relative.height) <= 0) {
      errors.push(`${part === undefined ? 'ocrRect' : 'Part ' + part} must have finite offsets and positive dimensions.`);
    }
  }
  const live = config.read !== 'clipboard' && config.ocrSource === 'live';
  if (config.animated && (live || parts.some(p => p.ocrSource === 'live' && (p.read ?? config.read) !== 'clipboard'))) {
    errors.push('Animated presence detection cannot use live OCR.');
  }
  if (live && !config.ocrRect && !parts.length && config.type !== 'checkbox') {
    errors.push('Live OCR requires an explicit ocrRect or parts.');
  }
  for (const entry of [config, ...parts]) {
    if (entry.ocrSource !== undefined && !['changes', 'live'].includes(entry.ocrSource)) {
      errors.push('ocrSource must be changes or live.');
    }
  }
  return errors;
}

async function locate(extractor: FieldExtractor, screen: string, config: ElementConfig,
  frame: { width: number; height: number }, target: TargetValidation,
  reference?: { width: number; height: number }) {
  try {
    const regions = readRegions(config);
    const result = await extractor.extractElement(config, {
      skipBlankAlignment: !regions.some(region => region.needsReference),
      locateOnly: true, strictSection: true, placement: { screen },
    });
    const confidence = Number.isFinite(result.confidence) ? result.confidence! : 0;
    if (result.location.width > 0) target.candidates.push({ bounds: result.location, confidence });
    if (result.valueState === 'unavailable' || confidence < VISIBLE_CONFIDENCE) {
      target.status = 'unmatched';
      target.errors.push(result.unavailableReason ?? 'No placement reached the visibility threshold.');
      return;
    }
    for (const { part, relative, needsReference } of regions) {
      const fits = boundedValueRect(result.location, relative, frame.width, frame.height);
      const bounds = requestedRect(result.location, relative);
      const referenceFits = needsReference
        ? !!reference && !!result.blankLocation && boundedValueRect(result.blankLocation, relative, reference.width, reference.height)
        : undefined;
      target.regions.push({ ...(part !== undefined && { part }), bounds, fits,
        ...(referenceFits !== undefined && { referenceFits }) });
      if (referenceFits === false) target.errors.push(`Part ${part} is invalid or outside the reference capture.`);
      if (!fits) target.errors.push(`${part === undefined ? 'ocrRect' : 'Part ' + part} is invalid or outside the screenshot.`);
    }
    target.status = target.errors.length ? 'invalid' : 'matched';
  } catch (error) {
    if (error instanceof AmbiguousPlacementError) {
      target.status = 'ambiguous';
      target.candidates = error.candidates.map(({ rect, confidence }) => ({ bounds: rect, confidence }));
      target.errors.push('Multiple plausible placements. Review the highlighted candidates.');
      return;
    }
    target.errors.push(message(error));
  }
}

/** Read-only placement and geometry checks. Does not perform OCR, input or assertions. */
export async function validateScreen(options: ValidateScreenOptions): Promise<ScreenValidation> {
  const { storageRoot, screen, screenshots } = options;
  if (!Array.isArray(screenshots) || !screenshots.length) throw new Error('Supply at least one representative screenshot.');
  const directory = await resolveScreenDirectory(storageRoot, screen);
  const { elements, ready } = await readScreenDefinition(directory);
  const blankScreenPath = path.join(directory, 'blank.png');
  const templates = path.join(directory, 'templates');
  const issues: TemplateIssue[] = [];
  const entries: Array<{ config: ElementConfig; entry: Partial<Rect> }> = [];
  const blocked = new Map<ElementConfig, string[]>();
  const issue = (file: string, text: string) => issues.push({ file, message: text, severity: 'error' });
  if (!elements.length) issue('index.json', 'No elements to validate.');
  for (const [index, row] of elements.entries()) {
    const entry = row as StorageElement;
    try {
      if (typeof entry?.name !== 'string' || !entry.name.trim()) throw new Error('Expected a named element.');
      for (const file of [entry.filename, entry.section]) if (file !== undefined) safeTemplatePath(templates, file);
      const config = storageElementConfig(directory, entry);
      entries.push({ config, entry: entry as Partial<Rect> });
    } catch (error) {
      issue(`index.json elements[${index}]`, message(error));
    }
  }
  const configs = entries.map(({ config }) => config);
  const { issues: validation, reference } = await checkTemplates({
    name: screen, blankScreenPath, ready, elementConfigs: configs,
  });
  issues.push(...validation);
  const unreadable = new Set(validation.filter(i => i.unreadable).map(i => i.file));
  const alternates = new Map<string, { width: number; height: number }>();
  for (const { config, entry } of entries) {
    const alternate = config.alternateCapturePath;
    if (alternate && !alternates.has(alternate)) {
      try {
        const { width, height } = readPng(alternate);
        alternates.set(alternate, { width, height });
      } catch (error) {
        issue(config.name, 'Alternate capture: ' + message(error));
      }
    }
    const size = alternate ? alternates.get(alternate) : reference;
    const errors = checkConfig(config, entry, size);
    for (const text of errors) issue(config.name, text);
    if (alternate && !size) errors.push('Alternate capture is unreadable.');
    const files = [config.templatePath, config.sectionTemplatePath, ...Object.values(config.checkboxStates ?? {}),
      ...Object.values(config.variants ?? {}).map(v => v.template)].flat();
    for (const file of files) {
      if (!file) continue;
      const key = path.relative(directory, file).split(path.sep).join('/');
      if (unreadable.has(key)) errors.push('Unreadable asset: ' + key);
    }
    if (errors.length) blocked.set(config, errors);
  }

  const captures: ScreenValidation['captures'] = [];
  const images: Array<{ width: number; height: number; bytes: Buffer } | undefined> = [];
  await ensureCvReady();
  const extractor = new FieldExtractor(new OCRUtil());
  try {
    for (const screenshot of screenshots) {
      const targets: TargetValidation[] = [];
      try {
        const frame = readPng(screenshot);
        if (unreadable.has('blank.png')) throw new Error('Reference screenshot is unreadable.');
        await extractor.loadForms(blankScreenPath, screenshot);
        for (const config of configs) {
          const target: TargetValidation = {
            element: config.name, status: 'invalid', errors: blocked.get(config) ?? [], candidates: [], regions: [],
          };
          if (!target.errors.length) {
            const start = performance.now();
            const size = config.alternateCapturePath ? alternates.get(config.alternateCapturePath) : reference;
            await locate(extractor, screen, config, frame, target, size);
            if (options.timings) target.elapsedMs = performance.now() - start;
          }
          targets.push(target);
        }
        captures.push({ screenshot, targets });
        if (options.includeReport) images.push(frame);
      } catch (error) {
        captures.push({ screenshot, targets, error: message(error) });
        if (options.includeReport) images.push(undefined);
      }
    }
  } finally { await extractor.dispose(); }
  const invalid = issues.some(i => i.severity === 'error') || captures.some(c => c.error || c.targets.some(t => t.status === 'invalid'));
  const review = issues.length || captures.some(c => c.targets.some(t => t.status !== 'matched'));
  const result: ScreenValidation = { screen, status: invalid ? 'invalid' : review ? 'review' : 'ok', issues, captures };
  if (options.includeReport) result.reportHtml = renderValidation(result, images);
  return result;
}
