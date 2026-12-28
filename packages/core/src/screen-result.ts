import { usesCheckboxStates } from './checkbox-states.js';
import { readCrops } from './read-retry-evidence.js';
import type { ExtractionOptions } from './field-extractor.js';
import { scaleRevision, scaledAssets, type ScaledAssets } from './screen-scale.js';
import { PNG } from 'pngjs';
import { appearanceFrame, themeTargets, checkAppearance, type AppearanceFrame, type AppearanceCheck } from './appearance-check.js';
import { templateFiles } from './template-files.js';
import { ReadGeometryError, attachReadGeometry } from './read-geometry.js';
import { LocatorError, type LocatorScope } from './ocr-locator.js';
import { attachPlacements, lookupFeedback, type LookupMiss } from './lookup-evidence.js';
import { getGlobalConfig } from './configure.js';
import { cssInputRect, type ActionStrategies } from './strategies.js';
import { AmbiguousPlacementError, ScreenHandlerError, ValueReadConfigurationError } from './types.js';
import { withExtractorFrame } from './extractor-queue.js';
import { randomUUID } from 'node:crypto';
import type { ElementConfig, ElementResult, Rect, ScreenComparison } from './types.js';
import type { ScreenConfig } from './screen-config.js';
import { hasLocationOverride, ScreenElement, retryAttempts, VISIBLE_CONFIDENCE, type MatchOptions, type WaitForOptions } from './element.js';
import { openedMenu } from './menu-region.js';
import { AmbiguousTextError, findAllMatches, TextElement, captureScaledScreenshot, matchPageText, type TextQuery, type TextElementOptions, type TextLookupOptions, type TextMatch } from './text-element.js';
import type { Page } from '@playwright/test';
import { attachOcrImage, ocrStep, expectTimeout } from './ocr-step.js';
import { hideOcrOverlay, overlayBoxesFromResult, showOcrOverlay } from './ocr-overlay.js';
import { unhoverBeforeCapture } from './unhover.js';
import { resolveCharsetSwaps, getOCRUtil, getOcrStrategy, type FieldRead } from './utils/ocr.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { runHandlers } from './screen-handler.js';
import { createTable, type Table } from './table/index.js';
import type { VisualTableDefinition } from './table/vision.js';

export type ScreenExtractor = {
  readonly supportsStrictPlacement?: boolean;
  loadForms(blankFormPath: string, filledFormPath: string, references?: ScaledAssets): Promise<void>;
  locateOnScreenshot(screenshotPath: string, config: ElementConfig, options?: { strictAppearance?: boolean; textScope?: string }): Promise<ElementResult>;
  extractElements?(
    configs: readonly ElementConfig[] | ElementConfig[],
    options?: ExtractionOptions,
  ): Promise<ScreenComparison>;
  extractFields?(
    configs: readonly ElementConfig[] | ElementConfig[],
  ): Promise<{
    fields: ElementResult[];
    totalFields: number;
    filledFields: number;
    emptyFields: number;
  }>;
};

type TextMatchOptions = { preservePunctuation?: boolean };
type CaptureOptions = TextMatchOptions & { strict?: boolean };
type TextBoundary = { direction: 'below' | 'above' | 'leftOf' | 'rightOf'; anchor: string };
type TextScope = readonly TextBoundary[];

function textScopeLabel(scope?: TextScope): string {
  return 'screen' + (scope?.map(({ direction, anchor }) => `.${direction}(${JSON.stringify(anchor)})`).join('') ?? '');
}

export interface ScopedTextLookup {
  getByText(query: TextQuery, options?: TextLookupOptions): Promise<TextElement>;
  getAllByText(query: TextQuery, options?: TextMatchOptions): Promise<TextElement[]>;
  toContainText(query: TextQuery, options?: TextElementOptions): Promise<void>;
}

export interface LandmarkTextLookup extends ScopedTextLookup {
  below(name: string): LandmarkTextLookup;
  above(name: string): LandmarkTextLookup;
  leftOf(name: string): LandmarkTextLookup;
  rightOf(name: string): LandmarkTextLookup;
}

type CapturedFrame = { image: Buffer; sequence: number; revision: number; deviceScale?: number | undefined };

export type ScreenHost = {
  locator?: LocatorScope;
  extractor: ScreenExtractor;
  screen: ScreenConfig;
  shotDir: string;
  atScale?: (scale: number) => ScreenConfig;
  overlay?: boolean;
  /** Override global unhoverBeforeCapture for this bind. */
  unhover?: boolean;
  /** init()-level read override — wins over index.json, loses to call site. */
  initRead?: FieldRead;
  actions?: ActionStrategies;
  placementCrops?: boolean;
};

async function extractComparison(
  host: ScreenHost,
  shot: string,
  configs: readonly ElementConfig[] | ElementConfig[],
  options?: ExtractionOptions,
): Promise<ScreenComparison> {
  const { extractor } = host;
  if (extractor.extractElements) {
    try {
      return await extractor.extractElements(configs, options);
    } catch (error) {
      if (!(error instanceof ReadGeometryError)) throw error;
      const failure = new ReadGeometryError(error.geometry, host.screen.name);
      await attachReadGeometry(failure, shot);
      throw failure;
    }
  }
  if (!extractor.extractFields) {
    throw new Error('Extractor must implement extractElements or extractFields');
  }
  const extracted = await extractor.extractFields(configs);
  return {
    elements: extracted.fields,
    totalElements: extracted.totalFields,
    filledElements: extracted.filledFields,
    emptyElements: extracted.emptyFields,
  };
}

// A default field reader is not a request to read the artwork on every
// button and icon. An explicit element read or value geometry still opts in.
function elementRead(config: ElementConfig, initRead?: FieldRead, globalRead?: FieldRead) {
  if ((config.type === 'button' || config.type === 'icon') && !config.read &&
      !config.charset && !config.ocrRect && !config.parts?.length && !config.ocrSource &&
      !config.isCheckbox && !config.animated) return undefined;
  return initRead ?? config.read ?? globalRead;
}

function extractionConfigs(host: ScreenHost): ElementConfig[] {
  const globalRead = getOcrStrategy()?.read;
  return host.screen.elementConfigs.map(config => ({ ...config,
    read: elementRead(config, host.initRead, globalRead),
    ...(config.parts && { parts: config.parts.map(part => ({ ...part,
      read: part.read ?? host.initRead ?? config.read ?? globalRead })) }),
  }));
}

/**
 * Playwright-style screen result wrapper
 * Provides chainable access to elements with assertions
 */
export class ScreenResult {
  [scaleRevision] = 0;

  /** Set the absolute live-to-authored pixel ratio. The next lookup observes a fresh frame. */
  setScale(scale: number): void {
    if (!this.host?.atScale) throw new Error('setScale requires a live vision.screen() or bindOcrScreen() binding.');
    if (!Number.isFinite(scale) || scale <= 0) throw new RangeError('Screen scale must be a positive finite number.');
    if ((scaledAssets(this.host.screen)?.scale ?? 1) === scale) return;
    // Rebuild from the original definition before discarding any valid observations.
    this.host.screen = this.host.atScale(scale);
    this[scaleRevision]++;
    this.completedFrame = ++this.nextFrame;
    this.locationOverrides.clear();
    this.comparison = { elements: [], totalElements: 0, filledElements: 0, emptyElements: 0 };
    this.refreshing = undefined;
    this.markDirty();
  }

  private requireScale(revision: number) {
    if (revision !== this[scaleRevision]) {
      throw new ValueReadConfigurationError('Screen scale changed during lookup. Retry the operation at the new scale.');
    }
  }

  private dirty = false;
  private revision = 0;
  private nextFrame = 0;
  private completedFrame = 0;
  private refreshing: Promise<void> | undefined;
  // Locator-only observations never replace a completed value comparison.
  private locationOverrides = new Map<string, {result:ElementResult; frame:number}>();

  constructor(
    private comparison: ScreenComparison,
    private page?: Page,
    private host?: ScreenHost,
  ) {}

  /**
   * Construct a ScreenResult pre-populated from an already-taken screenshot.
   * Used by screen handler dispatch — avoids an extra screenshot round-trip.
   */
  static async fromShot(shot: string, page: Page, host: ScreenHost): Promise<ScreenResult> {
    const comparison = await withExtractorFrame(host.extractor, async () => {
      await host.extractor.loadForms(host.screen.blankScreenPath, shot, scaledAssets(host.screen));
      return extractComparison(host, shot, extractionConfigs(host));
    });
    return new ScreenResult(comparison, page, host);
  }

  /**
   * Bind a screen to a live page so element().waitFor / fill / click can screenshot and match.
   */
  static bind(
    page: Page,
    extractor: ScreenExtractor,
    screen: ScreenConfig,
    shotDir: string,
    options: { atScale?: (scale: number) => ScreenConfig; locator?: LocatorScope; overlay?: boolean; unhover?: boolean; initRead?: FieldRead; actions?: ActionStrategies; placementCrops?: boolean } = {},
  ): ScreenResult {
    return new ScreenResult({
      elements: [],
      totalElements: 0,
      filledElements: 0,
      emptyElements: 0,
    }, page, {
      extractor,
      placementCrops: options.placementCrops ?? true,
      ...(options.atScale && { atScale: options.atScale }),
      ...(options.locator && { locator: options.locator }),
      screen,
      shotDir,
      ...(options.actions !== undefined && { actions: { ...options.actions } }),
      ...(options.overlay !== undefined && { overlay: options.overlay }),
      ...(options.unhover !== undefined && { unhover: options.unhover }),
      ...(options.initRead !== undefined && { initRead: options.initRead }),
    });
  }

  /**
   * Get an element by name
   * Returns a ScreenElement with chainable assertions
   */
  element(name: string): ScreenElement {
    const found = this.elementResult(name);
    if (found) {
      return new ScreenElement(found, this.page, this.host ? this : undefined);
    }
    const config = this.host?.screen.elementConfigs.find(c => c.name === name);
    if (this.host && config) {
      const placeholder: ElementResult = {
        name,
        value: '',
        location: { x: 0, y: 0, width: 0, height: 0 },
        isEmpty: true,
      };
      if (config.type) placeholder.type = config.type;
      return new ScreenElement(placeholder, this.page, this);
    }
    throw new Error(`Element "${name}" not found in screen results`);
  }

  get [readCrops](): boolean { return this.host?.placementCrops ?? true; }

  templateManagerLink(element: string): string | undefined {
    const base = getGlobalConfig().templateManager;
    if (!base || !this.host?.screen.elementConfigs.some(config => config.name === element)) return;
    const url = URL.canParse(base) ? new URL(base) : undefined;
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
    if (url.pathname === '/') url.pathname = '/template-manager';
    url.searchParams.set('screen', this.host.screen.name);
    url.searchParams.set('element', element);
    return url.href;
  }

  [usesCheckboxStates](name: string): boolean {
    return !!this.host?.screen.elementConfigs.find(item => item.name === name)?.checkboxStates;
  }

  [hasLocationOverride](name: string): boolean {
    return this.locationOverrides.has(name);
  }

  elementResult(name: string, partName?: string): ElementResult | undefined {
    const found = this.locationOverrides.get(name)?.result ?? this.comparison.elements.find(e => e.name === name);
    if (!found) return undefined;
    if (!partName) return found;
    return found.parts?.find(part => part.name === partName);
  }

  matchOptions(name: string, partName?: string): MatchOptions {
    const config = this.host?.screen.elementConfigs.find(c => c.name === name);
    if (!config) return {};
    const part = partName ? config.parts?.find(row => row.name === partName) : undefined;
    const match: MatchOptions = {};
    // Resolution order: part > init() override > config (index.json) > Strategies.Ocr > (built-in defaults in element.ts)
    const strategy = getOcrStrategy();
    const swaps = part?.swaps ?? resolveCharsetSwaps(part?.charset) ?? config.swaps ?? resolveCharsetSwaps(config.charset) ?? strategy?.swaps;
    const overflow = part?.overflow ?? config.overflow ?? strategy?.overflow;
    const read = part?.read ?? elementRead(config, this.host?.initRead, strategy?.read);
    if (swaps) match.swaps = swaps;
    if (overflow) match.overflow = overflow;
    if (read) match.read = read;
    const ocrSource = partName
      ? (read === 'clipboard' ? 'changes' : part?.ocrSource ?? config.ocrSource)
      : config.parts?.length ? (config.parts.some(p =>
        (p.read ?? this.host?.initRead ?? config.read ?? strategy?.read) !== 'clipboard'
        && (p.ocrSource ?? config.ocrSource) === 'live') ? 'live' : 'changes')
      : read === 'clipboard' ? 'changes' : config.ocrSource;
    if (ocrSource) match.ocrSource = ocrSource;
    return match;
  }

  actionStrategies(): ActionStrategies | undefined { return this.host?.actions; }

  markDirty(): void {
    this.dirty = true;
    this.revision++;
  }

  async ensureFresh(): Promise<void> {
    if (!this.host || !this.page) return;
    if (!this.dirty && this.comparison.elements.length) return;
    do { await this.refresh(); } while (this.dirty);
  }

  /**
   * Wait until this screen is showing, then extract the matched readiness target for a screen with alternate captures. Legacy screens populate all fields.
   *
   * Behaviour is controlled by screen.ready:
   *   string        — one element must reach the visible threshold
   *   string[]      — all elements must reach the threshold (sequential)
   *   { any: [...] }— any one element must reach the threshold (single poll loop)
   */
  async waitFor(options: WaitForOptions = {}): Promise<void> {
    if (!this.host) {
      throw new Error('waitFor requires ScreenResult.bind(page, extractor, screen, shotDir)');
    }
    const ready = this.host.screen.ready ?? this.host.screen.elementConfigs[0]?.name;
    if (!ready) {
      throw new Error(`Screen "${this.host.screen.name}" has no elements to wait for`);
    }
    const visible = options.visible !== false;
    return ocrStep(`screen('${this.host.screen.name}').waitFor({ visible: ${visible} })`, async () => {
      let overlayName: string;
      if (typeof ready === 'string') {
        await this.waitForElement(ready, options);
        overlayName = ready;
      } else if (Array.isArray(ready)) {
        const deadline = Date.now() + (options.timeout ?? 15_000);
        for (const name of ready) {
          await this.waitForElement(name, { ...options, timeout: Math.max(0, deadline - Date.now()) });
        }
        overlayName = ready[0]!;
      } else {
        overlayName = await this.waitForAny(ready.any, options);
      }
      const result = this.elementResult(overlayName);
      if (!result) return;
      try {
        await this.paintOverlay(result, overlayName);
      } finally {
        await this.hideOverlay();
      }
    });
  }

  private async waitForAny(names: string[], options: WaitForOptions): Promise<string> {
    if (!this.host || !this.page) {
      throw new Error('waitForAny requires ScreenResult.bind(...)');
    }
    const visible = options.visible !== false;
    const timeout = options.timeout ?? 15_000;
    const generation = this[scaleRevision];
    const entries = names
      .map((name) => ({ name, config: this.host!.screen.elementConfigs.find((c) => c.name === name) }))
      .filter((e): e is { name: string; config: ElementConfig } => !!e.config);

    if (!entries.length) {
      throw new Error(
        `ready.any: none of [${names.join(', ')}] found in screen "${this.host.screen.name}"`,
      );
    }

    const deadline = Date.now() + timeout;
    let bestName = names[0];
    let bestConf = 0;
    let lastMiss: { config: ElementConfig; evidence: LookupMiss } | undefined;

    while (Date.now() < deadline) {
      try {
        const matched = await this.withLiveShot(async (shot, frame) => {
          this.requireScale(generation);
          lastMiss = undefined;
          for (const { name, config } of entries) {
            const located = await this.host!.extractor.locateOnScreenshot(shot, config);
            const conf = located.confidence ?? 0;
            if (conf > bestConf) { bestConf = conf; bestName = name; }
            if ((conf >= VISIBLE_CONFIDENCE) === visible) {
              if (visible) { await this.loadExtracted(shot, frame, name); }
              else this.cacheHidden(located, frame.sequence);
              return name;
            }
            if (!lastMiss || conf > (lastMiss.evidence.candidate?.confidence ?? 0)) {
              lastMiss = { config, evidence: { image: frame.image, candidate: located } };
            }
          }
          return undefined;
        });
        if (matched) return matched;
      } catch (error) {
        if (error instanceof ScreenHandlerError || error instanceof ValueReadConfigurationError) throw error;
        // navigation / partial screenshot / recoverable anchor misses
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    const feedback = lastMiss
      ? await lookupFeedback(this.page, this.host.screen.name, lastMiss.config, lastMiss.evidence, VISIBLE_CONFIDENCE, visible)
      : '';
    throw new Error(
      `None of [${names.join(', ')}] ${visible ? 'visible' : 'hidden'} within ${timeout}ms` +
      ` (best: "${bestName}" at ${bestConf.toFixed(3)})` + feedback,
    );
  }

  /** Observe only the requested control. Never dispatch input inside the retry loop. */
  async locateForAction(name: string, part: string | undefined, timeout = 15_000, readValue = false) {
    const host = this.host;
    if (!host) throw new Error('Live input requires a bound screen.');
    const generation = this[scaleRevision];
    const config = extractionConfigs(host).find(item => item.name === name);
    if (!config) throw new Error(`Unknown element "${name}" in screen "${host.screen.name}"`);
    const deadline = Date.now() + timeout;
    const templateBacked = !config.customMatcher;
    if (templateBacked && (!host.extractor.supportsStrictPlacement || !host.extractor.extractElements)) {
      throw new Error('Named actions require an extractor that checks for competing template placements.');
    }
    const locateOnly = !readValue && !config.customMatcher && config.type !== 'checkbox' && !config.isCheckbox;
    let confidence = 0;
    let lastError: unknown;
    let miss: LookupMiss | undefined;
    do {
      miss = undefined;
      try {
        const observation = await this.withLiveShot(async (shot, frame) => {
          this.requireScale(generation);
          const comparison = await withExtractorFrame(host.extractor, async () => {
            await host.extractor.loadForms(host.screen.blankScreenPath, shot, scaledAssets(host.screen));
            try {
              return await extractComparison(host, shot, [config], {
                locateOnly, strictSection: true, ...(templateBacked && { placement: { screen: host.screen.name } }),
              });
            } catch (error) {
              if (error instanceof AmbiguousPlacementError && host.placementCrops) await attachPlacements(error, frame.image);
              throw error;
            }
          });
          const root = comparison.elements.find(item => item.name === name);
          const result = part ? root?.parts?.find(item => item.name === part) : root;
          confidence = result?.confidence ?? 0;
          miss = { image: frame.image, candidate: root };
          if (!result || !Number.isFinite(confidence) || confidence < VISIBLE_CONFIDENCE || !result.location.width) return;
          if (frame.revision !== this.revision || frame.sequence < this.completedFrame) return;
          if (!part && config.ocrRect && !result.ocrLocation) {
            throw new ValueReadConfigurationError(`Element "${name}" has an invalid action region.`);
          }
          return { result, deviceScale: frame.deviceScale ?? 1, locateOnly };
        }, true);
        lastError = undefined;
        // The deadline gates new attempts. A completed match is still usable.
        if (observation) return observation;
      } catch (error) {
        if (error instanceof AmbiguousPlacementError) throw error;
        if (error instanceof ScreenHandlerError || error instanceof ValueReadConfigurationError || this.page?.isClosed()) throw error;
        lastError = error;
        // Navigation or a partial frame can interrupt an observation. Input runs outside this loop.
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise(resolve => setTimeout(resolve, Math.min(150, remaining)));
    } while (Date.now() < deadline);
    if (lastError) throw lastError;
    const feedback = await lookupFeedback(this.page!, host.screen.name, config, miss, VISIBLE_CONFIDENCE, true, part);
    throw new Error(`Element "${name}" not visible within ${timeout}ms (confidence: ${confidence.toFixed(3)})` + feedback);
  }

  /**
   * Poll the live screenshot until this element's template is visible (or hidden).
   * On success, extracts the requested target for a screen with alternate captures.
   */
  async waitForElement(name: string, options: WaitForOptions = {}): Promise<void> {
    if (!this.host || !this.page) {
      throw new Error('waitFor requires ScreenResult.bind(page, extractor, screen, shotDir)');
    }
    const visible = options.visible !== false;
    const timeout = options.timeout ?? 15_000;
    const generation = this[scaleRevision];
    const config = this.host.screen.elementConfigs.find(c => c.name === name);
    if (!config) {
      throw new Error(`Element "${name}" is not in screen "${this.host.screen.name}"`);
    }

    const deadline = Date.now() + timeout;
    let last = 0;
    let lastError: unknown;
    let miss: LookupMiss | undefined;

    do {
      miss = undefined;
      try {
        const matched = await this.withLiveShot(async (shot, frame) => {
          this.requireScale(generation);
          const located = await this.host!.extractor.locateOnScreenshot(shot, config);
          last = located.confidence ?? 0;
          if ((last >= VISIBLE_CONFIDENCE) !== visible) {
            miss = { image: frame.image, candidate: located };
            return false;
          }
          if (visible) { await this.loadExtracted(shot, frame, name); }
          else this.cacheHidden(located, frame.sequence);
          return true;
        });
        if (matched) return;
        lastError = undefined;
      } catch (error) {
        lastError = error;
        if (error instanceof ScreenHandlerError || error instanceof ValueReadConfigurationError) throw error;
        // Navigation, partial screenshots and recoverable anchor misses retry.
      }
      if (timeout <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, 150));
    } while (Date.now() < deadline);

    const feedback = await lookupFeedback(this.page, this.host.screen.name, config, miss, VISIBLE_CONFIDENCE, visible);
    throw new Error(
      `Element "${name}" not ${visible ? 'visible' : 'hidden'} within ${timeout}ms (confidence: ${last.toFixed(3)})` + feedback,
      { cause: lastError },
    );
  }

  /**
   * Screenshot the live page and OCR-extract every field on this screen.
   */
  async refresh(): Promise<void> {
    if (!this.host || !this.page) {
      throw new Error('refresh requires ScreenResult.bind(page, extractor, screen, shotDir)');
    }
    if (this.refreshing) return this.refreshing;
    const pending = ocrStep(`screen('${this.host.screen.name}').refresh()`, async () => {
      await this.withLiveShot(async (shot, frame) => { await this.loadExtracted(shot, frame); });
    });
    this.refreshing = pending;
    try { await pending; }
    finally { if (this.refreshing === pending) this.refreshing = undefined; }
  }

  private cacheHidden(located: ElementResult, frame: number): void {
    if (frame < this.completedFrame || frame < (this.locationOverrides.get(located.name)?.frame ?? 0)) return;
    const config = this.host?.screen.elementConfigs.find(c => c.name === located.name);
    const known = this.elementResult(located.name)?.parts || [];
    const names = new Set([...(config?.parts || []).map(p => p.name), ...known.map(p => p.name)]);
    const parts = [...names].map(name => ({ name, value: '', location: {x:0,y:0,width:0,height:0},
      confidence: 0, isEmpty: true, type: known.find(p => p.name === name)?.type ?? config?.type }));
    this.markDirty();
    this.locationOverrides.set(located.name, { result: { ...located, variant: undefined, parts }, frame });
  }

  private async withLiveShot<T>(read: (shot: string, frame: CapturedFrame) => Promise<T>, captureScale = false, kind?: 'text'): Promise<T> {
    const host = this.host!;
    fs.mkdirSync(host.shotDir, {recursive:true});
    const generation = this[scaleRevision];
    const frame = {sequence:++this.nextFrame, revision:this.revision};
    // Unique per capture: bindings cannot overwrite a queued frame or handler input.
    const shot = path.join(host.shotDir, `${host.screen.name}-${randomUUID()}-live.png`);
    let completed = false;
    try {
      const capture = await this.captureLive(shot, captureScale);
      this.requireScale(generation);
      const result = await read(shot, { ...frame, ...capture });
      this.requireScale(generation);
      completed = true;
      return result;
    } finally {
      // Always attempt removal. Neither diagnostic operation may replace a
      // refusal with a retryable filesystem error.
      try {
        try {
          if (fs.existsSync(shot)) fs.copyFileSync(shot, path.join(host.shotDir, `${host.screen.name}${kind ? '-text' : ''}-live.png`));
        } finally {
          fs.rmSync(shot, { force: true });
        }
      } catch (error) {
        if (completed) throw error;
      }
    }
  }

  private async captureLive(shot: string, captureScale: boolean) {
    const page = this.page!;
    const capture = async () => {
      await unhoverBeforeCapture(page, this.host?.unhover);
      if (captureScale) return captureScaledScreenshot(page, shot);
      return { image: await page.screenshot({ path: shot, timeout: 2_000 }) };
    };
    const captured = await capture();
    const handled = this.host && await runHandlers(shot, this.host, this.page!);
    // Handler actions and disappearance checks use their own screenshots.
    // Reacquire both the image and the on-disk frame after the obstruction clears.
    return handled ? capture() : captured;
  }

  /** All configured theme landmarks must match on one fresh screenshot. */
  async toHaveTheme(theme: string, options?: { timeout?: number }): Promise<void> {
    const host = this.host;
    if (!host || !this.page) throw new Error('toHaveTheme requires a live screen.');
    const generation = this[scaleRevision];
    const targets = themeTargets(host.screen, theme);
    await ocrStep(`screen('${host.screen.name}').toHaveTheme(${JSON.stringify(theme)})`, async () => {
      let failure: AppearanceCheck | undefined;
      let label = '';
      try {
        await retryAttempts(this, async () => {
          failure = undefined;
          return this.withLiveShot(async (shot, frame) => {
            this.requireScale(generation);
            const decoded = PNG.sync.read(frame.image);
            for (const { config, appearance } of targets) {
              const result = await withExtractorFrame(host.extractor, () =>
                host.extractor.locateOnScreenshot(shot, config, { strictAppearance: true }));
              const check = checkAppearance({ result, image: frame.image, references: scaledAssets(config) }, appearance, decoded);
              if (check.error) {
                failure = check;
                label = `${theme} / ${config.name}`;
                return `Theme "${theme}" failed. ${check.error}`;
              }
            }
            return undefined;
          });
        }, expectTimeout(options?.timeout), 'fresh');
      } catch (error) {
        if (failure?.expected) await attachOcrImage(label + ' expected', failure.expected);
        if (failure?.actual) await attachOcrImage(label + ' actual', failure.actual);
        throw error;
      }
    });
  }

  /** @internal Keep the pixels and match from exactly the same observation. */
  async [appearanceFrame](name: string): Promise<AppearanceFrame> {
    const host = this.host;
    const config = host?.screen.elementConfigs.find(item => item.name === name);
    if (!host || !config || config.customMatcher) throw new Error('Visual checks require a live template-backed element.');
    return this.withLiveShot(async (shot, frame) => {
      const result = await withExtractorFrame(host.extractor, () => host.extractor.locateOnScreenshot(shot, config, { strictAppearance: true }));
      return { result, image: frame.image, references: scaledAssets(config) };
    });
  }

  private async loadExtracted(shot: string, frame: CapturedFrame, visibleTarget?: string): Promise<void> {
    if (!this.host) {
      throw new Error('loadExtracted requires ScreenResult.bind(...)');
    }
    const host = this.host;
    const all = extractionConfigs(host);
    const configs = visibleTarget && all.some(config => config.alternateCapturePath)
      ? all.filter(config => config.name === visibleTarget)
      : all;
    const comparison = await withExtractorFrame(host.extractor, async () => {
      await host.extractor.loadForms(host.screen.blankScreenPath, shot, scaledAssets(host.screen));
      return extractComparison(host, shot, configs);
    });
    if (frame.sequence >= this.completedFrame) {
      this.comparison = comparison;
      this.completedFrame = frame.sequence;
      this.dirty = configs.length !== all.length || this.revision !== frame.revision;
      for (const [name, observed] of this.locationOverrides) {
        if (observed.frame <= frame.sequence) this.locationOverrides.delete(name);
      }
    }
  }

  async paintOverlay(result: ElementResult, label?: string): Promise<void> {
    if (!this.page || !this.host?.overlay) return;
    await showOcrOverlay(this.page, overlayBoxesFromResult(result, label));
  }

  async hideOverlay(): Promise<void> {
    if (!this.page || !this.host?.overlay) return;
    await hideOcrOverlay(this.page);
  }

  /** Read a visible canvas table using existing screen templates as landmarks. */
  table(definition: VisualTableDefinition): Table {
    const host = this.host;
    if (!host || !this.page) throw new Error('table() requires ScreenResult.bind(page, ...).');
    const columns = Object.entries(definition.columns).map(([name, anchor]) => ({ name, anchor }));
    if (!columns.length || columns.some(({ name }) => !name.trim())) {
      throw new Error('A visual table requires at least one named column.');
    }
    const { rightBoundary, bottomBoundary } = definition;
    const names = [...columns.map(column => column.anchor), rightBoundary, ...(bottomBoundary !== undefined ? [bottomBoundary] : [])];
    if (new Set(names).size !== names.length) throw new Error('Visual table landmarks must be distinct.');
    const templates = new Map<string, readonly string[]>();
    for (const name of names) {
      const matches = host.screen.elementConfigs.filter(config => config.name === name);
      if (matches.length !== 1 || !matches[0]?.templatePath) {
        throw new Error(`Table landmark "${name}" must identify one screen element with a base template.`);
      }
      templates.set(name, templateFiles(name, matches[0].templatePath));
    }
    const landmarks = { columns, rightBoundary, ...(bottomBoundary !== undefined && { bottomBoundary }) };
    return createTable({
      snapshot: () => ocrStep(`table().snapshot() on "${host.screen.name}"`, async () => {
        const { readVisualTable } = await import('./table/vision.js');
        return this.withLiveShot(async shot => readVisualTable(await fs.promises.readFile(shot), landmarks, templates, scaledAssets(host.screen)), true);
      }),
    });
  }

  // ---------------------------------------------------------------------------
  // Text locators
  // ---------------------------------------------------------------------------

  /** Search below the bottom edge of a named visual landmark on each capture. */
  below(name: string): LandmarkTextLookup {
    return this.scopeText([], 'below', name);
  }

  /** Search above the top edge of a named visual landmark on each capture. */
  above(name: string): LandmarkTextLookup {
    return this.scopeText([], 'above', name);
  }

  /** Search to the left of the left edge of a named visual landmark. */
  leftOf(name: string): LandmarkTextLookup {
    return this.scopeText([], 'leftOf', name);
  }

  /** Search to the right of the right edge of a named visual landmark. */
  rightOf(name: string): LandmarkTextLookup {
    return this.scopeText([], 'rightOf', name);
  }

  private scopeText(existing: TextScope, direction: TextBoundary['direction'], name: string): LandmarkTextLookup {
    if (!this.host || !this.page) throw new Error(`${direction} requires ScreenResult.bind(page, ...)`);
    const anchor = this.host.screen.elementConfigs.find(config => config.name === name);
    if (!anchor) throw new Error(`Unknown text scope anchor "${name}".`);
    if (!anchor.templatePath) throw new Error(`Text scope anchor "${name}" requires a base template.`);
    const scope = [...existing, { direction, anchor: name }];
    return {
      below: next => this.scopeText(scope, 'below', next),
      above: next => this.scopeText(scope, 'above', next),
      rightOf: next => this.scopeText(scope, 'rightOf', next),
      leftOf: next => this.scopeText(scope, 'leftOf', next),
      getByText: (query, options) => this.findText(query, options, scope),
      getAllByText: (query, options) => this.findAllText(query, options, scope),
      toContainText: (query, options) => this.assertContainsText(query, options, scope),
    };
  }

  /** @internal Keep panel detection and option OCR on the same post-open frame. */
  async openMenu(rect: Rect, value: string, open: () => Promise<void>): Promise<TextElement[]> {
    const generation = this[scaleRevision];
    const before = await this.withLiveShot(async (_, frame) => frame, true);
    this.requireScale(generation);
    await open();
    this.requireScale(generation);
    const locator = this.host?.locator;
    const options = { preservePunctuation: true, distinct: true, wholeLine: true };
    let original: Rect | undefined;
    const readMenu = (deadline?: number) => this.withLiveShot(async (_, { image, deviceScale }) => {
      this.requireScale(generation);
      if (deviceScale !== before.deviceScale) throw new Error('Device scale changed while opening the menu.');
      const panel = openedMenu(before.image, image, rect);
      if (!panel) return [];
      const { x, y, width, height } = panel.bounds;
      if (original && (original.x !== x || original.y !== y || original.width !== width || original.height !== height)) {
        return [];
      }
      original = panel.bounds;
      const rows = await matchPageText(image, value, options, panel.overlaps, undefined, locator, deadline);
      const matches = rows.filter(row => panel.contains(row.location));
      if (matches.length === 1 && matches[0]!.confidence < VISIBLE_CONFIDENCE) {
        throw new Error(`Menu option ${JSON.stringify(value)} has insufficient OCR confidence to click.`);
      }
      return matches.map(match => ({ ...match, deviceScale }));
    }, true);
    const matches = await readMenu();
    this.requireScale(generation);
    return matches.map(match => this.textElement(match, value, undefined, options, 0, locator ? readMenu : undefined));
  }

  private async captureMatches(
    query: TextQuery, scope?: TextScope, options?: CaptureOptions, deadline?: number, purpose?: 'absence',
  ): Promise<TextMatch[]> {
    const host = this.host;
    if (!host || !this.page) {
      throw new Error('getByText / toContainText requires ScreenResult.bind(page, ...)');
    }
    const label = textScopeLabel(scope);
    // A skipped OCR fallback is an incomplete observation. Returning an empty
    // result would let toBeHidden() certify that the text disappeared.
    const checkBudget = () => {
      if (deadline !== undefined && Date.now() >= deadline) {
        throw new Error(`Text lookup deadline reached while resolving ${label}.`);
      }
      return true;
    };
    const matching = options?.strict ? { ...options, distinct: true } : options;
    const validate = (matches: TextMatch[], locations?: Map<ElementConfig, Rect>) => {
      if (options?.strict && matches.length > 1) {
        const source = host.locator ? ` OCR locator: ${host.locator.provider.name}.` : '';
        const landmarks = locations && [...locations].map(([anchor, bounds]) => ({ name: anchor.name, bounds }));
        throw new AmbiguousTextError(
          `Ambiguous text ${String(query)} in ${textScopeLabel(scope)}: ${matches.length} matches. ` +
          `Candidate bounds (screenshot pixels): ${JSON.stringify(matches.map(m => m.location))}` +
          (landmarks ? `. Landmarks: ${JSON.stringify(landmarks)}` : '') + source,
        );
      }
      // Only a complete absence poll can count a weak hit as hidden.
      if (purpose !== 'absence' && options?.strict && !host.locator && typeof query === 'string' &&
          matches.length === 1 && matches[0]!.confidence < VISIBLE_CONFIDENCE) {
        throw new Error(`Weak OCR match for ${query} (${matches[0]!.confidence.toFixed(3)})`);
      }
      return matches;
    };
    if (!scope) {
      return this.withLiveShot(async (_shot, { image, deviceScale }) => {
        const matches = await matchPageText(image, query, matching, undefined,
          checkBudget, host.locator, deadline);
        return validate(matches.map(match => ({ ...match, deviceScale })));
      }, true, 'text');
    }
    return this.withLiveShot(async (shot, { image, deviceScale }) => {
      const locations = new Map<ElementConfig, Rect>();
      let top = 0;
      let bottom = Infinity;
      let left = 0;
      let right = Infinity;
      for (const { direction, anchor: name } of scope) {
        const anchor = host.screen.elementConfigs.find(config => config.name === name)!;
        let location = locations.get(anchor);
        if (!location) {
          checkBudget();
          const found = await host.extractor.locateOnScreenshot(shot, anchor, { strictAppearance: true, textScope: label });
          location = found.location;
          const { x, y, width, height } = location;
          if ((found.confidence ?? 0) < VISIBLE_CONFIDENCE ||
              ![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
            throw new Error(`Text scope anchor "${anchor.name}" is not visible for ${textScopeLabel(scope)}.`);
          }
          locations.set(anchor, location);
        }
        if (direction === 'below') top = Math.max(top, location.y + location.height);
        else if (direction === 'above') bottom = Math.min(bottom, location.y);
        else if (direction === 'rightOf') left = Math.max(left, location.x + location.width);
        else right = Math.min(right, location.x);
      }
      checkBudget();
      // PNG IHDR dimensions are in screenshot pixels, just like landmark and word boxes.
      const width = image.readUInt32BE(16);
      right = Math.min(right, width);
      const imageHeight = image.readUInt32BE(20);
      bottom = Math.min(bottom, imageHeight);
      if (left >= right || top >= bottom) {
        throw new Error(`Empty text scope ${textScopeLabel(scope)} (top ${top}, bottom ${bottom}, left ${left}, right ${right}).`);
      }
      checkBudget();
      const inside = (word: Rect) => word.y >= top && word.y + word.height <= bottom &&
        word.x >= left && word.x + word.width <= right;
      let matches = await matchPageText(image, query, matching, inside, checkBudget, host.locator, deadline);
      // Small glyphs can merge at native resolution. Retry only scoped string
      // misses or a single unreadable hit. Never collapse duplicate matches.
      const weak = matches.length === 1 && matches[0]!.confidence < VISIBLE_CONFIDENCE;
      if ((!matches.length || weak) && !options?.strict && !host.locator && typeof query === 'string') {
        // Preserve line context and never turn a clipped word into a match.
        // Cap the extra pass at four times the pixels of a 1080p screenshot.
        if (width * imageHeight <= 1920 * 1080) {
          checkBudget();
          const { scaledWords } = await import('./utils/scaled-ocr.js');
          const words = await scaledWords(image, { x: 0, y: 0, width, height: imageHeight }, await getOCRUtil(), checkBudget);
          const retry = findAllMatches(words.filter(inside), query, matching);
          if (!weak || retry.length > 1) matches = retry;
          else if (retry.length === 1 && retry[0]!.confidence > matches[0]!.confidence) {
            // A better read must corroborate the original position.
            const a = matches[0]!.location;
            const b = retry[0]!.location;
            const cx = a.x + a.width / 2;
            const cy = a.y + a.height / 2;
            if (cx >= b.x && cx < b.x + b.width && cy >= b.y && cy < b.y + b.height) matches = retry;
          }
        }
      }
      return validate(matches, locations).map(match => ({ ...match, deviceScale }));
    }, true);
  }

  private textElement(
    match: TextMatch, query: TextQuery, scope?: TextScope, options?: CaptureOptions, index = 0,
    refreshMenu?: (deadline?: number) => Promise<TextMatch[]>,
  ): TextElement {
    const generation = this[scaleRevision];
    return new TextElement(match, query, this.page, this.host?.shotDir, this.host?.screen.name,
      this.host?.unhover, this.host?.actions,
      scope || options?.strict || this.host?.locator
        ? async (deadline, purpose) => {
            const locator = this.host?.locator;
            const current = refreshMenu
              ? await refreshMenu(deadline)
              : await this.captureMatches(query, scope, options, deadline, purpose);
            if (refreshMenu && current.length > 1) {
              throw new AmbiguousTextError(`Ambiguous menu option ${String(query)}. Repeat the lookup.`);
            }
            if (!locator || options?.strict) return current.slice(index, index + 1);

            // Reordering can put an unrelated same-label control at the old index.
            // Use the original click center in CSS pixels, even after assertion refreshes.
            const original = cssInputRect(match.location, match.deviceScale ?? 1);
            const cx = original.x + original.width / 2;
            const cy = original.y + original.height / 2;
            const candidates = current.filter(candidate => {
              if (candidate.text !== match.text) return false;
              const box = cssInputRect(candidate.location, candidate.deviceScale ?? 1);
              return cx >= box.x && cx < box.x + box.width && cy >= box.y && cy < box.y + box.height;
            });
            if (candidates.length > 1) {
              throw new AmbiguousTextError(`Ambiguous text ${String(query)} at the original position. Repeat the lookup.`);
            }
            return candidates;
          }
        : undefined, () => {
          if (generation !== this[scaleRevision]) throw new Error('Screen scale changed. Repeat the text lookup.');
        }, () => this.captureMatches(query, scope, options));
  }

  /**
   * Find the first occurrence of text on screen via OCR.
   * Use strict: true to reject ambiguous results at lookup and before click.
   * Waits until the text is visible (by default).
   * Use for dynamic / ad-hoc content that is not registered in index.json —
   * dropdown options, toast messages, menu rows, table cells.
   *
   * @param query - Exact string (case-insensitive) or RegExp.
   * @param options.timeout - How long to wait for the text to appear (ms). Default 15 000.
   */
  async getByText(query: TextQuery, options?: TextLookupOptions): Promise<TextElement> {
    return this.findText(query, options);
  }

  private async findText(query: TextQuery, options?: TextLookupOptions, scope?: TextScope): Promise<TextElement> {
    return ocrStep(`${textScopeLabel(scope)}.getByText(${String(query)})`, async () => {
      if (!this.host || !this.page) {
        throw new Error('getByText requires ScreenResult.bind(page, ...)');
      }
      const timeout = options?.timeout ?? 15_000;
      const selection = options?.strict ? { strict: true } : undefined;
      const deadline = Date.now() + timeout;
      let lastError: unknown;
      do {
        try {
          const matches = await this.captureMatches(query, scope, selection, timeout > 0 ? deadline : undefined);
          lastError = undefined;
          if (matches[0]) {
            return this.textElement(matches[0], query, scope, selection);
          }
        } catch (error) {
          if (error instanceof ScreenHandlerError || error instanceof AmbiguousTextError || error instanceof LocatorError) throw error;
          lastError = error;
        }
        if (Date.now() >= deadline) break;
        await new Promise<void>((r) => setTimeout(r, Math.min(150, deadline - Date.now())));
      } while (Date.now() < deadline);
      throw new Error(`Text ${String(query)} not found within ${timeout}ms${scope && lastError instanceof Error ? `: ${lastError.message}` : ''}`, { cause: lastError });
    });
  }

  /**
   * Find all occurrences of text on screen via OCR.
   * Returns immediately with whatever matches are currently visible — no implicit wait.
   * Use for list rows, repeated badges, or any case where multiple matches are expected.
   */
  async getAllByText(query: TextQuery, options?: TextMatchOptions): Promise<TextElement[]> {
    return this.findAllText(query, options);
  }

  private async findAllText(query: TextQuery, options?: TextMatchOptions, scope?: TextScope): Promise<TextElement[]> {
    return ocrStep(`${textScopeLabel(scope)}.getAllByText(${String(query)})`, async () => {
      const matches = await this.captureMatches(query, scope, options);
      return matches.map((match, index) => this.textElement(match, query, scope, options, index));
    });
  }

  /**
   * Assert that the given text is visible anywhere on screen.
   * Useful for smoke-checking dynamic feedback without registering an element.
   *
   * @param query - Exact string (case-insensitive) or RegExp.
   * @param options.timeout - How long to poll (ms). Default: expectTimeout().
   */
  async toContainText(query: TextQuery, options?: TextElementOptions): Promise<void> {
    return this.assertContainsText(query, options);
  }

  private async assertContainsText(query: TextQuery, options?: TextElementOptions, scope?: TextScope): Promise<void> {
    return ocrStep(`${textScopeLabel(scope)}.toContainText(${String(query)})`, async () => {
      const timeout = options?.timeout ?? expectTimeout();
      const deadline = Date.now() + timeout;
      let lastError: unknown;
      do {
        try {
          const matches = await this.captureMatches(query, scope, undefined, timeout > 0 ? deadline : undefined);
          if (matches.some((m) => m.confidence >= VISIBLE_CONFIDENCE)) return;
          lastError = undefined;
        } catch (error) {
          if (error instanceof ScreenHandlerError || error instanceof AmbiguousTextError || error instanceof LocatorError) throw error;
          lastError = error;
        }
        if (Date.now() >= deadline) break;
        await new Promise<void>((r) => setTimeout(r, Math.min(150, deadline - Date.now())));
      } while (Date.now() < deadline);
      throw new Error(`Screen does not contain text ${String(query)} within ${timeout}ms${scope && lastError instanceof Error ? `: ${lastError.message}` : ''}`, { cause: lastError });
    });
  }

  /**
   * Get all elements
   */
  allElements(): ScreenElement[] {
    return this.comparison.elements.map(e => new ScreenElement(e, this.page, this.host ? this : undefined));
  }

  /**
   * Get all filled elements
   */
  filledElements(): ScreenElement[] {
    return this.comparison.elements
      .filter(e => e.valueState !== 'unavailable' && !e.isEmpty)
      .map(e => new ScreenElement(e, this.page, this.host ? this : undefined));
  }

  /**
   * Get all empty elements
   */
  emptyElements(): ScreenElement[] {
    return this.comparison.elements
      .filter(e => e.valueState !== 'unavailable' && e.isEmpty)
      .map(e => new ScreenElement(e, this.page, this.host ? this : undefined));
  }

  /**
   * Count total elements
   */
  count(): number {
    return this.comparison.totalElements;
  }

  /**
   * Count filled elements
   */
  filledCount(): number {
    return this.comparison.filledElements;
  }

  /**
   * Count empty elements
   */
  emptyCount(): number {
    return this.comparison.emptyElements;
  }

  /**
   * Check if element exists
   */
  hasElement(name: string): boolean {
    return this.comparison.elements.some(e => e.name === name)
      || Boolean(this.host?.screen.elementConfigs.some(c => c.name === name));
  }

  /**
   * Get raw comparison data
   */
  raw(): ScreenComparison {
    return { ...this.comparison };
  }
}
