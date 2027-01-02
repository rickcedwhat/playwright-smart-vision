import { checkboxSummary, classifyCheckbox, validateCheckbox } from './checkbox-states.js';
import { scaledAssets, type ScaledAssets } from './screen-scale.js';
import path from 'node:path';
import type { AppearanceCandidate } from './template-evidence.js';
import { VISIBLE_CONFIDENCE, competingScore, confidenceFloor, decideVariant } from './visual-confidence.js';
import { enabledFlag, templateFiles } from './template-files.js';
import { ReadGeometryError } from './read-geometry.js';
import { ReaderScope, type OcrReader } from './ocr-reader.js';
import { getCv, samePlacement, VisionUtil } from './utils/vision.js';
import type { Rect, MatchResult } from './utils/vision.js';
import { CHARSET_PRESETS, getOcrStrategy, normalizeOcrText, OCRUtil, charsetForField, pickFromOptions, resolveOcrCharset, type OcrSource } from './utils/ocr.js';
import * as fs from 'fs/promises';
import { AmbiguousPlacementError, AmbiguousTextError, ElementType, LiveValueUnavailableError, ValueReadConfigurationError } from './types.js';
import type { ElementConfig, ElementResult, ScreenComparison } from './types.js';
export { ElementType };
export type { ElementConfig, ElementResult, ScreenComparison };

function isUnknownCharsetName(preset: ElementConfig['charset']): boolean {
  return typeof preset === 'string' && !Object.hasOwn(CHARSET_PRESETS, preset)
    && !Object.hasOwn(getOcrStrategy()?.charsets ?? {}, preset);
}

export function partReadSource(config: ElementConfig, part: NonNullable<ElementConfig['parts']>[number]) {
  return (part.read ?? config.read) === 'clipboard' ? 'changes' : part.ocrSource ?? config.ocrSource;
}

type Peak = Pick<MatchResult, 'confidence' | 'rect'> & { file: string };
// Text scopes carry the landmark label. Actions carry the screen for diagnostics.
type PlacementScope = string | { screen: string };
export type ExtractionOptions = {
  locateOnly?: boolean;
  strictSection?: boolean;
  placement?: { screen: string };
};
type ElementOptions = ExtractionOptions & {
  /** Placement-only callers that do not consume blankLocation. */
  skipBlankAlignment?: boolean;
  ocrThreshold?: number;
  onRead?: (evidence: FieldReadEvidence) => void;
};

function peakSearch(scope?: PlacementScope) {
  return typeof scope === 'object' ? 'placements' as const : !!scope;
}

function requireCompleteSearch(name: string, incomplete: boolean) {
  if (incomplete) throw new ValueReadConfigurationError(
    `Element "${name}" has more than 64 possible locations. Cannot verify placement. Use a more distinctive template.`);
}

function requireUniquePlacement(scope: PlacementScope, name: string, best: Peak, peaks: Peak[],
  vision: VisionUtil, image: any, origin?: Rect, value?: Rect) {
  // A tie must still block input when both scores are below the state confidence floor.
  const floor = typeof scope === 'string' ? confidenceFloor : VISIBLE_CONFIDENCE;
  let similarity: number | undefined;
  const other = peaks.find(p => {
    if (p.confidence < floor || samePlacement(best.rect, p.rect)) return false;
    similarity = undefined;
    if (competingScore(best.confidence, p.confidence, floor)) return true;
    if (typeof scope === 'string' || p.file !== best.file) return false;
    // Values and font rasterization can separate two copies of the same control.
    similarity = vision.placementSimilarity(image, best.rect, p.rect, value);
    return similarity !== undefined && competingScore(1, similarity);
  });
  if (!other) return;
  const bounds = [best, other].map(p => origin ? addOrigin(p.rect, origin) : p.rect);
  if (typeof scope !== 'string') {
    throw new AmbiguousPlacementError(`${scope.screen}.${name}`, [best, other].map((p, i) => ({
      rect: bounds[i]!, confidence: p.confidence, file: path.basename(p.file),
    })), similarity);
  }
  throw new AmbiguousTextError(`Ambiguous landmark "${name}" in ${scope}. Candidate bounds (screenshot pixels): ${JSON.stringify(bounds)}. Choose a more distinctive template.`);
}

export function requestedRect(base: Rect, inner: Rect): Rect {
  return {
    x: Math.round(base.x + inner.x), y: Math.round(base.y + inner.y),
    width: Math.round(inner.width), height: Math.round(inner.height),
  };
}

export function boundedValueRect(base: Rect, inner: Rect, width: number, height: number): boolean {
  if (![inner.x, inner.y, inner.width, inner.height].every(Number.isFinite)) return false;
  const { x, y, width: w, height: h } = requestedRect(base, inner);
  return w > 0 && h > 0 && x >= 0 && y >= 0 && x + w <= width && y + h <= height;
}

function offsetRect(
  base: Rect,
  inner: Rect | undefined,
  maxWidth: number,
  maxHeight: number,
  live?: { element: string; part?: string },
): Rect {
  if (!inner) return base;
  const requested = requestedRect(base, inner);
  if (live && !boundedValueRect(base, inner, maxWidth, maxHeight)) {
    throw new ReadGeometryError({
      ...live, anchor: base, relative: inner, requested,
      screenshot: { width: maxWidth, height: maxHeight },
    });
  }
  const x = Math.max(0, requested.x);
  const y = Math.max(0, requested.y);
  return {
    x, y,
    width: Math.max(1, Math.min(requested.width, maxWidth - x)),
    height: Math.max(1, Math.min(requested.height, maxHeight - y)),
  };
}

function addOrigin(rect: Rect, origin: Rect | undefined): Rect {
  if (!origin) return rect;
  return { ...rect, x: rect.x + origin.x, y: rect.y + origin.y };
}

// Allow minor grayscale rounding, but never discard a small distinguishing stroke.
const VALUE_PIXEL_TOLERANCE = 8;
// The inline hint must keep its lettering even when validation recolors it.
const PLACEHOLDER_CORRELATION = 0.99;

type TemplateChoice = { file: string; variant?: string; placeholder?: boolean };

function singleAppearance(choice: TemplateChoice, confidence: number) {
  const candidate = { ...choice, confidence };
  return { candidates: [candidate], ...(confidence >= 0.7 && { matched: candidate }) };
}

function templateChoices(config: ElementConfig): TemplateChoice[] {
  if (config.valueMask !== undefined) {
    const mask = config.valueMask;
    const rect = config.ocrRect;
    if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isInteger) ||
        rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 ||
        config.type !== ElementType.FIELD || config.ocrSource !== 'live' || config.read === 'clipboard' ||
        config.customMatcher || config.parts?.length || config.variants || config.animated || config.isCheckbox ||
        !config.templatePath) {
      throw new ValueReadConfigurationError(`Element "${config.name}": valueMask requires a template-backed live OCR field with one integer ocrRect and no variants or parts.`);
    }
    const files = templateFiles(config.name, config.templatePath);
    if (mask === true) return files.map(file => ({ file }));
    const placeholder = mask?.placeholder;
    if (!placeholder || files.length < 2 || files.filter(file => path.basename(file) === placeholder).length !== 1) {
      throw new ValueReadConfigurationError(`Element "${config.name}": valueMask.placeholder must name one unique template filename alongside a masked template.`);
    }
    return files.map(file => ({ file, placeholder: path.basename(file) === placeholder }));
  }
  if (config.templatePath !== undefined) {
    if (config.variants && typeof config.templatePath !== 'string') {
      throw new ValueReadConfigurationError(`Element "${config.name}" cannot combine template alternatives and variants.`);
    }
    return templateFiles(config.name, config.templatePath).map(file => ({ file }));
  }
  const choices = Object.entries(config.variants ?? {}).flatMap(([variant, entry]) => {
    if (!variant.trim() || !entry?.template) {
      throw new ValueReadConfigurationError(`Element "${config.name}" has an invalid template for variant "${variant}".`);
    }
    enabledFlag(`${config.name}.${variant}`, entry.enabled);
    return templateFiles(`${config.name}.${variant}`, entry.template).map(file => ({ file, variant }));
  });
  if (!choices.length) throw new ValueReadConfigurationError(`Element "${config.name}" has no templatePath or variants`);
  return choices;
}

function unavailableTarget(config: ElementConfig, reason: string): ElementResult {
  const missing = { type: config.type, value: '', isEmpty: false, valueState: 'unavailable' as const,
    unavailableReason: reason, confidence: 0, location: { x: 0, y: 0, width: 0, height: 0 } };
  return { ...missing, name: config.name,
    parts: config.parts?.map(part => ({ ...missing, name: part.name })) };
}

function liveRegions(config: ElementConfig, filledRect: Rect, confidence: number, frame: { cols: number; rows: number }) {
  const readLocation = config.ocrRect && boundedValueRect(filledRect, config.ocrRect, frame.cols, frame.rows)
    ? requestedRect(filledRect, config.ocrRect) : undefined;
  const parts = (config.parts || []).map(part => {
    const validPart = boundedValueRect(filledRect, part, frame.cols, frame.rows);
    const loc = validPart ? requestedRect(filledRect, part) : { x: 0, y: 0, width: 0, height: 0 };
    return { name: part.name, value: '', confidence: validPart ? confidence : 0,
      location: loc, ...(validPart ? { ocrLocation: loc } : {}), isEmpty: true, type: config.type };
  });
  return { ...(readLocation && { ocrLocation: readLocation }), ...(parts.length && { parts }) };
}

// Clip the mask only. The full value region still drives reading and input.
function templateIntersection(box: Rect, width: number, height: number): Rect | undefined {
  const x = Math.max(0, box.x), y = Math.max(0, box.y);
  const right = Math.min(width, box.x + box.width);
  const bottom = Math.min(height, box.y + box.height);
  if (right <= x || bottom <= y) return;
  return { x, y, width: right - x, height: bottom - y };
}

function fitsInside(inner: { cols: number; rows: number }, outer: { cols: number; rows: number }): boolean {
  return inner.cols <= outer.cols && inner.rows <= outer.rows;
}

/** Expand a label-needle match to the full template size, clamped to the image. */
function templateRectAt(match: MatchResult, template: { cols: number; rows: number }, image: { cols: number; rows: number }): Rect {
  const x = Math.max(0, Math.round(match.rect.x));
  const y = Math.max(0, Math.round(match.rect.y));
  return {
    x,
    y,
    width: Math.max(1, Math.min(template.cols, image.cols - x)),
    height: Math.max(1, Math.min(template.rows, image.rows - y)),
  };
}



export interface FieldReadEvidence {
  part?: string;
  source: OcrSource;
  bounds: Rect;
  crop: Buffer;
  ocrInput: Buffer;
  reader?: string;
  rawText: string | null;
  normalizedText: string | null;
  value: string;
}

/**
 * Extracts UI element values from filled screens by comparing them to blank templates
 *
 * @deprecated Class name is outdated. Functionality remains the same but considers renaming to ElementExtractor.
 */
export class FieldExtractor {
  readonly supportsStrictPlacement = true;

  private visionUtil: VisionUtil;
  private ocrUtil: OCRUtil;
  private blankForm: any | null = null;
  private filledForm: any | null = null;
  private blankColor: any | null = null;
  private filledColor: any | null = null;
  private debug: boolean;

  private reader: ReaderScope | undefined;

  constructor(ocrUtil: OCRUtil, debug = false, reader?: OcrReader,
    private readonly readerLanguage = getOcrStrategy()?.language ?? 'eng') {
    if (reader) this.reader = new ReaderScope(reader);
    this.visionUtil = new VisionUtil();
    this.ocrUtil = ocrUtil;
    this.debug = debug;
  }

  // cleanup() runs between screenshots. The reader lives for the entire test.
  async dispose(): Promise<void> {
    this.cleanup();
    await this.reader?.dispose();
  }

  /**
   * Load blank and live screenshots.
   * Blank is the whole screen; widgets on it can move. Do not warp the live
   * shot onto blank — match each template on both images independently.
   */
  async loadForms(blankFormPath: string, filledFormPath: string, references?: ScaledAssets): Promise<void> {
    this.cleanup();
    const blankBuffer = await fs.readFile(blankFormPath);
    const filledBuffer = await fs.readFile(filledFormPath);

    this.blankColor = this.visionUtil.loadImage(references?.image(blankFormPath, blankBuffer) ?? blankBuffer);
    this.filledColor = this.visionUtil.loadImage(filledBuffer);
    this.blankForm = this.visionUtil.toGrayscale(this.blankColor);
    this.filledForm = this.visionUtil.toGrayscale(this.filledColor);

    if (this.debug) {
      console.log('Blank screenshot size:', this.blankForm.size());
      console.log('Live screenshot size:', this.filledForm.size());
    }
  }

  /**
   * Extract values from multiple UI elements
   */
  async extractElements(
    elementConfigs: readonly ElementConfig[] | ElementConfig[],
    options: ExtractionOptions & { ocrThreshold?: number } = {},
  ): Promise<ScreenComparison> {
    if (!this.blankForm || !this.filledForm) {
      throw new Error('Forms not loaded. Call loadForms() first.');
    }

    const results: ElementResult[] = [];

    for (const config of elementConfigs) {
      try {
        results.push(await this.extractElement(config, options));
      } catch (error) {
        if (!(error instanceof LiveValueUnavailableError) || !error.result) throw error;
        results.push(error.result);
      }
    }

    const filledElements = results.filter((r) => r.valueState !== 'unavailable' && !r.isEmpty).length;
    const emptyElements = results.filter((r) => r.valueState !== 'unavailable' && r.isEmpty).length;

    return {
      elements: results,
      totalElements: results.length,
      filledElements,
      emptyElements,
    };
  }


  /**
   * Extract a single UI element value.
   * Match the template on blank (empty control) and on the live screenshot
   * (label needle so typed text does not tank confidence), then OCR the pair
   * of crops. Locations are live-screenshot coordinates for click/fill.
   */
  async extractElement(
    config: ElementConfig,
    options: ElementOptions = {},
  ): Promise<ElementResult> {
    if (!this.blankForm || !this.filledForm) {
      throw new Error('Forms not loaded. Call loadForms() first.');
    }

    if (!config.alternateCapturePath) return this.extractAgainst(config, options, this.blankForm);
    const alternate = await this.loadGrayscaleTemplate(config.alternateCapturePath, config);
    try {
      return await this.extractAgainst(config, options, alternate);
    } finally {
      alternate.delete();
    }
  }

  private async extractAgainst(
    config: ElementConfig,
    options: ElementOptions,
    blankForm: any,
  ): Promise<ElementResult> {
    if (!options.locateOnly) for (const entry of [config, ...(config.parts || [])]) {
      if (entry.ocrSource !== undefined && entry.ocrSource !== 'changes' && entry.ocrSource !== 'live') throw new ValueReadConfigurationError(`Element "${config.name}": ocrSource must be changes or live.`);
    }

    if (config.checkboxStates !== undefined) validateCheckbox(config);
    if (config.customMatcher && config.valueMask === undefined) {
      return await this.extractWithCustomMatcher(config, blankForm);
    }

    const choices = templateChoices(config);
    // Legacy value reads can align to a label smaller than the field. Never
    // use that whole-frame fallback to dispatch an action.
    const strictSection = !!config.sectionTemplatePath && (options.strictSection || !this.usesValueAppearance(config));
    const alternatives = !!config.checkboxStates || !!options.placement || !!config.valueMask || strictSection || Array.isArray(config.templatePath) || !!config.variants;
    const best = alternatives
      ? await this.bestTemplateMatch(this.filledForm, config, choices, strictSection, options.placement) : undefined;
    // State references are local comparisons only. Never search for a tick
    // elsewhere on the screen or align it against the blank form.
    if (config.checkboxStates) {
      if (!best || best.confidence < VISIBLE_CONFIDENCE) {
        return unavailableTarget(config, 'Checkbox anchor was not located.');
      }
      const location = best.location;
      const target = { name: config.name, type: config.type, location, confidence: best.confidence,
        ...best.decision, ...liveRegions(config, location, best.confidence, this.filledForm) };
      if (options.locateOnly) return { ...target, value: '', isEmpty: true };
      const region = target.ocrLocation;
      if (!region) return { ...target, value: '', isEmpty: false, valueState: 'unavailable',
        unavailableReason: 'Checkbox region extends outside the live screenshot.' };
      const crop = this.visionUtil.extractROI(this.filledColor, region);
      let observed: Buffer;
      try { observed = this.visionUtil.matToBuffer(crop); } finally { crop.delete(); }
      const checkbox = await classifyCheckbox(config, observed);
      const summary = checkboxSummary(checkbox, location, region);
      return {
        ...target, checkbox, isEmpty: false, traceImage: observed, traceName: config.name + ' ' + summary,
        ...(checkbox.decision === 'unreadable'
          ? { value: '', valueState: 'unavailable' as const, unavailableReason: summary }
          : { value: checkbox.decision }),
      };
    }
    if (options.placement && !best) return unavailableTarget(config, 'No placement fits the live frame.');
    if (config.valueMask && !best) return unavailableTarget(config, 'No usable field match outside the value region.');
    if (strictSection && !best) {
      return unavailableTarget(config, 'No template fits a confirmed live section.');
    }
    // A visual lookup needs only the live winner. In particular, a smaller blank
    // must never force a section-scoped action to relocate on the whole frame.
    const visualOnly = options.locateOnly ||
      (!config.read && (config.type === ElementType.BUTTON || config.type === ElementType.ICON));
    const livePlacementOnly = options.locateOnly && options.skipBlankAlignment;
    const simpleVisual = visualOnly && !config.charset && !config.ocrRect && !config.parts?.length &&
        !config.isCheckbox && !config.animated && !config.ocrSource &&
        config.type !== ElementType.CHECKBOX && config.type !== ElementType.FIELD &&
        config.type !== ElementType.DROPDOWN;
    if (best && (livePlacementOnly || simpleVisual)) {
      return { name: config.name, type: config.type, value: '', isEmpty: true,
        location: best.location, confidence: best.confidence, ...best.decision };
    }
    const selected = best?.choice ?? choices[0]!;
    const template = await this.loadChoice(config, selected);

    if (template.cols > this.filledForm.cols || template.rows > this.filledForm.rows) {
      template.delete();
      return {
        ...unavailableTarget(config, 'Template is larger than the live screenshot.'),
        appearance: { candidates: choices.map(c => ({ ...c, skipped: 'does not fit' })) },
        ...(config.variants && decideVariant(new Map())),
      };
    }

    let releaseLocation: (() => void) | undefined;
    let filledROI: any;
    let blankROI: any;
    try {
      // The reference can show another appearance at a different position.
      // Blank alignment supplies read geometry only. It never chooses the live target.
      // Masked fields always read live pixels, so they need no blank alignment.
      const blank = config.valueMask ? best
        : alternatives && best ? await this.bestTemplateMatch(blankForm, config, choices, false) : undefined;
      if (alternatives && best && !blank) {
        throw new ValueReadConfigurationError(`Element "${config.name}": no template fits the blank screenshot.`);
      }
      const located = blank && best
        ? { blankRect: blank.location, blankConfidence: blank.confidence,
            filledRect: best.location, filledConfidence: best.confidence, cleanup: undefined }
        : await this.locateOnBoth(template, config, blankForm);
      releaseLocation = located.cleanup;
      const blankRect = located.blankRect;
      const filledRect = located.filledRect;
      const appearance = best?.decision ?? await this.fieldAppearance(
        this.filledForm, config, choices, selected, filledRect, located.filledConfidence, template,
      );

      const source = config.read === 'clipboard' ? 'changes' : config.ocrSource;
      const partSource = (part: NonNullable<ElementConfig['parts']>[number]) =>
        partReadSource(config, part);
      if (options.locateOnly) {
        // An overlay needs locations even when a value cannot be read. Reading
        // validation and anchor-confidence gates belong below this branch.
        return { name: config.name, value: '', confidence: located.filledConfidence,
          location: filledRect, blankLocation: config.valueMask ? undefined : blankRect, isEmpty: true, type: config.type,
          ...appearance, ...liveRegions(config, filledRect, located.filledConfidence, this.filledForm) };
      }
      const isCheckbox = config.type === 'checkbox' || config.isCheckbox;
      const hasLive = config.parts?.length
        ? config.parts.some(part => partSource(part) === 'live') : source === 'live';
      if (config.animated && (source === 'live' || config.parts?.some(part => partSource(part) === 'live'))) {
        throw new ValueReadConfigurationError(`Element "${config.name}": animated presence detection cannot use live OCR. Use changes or disable animated.`);
      }
      if (!isCheckbox && source === 'live' && !config.ocrRect && !config.parts?.length) {
        throw new ValueReadConfigurationError(`Element "${config.name}": live OCR requires an explicit ocrRect excluding labels, borders and menu options.`);
      }
      if (!isCheckbox && hasLive && located.filledConfidence < 0.7) {
        const reason = `Element "${config.name}": live OCR anchor was not located (confidence ${located.filledConfidence.toFixed(3)}).`;
        const unavailable = { value: '', valueState: 'unavailable' as const, unavailableReason: reason,
          isEmpty: false, confidence: located.filledConfidence, location: filledRect, type: config.type };
        throw new LiveValueUnavailableError(reason, { ...unavailable, ...appearance, name: config.name,
          parts: config.parts?.map(part => ({ ...unavailable, name: part.name })) });
      }
      const readRect = offsetRect(filledRect, config.ocrRect, this.filledForm.cols, this.filledForm.rows,
        !config.parts?.length && !isCheckbox && source === 'live' ? { element: config.name } : undefined);
      const blankReadRect = offsetRect(blankRect, config.ocrRect, blankForm.cols, blankForm.rows);
      // A composite reads its parts independently. Comparing the parent first
      // would reject valid regions when only the surrounding artwork resized.
      const threshold = config.animated ? 60 : 80;
      const minDiffPixels = config.animated ? 5 : 10;
      let isEmpty = false;
      if (!config.parts?.length || isCheckbox || config.animated) {
        if (alternatives && source !== 'live' &&
            (readRect.width !== blankReadRect.width || readRect.height !== blankReadRect.height)) {
          const reason = `Element "${config.name}": different appearance sizes require a shared value region for comparison.`;
          // Refreshing another control can also visit a plain heading. Keep its
          // live landmark, but never treat incomparable pixels as an empty read.
          // The read method alone may be inherited from the whole screen.
          if (config.type === ElementType.LABEL && Array.isArray(config.templatePath) &&
              !config.ocrSource && !config.ocrRect && !config.charset &&
              !config.options && !config.swaps && !config.overflow && !config.animated && !isCheckbox) {
            throw new LiveValueUnavailableError(reason, {
              ...unavailableTarget(config, reason), ...appearance,
              location: filledRect, blankLocation: blankRect, confidence: located.filledConfidence,
            });
          }
          throw new ValueReadConfigurationError(reason);
        }
        filledROI = this.visionUtil.extractROI(this.filledForm, readRect);
        blankROI = source === 'live' ? filledROI.clone() : this.visionUtil.extractROI(blankForm, blankReadRect);
        const comparison = this.visionUtil.compareRegions(filledROI, blankROI, threshold, minDiffPixels);
        isEmpty = !comparison.different;
        if (this.debug) {
          console.log(`Element "${config.name}" blank match:`, blankRect, located.blankConfidence);
          console.log(`Element "${config.name}" live match:`, filledRect, located.filledConfidence);
          console.log(`Field "${config.name}" diff pixels:`, comparison.diffPixelCount, `(${comparison.diffPercentage.toFixed(2)}%)`);
        }
      }

      let value = '';
      let parts: ElementResult[] | undefined;
      let traceImage: Buffer | undefined;
      let traceName: string | undefined;
      let ocrRead: ElementResult['ocrRead'];
      if (selected.placeholder) {
        // Only confirmed inline lettering qualifies for this branch (see scoreTemplates).
        isEmpty = true;
      } else if (isCheckbox) {
        if (config.ocrRect) {
          value = this.visionUtil.checkboxChecked(filledROI) ? 'checked' : 'unchecked';
        } else {
          const vsTemplate = this.visionUtil.compareRegions(filledROI, template, threshold, minDiffPixels);
          value = vsTemplate.different ? 'checked' : 'unchecked';
        }
        traceImage = this.visionUtil.matToBuffer(filledROI);
        traceName = `checkbox:${config.name} → ${value}`;
        isEmpty = false;
      } else if (config.animated) {
        value = isEmpty ? 'hidden' : 'visible';
      } else if (config.parts?.length) {
        const ocrThreshold = options.ocrThreshold ?? 50;
        parts = [];
        for (const part of config.parts) {
          const relative = { x: part.x, y: part.y, width: part.width, height: part.height };
          const geometry = { element: config.name, part: part.name };
          const filledPart = offsetRect(filledRect, relative, this.filledForm.cols, this.filledForm.rows, geometry);
          const readSource = partSource(part);
          if (readSource !== 'live' && !boundedValueRect(blankRect, relative, blankForm.cols, blankForm.rows)) {
            throw new ValueReadConfigurationError(`Element "${config.name}" part "${part.name}" does not fit the blank reference screenshot.`);
          }
          const blankPart = readSource === 'live' ? filledPart : requestedRect(blankRect, relative);
          const read = await this.readChangedText(
            blankForm,
            filledPart,
            blankPart,
            part.name,
            config.type,
            part.charset || config.charset,
            undefined,
            ocrThreshold,
            readSource,
            options.onRead,
            (part.read ?? config.read) === 'clipboard',
            part.name,
          );
          parts.push({
            name: part.name,
            value: read.value,
            confidence: located.filledConfidence,
            location: filledPart,
            ocrLocation: filledPart,
            isEmpty: read.isEmpty,
            type: config.type,
            traceImage: read.traceImage,
            traceName: read.traceName,
            ocrRead: read.ocrRead,
          });
        }
        value = parts.map((part) => part.value).filter((text) => text.trim()).join(' ');
        isEmpty = parts.every((part) => part.isEmpty);
      } else {
        const ocrThreshold = options.ocrThreshold ?? 50;
        const read = await this.readChangedText(
          blankForm,
          readRect,
          blankReadRect,
          config.name,
          config.type,
          config.charset,
          config.options,
          ocrThreshold,
          source,
          options.onRead,
          config.read === 'clipboard',
        );
        value = read.value;
        isEmpty = read.isEmpty;
        traceImage = read.traceImage;
        traceName = read.traceName;
        ocrRead = read.ocrRead;
      }


      return {
        name: config.name,
        value,
        confidence: located.filledConfidence,
        location: filledRect,
        ocrLocation: readRect,
        blankLocation: config.valueMask ? undefined : blankRect,
        isEmpty,
        type: config.type,
        ...appearance,
        parts,
        traceImage,
        traceName,
        ocrRead,
      };
    } finally {
      filledROI?.delete();
      blankROI?.delete();
      template.delete();
      releaseLocation?.();
    }
  }

  /**
   * Match a field template on blank and on the live screenshot independently.
   * Java POC aligned scanned forms then cropped at blank coords; here the blank
   * is a full screen and windows can move, so each image gets its own match.
   */
  private async locateOnBoth(
    template: any,
    config: ElementConfig,
    blankForm: any,
  ): Promise<{
    blankRect: Rect;
    filledRect: Rect;
    blankConfidence: number;
    filledConfidence: number;
    cleanup: () => void;
  }> {
    let sourceBlank = blankForm;
    let sourceFilled = this.filledForm!;
    let blankOrigin: Rect | undefined;
    let filledOrigin: Rect | undefined;
    const toDelete: any[] = [];
    const cleanup = () => {
      for (const mat of toDelete) mat.delete();
      if (sourceBlank !== blankForm) sourceBlank.delete();
      if (sourceFilled !== this.filledForm) sourceFilled.delete();
    };

    try {
      if (config.sectionTemplatePath) {
        const sectionTemplate = await this.loadGrayscaleTemplate(config.sectionTemplatePath, config);
        try {
          this.checkScaledNeedle(sectionTemplate, config);
          if (fitsInside(template, sectionTemplate) && fitsInside(sectionTemplate, blankForm)
            && fitsInside(sectionTemplate, this.filledForm!)) {
            blankOrigin = this.visionUtil.matchTemplate(blankForm, sectionTemplate).rect;
            filledOrigin = this.visionUtil.matchTemplate(this.filledForm!, sectionTemplate).rect;
            sourceBlank = this.visionUtil.extractROI(blankForm, blankOrigin);
            sourceFilled = this.visionUtil.extractROI(this.filledForm!, filledOrigin);
          }
        } finally { sectionTemplate.delete(); }
      }

      const needle = this.labelNeedle(template, config);
      if (needle !== template) toDelete.push(needle);
      this.checkScaledNeedle(needle, config);
      const blankMatch = this.visionUtil.matchTemplate(sourceBlank, needle);
      const filledMatch = this.visionUtil.matchTemplate(sourceFilled, needle);

      return {
        blankRect: addOrigin(templateRectAt(blankMatch, template, sourceBlank), blankOrigin),
        filledRect: addOrigin(templateRectAt(filledMatch, template, sourceFilled), filledOrigin),
        blankConfidence: blankMatch.confidence,
        filledConfidence: filledMatch.confidence,
        cleanup,
      };
    } catch (error) {
      cleanup();
      throw error;
    }
  }

  // Normalized correlation returns a spurious perfect score for a flat needle.
  // A detailed original can collapse to a single shade after downsampling.
  private checkScaledNeedle(needle: any, config: ElementConfig) {
    if (!scaledAssets(config)) return;
    const { minVal, maxVal } = getCv().minMaxLoc(needle);
    if (minVal === maxVal) throw new ValueReadConfigurationError(`Element "${config.name}": scaled template has no visible detail.`);
  }

  private async loadGrayscaleTemplate(file: string, config?: ElementConfig) {
    const bytes = await fs.readFile(file);
    const color = this.visionUtil.loadImage(config ? scaledAssets(config)?.image(file, bytes) ?? bytes : bytes);
    try {
      return this.visionUtil.toGrayscale(color);
    } finally { color.delete(); }
  }

  private async loadChoice(config: ElementConfig, choice: TemplateChoice) {
    try {
      return await this.loadGrayscaleTemplate(choice.file, config);
    } catch (error) {
      const variant = choice.variant ? ` variant "${choice.variant}"` : '';
      throw new ValueReadConfigurationError(
        `Element "${config.name}"${variant}: cannot load template "${choice.file}": ${String(error)}`, { cause: error },
      );
    }
  }

  private usesValueAppearance(config: ElementConfig): boolean {
    return !!config.variants && !!config.ocrRect && !config.isCheckbox &&
      (!config.type || config.type === ElementType.FIELD || config.type === ElementType.DROPDOWN);
  }

  // Constrain candidate selection to the same section used during extraction.
  private async bestTemplateMatch(image: any, config: ElementConfig, choices: TemplateChoice[], strictSection = !this.usesValueAppearance(config), scope?: PlacementScope) {
    if (!config.sectionTemplatePath) {
      return this.scoreTemplates(image, config, choices, scope);
    }
    const section = await this.loadGrayscaleTemplate(config.sectionTemplatePath, config);
    try {
      this.checkScaledNeedle(section, config);
      if (!fitsInside(section, image)) {
        if (strictSection) return;
        return this.scoreTemplates(image, config, choices, scope);
      }
      const match = this.visionUtil.matchTemplate(image, section, undefined, peakSearch(scope));
      if (scope) {
        const file = config.sectionTemplatePath;
        const others = match.others ?? (match.second ? [match.second] : []);
        requireUniquePlacement(scope, config.name + ' section', { ...match, file },
          others.map(peak => ({ ...peak, file })), this.visionUtil, image);
        requireCompleteSearch(config.name + ' section', !!match.incomplete);
      }
      if (strictSection && (!(match.confidence >= 0.7) || section.data.every((v: number) => v === section.data[0]))) return;
      const origin = match.rect;
      const crop = this.visionUtil.extractROI(image, origin);
      try {
        const best = await this.scoreTemplates(crop, config, choices, scope, origin);
        // Mirror locateOnBoth when no saved field fits the section.
        if (!best) return strictSection ? undefined : this.scoreTemplates(image, config, choices, scope);
        return { ...best, location: addOrigin(best.location, origin) };
      } finally { crop.delete(); }
    } finally { section.delete(); }
  }

  // Score every appearance on the same frame. Keep declaration order on ties.
  private async scoreTemplates(image: any, config: ElementConfig, choices: TemplateChoice[], scope?: PlacementScope, origin?: Rect) {
    const peaks: Peak[] = [];
    let incomplete = false;
    // Keep only the strongest score per state. Two copies of the same
    // appearance must never compete with each other.
    const candidates: AppearanceCandidate[] = [];
    const scores = new Map<string, number>();
    const pixelMatches = new Set<TemplateChoice>();
    const visualStates = !!config.variants && !this.usesValueAppearance(config);
    let best: { choice: TemplateChoice; confidence: number; location: Rect; peak: MatchResult; mask: Rect | undefined } | undefined;
    for (const choice of choices) {
      const candidate: AppearanceCandidate = { file: choice.file, ...(choice.variant && { variant: choice.variant }), skipped: 'does not fit' };
      candidates.push(candidate);
      const template = await this.loadChoice(config, choice);
      let needle = template;
      try {
        if (config.valueMask) {
          const rect = config.ocrRect!;
          if (rect.x + rect.width > template.cols || rect.y + rect.height > template.rows ||
              (rect.width === template.cols && rect.height === template.rows)) {
            throw new ValueReadConfigurationError(`Element "${config.name}": ocrRect must fit inside "${choice.file}" and leave visible pixels.`);
          }
          if (!fitsInside(template, image)) continue;
        }
        // Reject an oversized appearance even if its label alone would fit.
        if ((config.checkboxStates || config.sectionTemplatePath || choice.variant || Array.isArray(config.templatePath)) && !fitsInside(template, image)) continue;
        // Only value-checked fields can rely on the label alone for location.
        // A button or icon must prove its state with the whole image.
        // An authored label may include the checkbox. Exclude that changing
        // patch for plain anchors, but preserve explicit whole-image variants.
        const excludeValue = (config.checkboxStates && !visualStates) || (config.valueMask && !choice.placeholder);
        const mask = excludeValue ? templateIntersection(
          scaledAssets(config)?.matchingMask(config, choice.file, template.cols, template.rows) ?? config.ocrRect!,
          template.cols, template.rows,
        ) : undefined;
        needle = visualStates || config.valueMask || config.checkboxStates ? template : this.labelNeedle(template, config);
        if (needle.cols > image.cols || needle.rows > image.rows) continue;
        if (scaledAssets(config)) this.checkScaledNeedle(needle, config);
        else if (scope || config.checkboxStates || Array.isArray(config.templatePath) || visualStates) {
          const { minVal, maxVal } = getCv().minMaxLoc(needle);
          if (minVal === maxVal) {
            throw new ValueReadConfigurationError(`Element "${config.name}": constant-color template "${choice.file}" cannot locate an element.`);
          }
        }
        const response = mask
          ? this.visionUtil.matchOutsideValue(image, template, mask, peakSearch(scope))
          : this.visionUtil.matchTemplate(image, needle, undefined, peakSearch(scope));
        if (!response || !Number.isFinite(response.confidence)) {
          candidate.skipped = 'no finite score';
          continue;
        }
        incomplete ||= !!response.incomplete;
        // A higher whole-image score can still have the wrong placeholder.
        // Validate each placement independently, retaining score order.
        const valid = (peak: Pick<MatchResult, 'rect'>) =>
          !choice.placeholder || this.samePlaceholder(image, template, config.ocrRect!, peak.rect);
        let match: MatchResult | undefined = valid(response) ? response : undefined;
        if (scope) {
          if (match) peaks.push({ ...match, file: choice.file });
          const others = response.others ?? (match && response.second ? [response.second] : []);
          for (const peak of others) {
            if (!valid(peak)) continue;
            peaks.push({ ...peak, file: choice.file });
            match ??= { ...peak, location: { x: peak.rect.x, y: peak.rect.y } };
          }
        }
        if (!match) {
          candidate.skipped = 'placeholder pixels differ';
          continue;
        }
        delete candidate.skipped;
        candidate.confidence = match.confidence;
        if (choice.variant) {
          scores.set(choice.variant, Math.max(match.confidence, scores.get(choice.variant) ?? -Infinity));
          // Normalized correlation can hide the shading change between enabled
          // and disabled buttons. Preserve evidence before releasing the crop.
          if (visualStates && choices.length > 1 && match.confidence >= confidenceFloor) {
            const actual = this.visionUtil.extractROI(image, match.rect);
            try {
              if (!this.visionUtil.compareRegions(template, actual, VALUE_PIXEL_TOLERANCE, 0).different) {
                pixelMatches.add(choice);
              }
            } finally { actual.delete(); }
          }
        }
        // A verified inline hint is positive evidence of an empty value.
        // A masked score ignores those exact pixels and cannot overrule it.
        const hint = choice.placeholder === true && match.confidence >= 0.7;
        const bestHint = best?.choice.placeholder === true && best.confidence >= 0.7;
        if (!best || (hint === bestHint ? match.confidence > best.confidence : hint)) {
          best = { choice, mask, peak: match, confidence: match.confidence, location: templateRectAt(match, template, image) };
        }
      } finally {
        if (needle !== template) needle.delete();
        template.delete();
      }
    }
    if (!best) {
      requireCompleteSearch(config.name, incomplete);
      return;
    }
    if (scope) requireUniquePlacement(scope, config.name, { ...best.peak, file: best.choice.file }, peaks,
      this.visionUtil, image, origin, config.type === ElementType.FIELD ? config.ocrRect : best.mask);
    requireCompleteSearch(config.name, incomplete);
    // Evidence from another image of the same state must not validate a
    // different winning location.
    const confirmed = pixelMatches.has(best.choice)
      ? new Set([...pixelMatches].map(choice => choice.variant!)) : undefined;
    if (this.usesValueAppearance(config)) return { ...best, decision: undefined };
    const decision = visualStates ? decideVariant(scores, confirmed) : undefined;
    const accepted = visualStates ? !!decision?.variant : best.confidence >= 0.7;
    const appearance = { candidates, ...(accepted && { matched: candidates[choices.indexOf(best.choice)]! }) };
    return { ...best, decision: {
      ...decision, appearance,
      ...(decision?.variant && enabledFlag(config.name, config.variants?.[decision.variant]?.enabled)),
    } };
  }

  private samePlaceholder(image: any, template: any, region: Rect, location: Rect): boolean {
    const expected = this.visionUtil.extractROI(template, region);
    const actual = this.visionUtil.extractROI(image, requestedRect(location, region));
    try {
      // Constant templates yield a spurious perfect normalized correlation.
      const { minVal, maxVal } = getCv().minMaxLoc(expected);
      if (minVal === maxVal) throw new ValueReadConfigurationError('A placeholder must contain visible text inside ocrRect.');
      return this.visionUtil.matchTemplate(actual, expected).confidence >= PLACEHOLDER_CORRELATION;
    } finally {
      actual.delete();
      expected.delete();
    }
  }

  /** Label confidence locates the field. Only its value pixels can identify its appearance. */
  private async fieldAppearance(
    image: any, config: ElementConfig, choices: TemplateChoice[], selected: TemplateChoice,
    location: Rect, confidence: number, selectedTemplate?: any,
  ): Promise<Pick<ElementResult, 'variant' | 'variantRejection' | 'variantCandidates' | 'appearance' | 'enabled'>> {
    const region = config.ocrRect;
    if (!selected.variant) return { appearance: singleAppearance(selected, confidence) };
    const candidates: AppearanceCandidate[] = choices.map(c => ({ ...c }));
    const unavailable = (variantRejection: string) => ({
      variantRejection, appearance: { candidates: candidates.map(c => ({ ...c, skipped: variantRejection })) },
    });
    if (!region || !this.usesValueAppearance(config)) return decideVariant(new Map());
    if (!(confidence >= 0.7)) return unavailable('Field anchor is not visible.');
    if (!boundedValueRect(location, region, image.cols, image.rows)) {
      return unavailable('Value region is outside the screenshot.');
    }

    const bounds = offsetRect(location, region, image.cols, image.rows);
    const actual = this.visionUtil.extractROI(image, bounds);
    const matches = new Set<string>();
    const evidence: string[] = [];
    try {
      const { minVal, maxVal } = getCv().minMaxLoc(actual);
      if (maxVal - minVal <= VALUE_PIXEL_TOLERANCE) return unavailable('Value region is blank or lacks contrast.');
      for (const [index, choice] of choices.entries()) {
        const candidate = candidates[index]!;
        const template = choice === selected && selectedTemplate
          ? selectedTemplate : await this.loadChoice(config, choice);
        try {
          const origin = { x: 0, y: 0, width: template.cols, height: template.rows };
          if (!boundedValueRect(origin, region, template.cols, template.rows)) {
            candidate.skipped = 'value region outside template';
            evidence.push(`${choice.variant}: value region outside template`);
            continue;
          }
          // A different variant must support this exact field, even if it also
          // has a stronger match elsewhere on the page.
          if (choice !== selected && !this.anchorMatchesAt(image, template, config, location)) {
            candidate.skipped = 'different anchor';
            evidence.push(`${choice.variant}: different anchor`);
            continue;
          }
          const expected = this.visionUtil.extractROI(template, offsetRect(origin, region, template.cols, template.rows));
          try {
            // Even a small stroke can distinguish two values. Tolerate minor shading only.
            const { diffPixelCount } = this.visionUtil.compareRegions(expected, actual, VALUE_PIXEL_TOLERANCE, 0);
            candidate.differingPixels = diffPixelCount;
            if (diffPixelCount === 0) matches.add(choice.variant!);
            else evidence.push(`${choice.variant}: ${diffPixelCount} differing value pixels`);
          } finally { expected.delete(); }
        } finally { if (template !== selectedTemplate) template.delete(); }
      }
    } finally { actual.delete(); }
    if (matches.size === 1) {
      const matched = candidates.find(c => c.differingPixels === 0)!;
      const variant = matched.variant!;
      return { variant, ...enabledFlag(config.name, config.variants?.[variant]?.enabled), appearance: { candidates, matched } };
    }
    if (matches.size > 1) return {
      appearance: { candidates }, variantCandidates: [...matches],
      variantRejection: `Ambiguous value appearance: ${[...matches].join(', ')}.`,
    };
    return { appearance: { candidates }, variantRejection: `No matching value appearance (${evidence.join('; ')}).` };
  }

  private anchorMatchesAt(image: any, template: any, config: ElementConfig, location: Rect): boolean {
    const needle = this.labelNeedle(template, config);
    try {
      this.checkScaledNeedle(needle, config);
      if (location.x + needle.cols > image.cols || location.y + needle.rows > image.rows) return false;
      const anchor = this.visionUtil.extractROI(image, { ...location, width: needle.cols, height: needle.rows });
      try { return this.visionUtil.matchTemplate(anchor, needle).confidence >= 0.7; }
      finally { anchor.delete(); }
    } finally { if (needle !== template) needle.delete(); }
  }

  private labelNeedle(template: any, config: ElementConfig): any {
    // A detached value region can be anchored to a title above it. In that case
    // the whole template is stable; a tiny left strip would lose its identity.
    if (config.ocrRect && (config.ocrRect.y >= template.rows || config.ocrRect.y + config.ocrRect.height <= 0 || config.ocrRect.x >= template.cols)) return template;
    const labelWidth = config.ocrRect?.x;
    if (labelWidth === undefined || labelWidth < 8 || labelWidth >= template.cols) {
      return template;
    }
    return this.visionUtil.extractROI(template, {
      x: 0,
      y: 0,
      width: labelWidth,
      height: template.rows,
    });
  }

  private async readChangedText(
    blankForm: any,
    filledRect: Rect,
    blankRect: Rect,
    name: string,
    type: ElementConfig['type'],
    charsetPreset: ElementConfig['charset'],
    options: string[] | undefined,
    ocrThreshold: number,
    source: OcrSource = 'changes',
    onRead?: (evidence: FieldReadEvidence) => void,
    clipboard = false,
    part?: string,
  ): Promise<{ value: string; isEmpty: boolean; traceImage: Buffer; traceName: string; ocrRead?: ElementResult['ocrRead'] }> {
    const filledROI = this.visionUtil.extractROI(this.filledForm!, filledRect);
    const blankROI = source === 'live' ? undefined : this.visionUtil.extractROI(blankForm, blankRect);
    const ocrImage = source === 'live' ? filledROI.clone() : this.visionUtil.isolateChangedForOcr(filledROI, blankROI, ocrThreshold);
    try {
      let value = '';
      let rawText: string | null = null;
      let normalizedText: string | null = null;
      let traceImage: Buffer;
      const reader = clipboard ? undefined : this.reader;
      if (this.visionUtil.hasEnoughInk(ocrImage, 3)) {
        const resolvedPreset = charsetPreset ?? resolveOcrCharset(name);
        const explicit = resolvedPreset && resolvedPreset !== 'auto';
        if (reader && explicit && isUnknownCharsetName(resolvedPreset)) {
          throw new ValueReadConfigurationError(`OCR reader "${reader.name}": unknown charset "${resolvedPreset}".`);
        }
        const charset = charsetForField(name, type, resolvedPreset);
        const charsetOpt = charset !== undefined ? { charset } : {};
        const prep = this.visionUtil.ocrPrepOptions(ocrImage, charsetOpt);
        const prepared = this.visionUtil.prepareForOcr(ocrImage, prep.scale, { ...prep, ...charsetOpt });
        try {
          traceImage = this.visionUtil.matToBuffer(prepared);
          // A uniform/empty crop can become all white during thresholding.
          // Do not let OCR hallucinate a letter from a blank selected value.
          if (this.visionUtil.hasEnoughInk(prepared, 3)) {
            if (reader) {
              // Keep both blank-image gates. The reader handles its own scaling and thresholding.
              traceImage = this.visionUtil.matToBuffer(ocrImage);
              rawText = await reader.read(traceImage, this.readerLanguage, explicit ? charset : undefined);
              normalizedText = normalizeOcrText(rawText);
            } else {
              normalizedText = await this.ocrUtil.extractText(traceImage, onRead
                ? { ...charsetOpt, onRawText: text => { rawText = text; } }
                : charsetOpt);
            }
            value = pickFromOptions(normalizedText, source === 'live' ? undefined : options);
          }
        } finally { prepared.delete(); }
      } else {
        traceImage = this.visionUtil.matToBuffer(ocrImage);
      }
      if (onRead) {
        const crop = this.visionUtil.extractROI(this.filledColor, filledRect);
        try {
          onRead({
            ...(part !== undefined && { part }),
            source, bounds: filledRect, crop: this.visionUtil.matToBuffer(crop),
            ...(reader && { reader: reader.name }),
            ocrInput: traceImage, rawText, normalizedText, value,
          });
        } finally { crop.delete(); }
      }
      const ocrRead = reader && rawText !== null ? { reader: reader.name, rawText } : undefined;
      return { value, isEmpty: !value.trim(), traceImage, ocrRead, traceName: `ocr-${source}:${name} → ${value || '(empty)'}` };
    } finally {
      ocrImage.delete();
      filledROI.delete();
      blankROI?.delete();
    }
  }

  /**
   * Match an element's template against a live screenshot (no blank alignment).
   * Uses the label portion when ocrRect is set so filled values do not tank confidence.
   */
  async locateOnScreenshot(screenshotPath: string, config: ElementConfig, options?: { strictAppearance?: boolean; textScope?: string }): Promise<ElementResult> {
    // Explicit appearance assertions require the entire template to fit.
    // Text scopes still enforce the section and label contrast, but a scalar
    // field can anchor by its label when the value extends off screen.
    if (options?.strictAppearance && !options.textScope && typeof config.templatePath === 'string' && !config.variants) {
      config = { ...config, templatePath: [config.templatePath] };
    }
    const choices = templateChoices(config);
    const shot = await this.loadGrayscaleTemplate(screenshotPath);
    try {
      const best = await this.bestTemplateMatch(shot, config, choices, options?.strictAppearance, options?.textScope);
      return {
        name: config.name, type: config.type, value: '', isEmpty: true,
        ...(best ? best.decision ?? await this.fieldAppearance(shot, config, choices, best.choice, best.location, best.confidence)
          : { ...(config.variants && decideVariant(new Map())),
            appearance: { candidates: choices.map(c => ({ ...c, skipped: 'does not fit' })) } }),
        ...(best && liveRegions(config, best.location, best.confidence, shot)),
        confidence: best?.confidence ?? 0,
        location: best?.location ?? { x: 0, y: 0, width: 0, height: 0 },
      };
    } finally {
      shot.delete();
    }
  }

  /**
   * Extract element using custom matcher function
   */
  private async extractWithCustomMatcher(config: ElementConfig, blankForm: any): Promise<ElementResult> {
    if (!config.customMatcher) {
      throw new Error('customMatcher is required');
    }

    if (typeof config.templatePath !== 'string' || !config.templatePath) {
      throw new ValueReadConfigurationError(`Element "${config.name}" with customMatcher requires a single templatePath`);
    }

    const template = await this.loadGrayscaleTemplate(config.templatePath, config);
    const located = await this.locateOnBoth(template, config, blankForm).catch(error => { template.delete(); throw error; });
    const filledROI = this.visionUtil.extractROI(this.filledForm!, located.filledRect);
    const blankROI = this.visionUtil.extractROI(blankForm, located.blankRect);

    const context: import('./types.js').CustomMatcherContext = {
      blankROI,
      filledROI,
      templateROI: template,
      location: located.filledRect,
      config,
      utils: {
        createDiffImage: (roi1: any, roi2: any, threshold = 80) =>
          this.visionUtil.createDiffImage(roi1, roi2, threshold),
        isolateChangedForOcr: (filled: any, blank: any, threshold = 50) =>
          this.visionUtil.isolateChangedForOcr(filled, blank, threshold),
        matToBuffer: (mat: any) =>
          this.visionUtil.matToBuffer(mat),
        compareRegions: (roi1: any, roi2: any, threshold = 80, minDiffPixels = 10) =>
          this.visionUtil.compareRegions(roi1, roi2, threshold, minDiffPixels),
      },
    };

    const customResult = await config.customMatcher(context);

    filledROI.delete();
    blankROI.delete();
    template.delete();
    located.cleanup();

    return {
      name: config.name,
      value: customResult.value,
      confidence: customResult.confidence,
      location: located.filledRect,
      ocrLocation: located.filledRect,
      blankLocation: located.blankRect,
      isEmpty: customResult.isEmpty,
      type: config.type,
      metadata: customResult.metadata,
    };
  }

  /**
   * Clean up OpenCV matrices
   */
  cleanup(): void {
    if (this.blankForm) {
      this.blankForm.delete();
      this.blankForm = null;
    }
    if (this.filledForm) {
      this.filledForm.delete();
      this.filledForm = null;
    }
    if (this.blankColor) {
      this.blankColor.delete();
      this.blankColor = null;
    }
    if (this.filledColor) {
      this.filledColor.delete();
      this.filledColor = null;
    }
  }
}

