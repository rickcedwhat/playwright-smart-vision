import { scaleScreen } from './screen-scale.js';
import { LocatorScope, type OcrLocator } from './ocr-locator.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test as base, type Page, type TestType, type PlaywrightTestArgs, type PlaywrightTestOptions, type PlaywrightWorkerArgs, type PlaywrightWorkerOptions } from '@playwright/test';
import type { ScreenConfig } from './screen-config.js';
import { loadScreen, clearConfigUnhoverPoint, configure, getGlobalConfig } from './configure.js';
import { clearScreenHandlers, withTestScreenHandlers } from './screen-handler.js';
import type { OcrReader } from './ocr-reader.js';
import { FieldExtractor } from './field-extractor.js';
import { ScreenResult } from './screen-result.js';
import { cleanupOCR, getOCRUtil, setOcrStrategy, getOcrStrategy, type Charset, type FieldRead } from './utils/ocr.js';
import { setUnhoverPoint } from './unhover.js';
import { ensureCvReady, resizeReference } from './utils/vision.js';
import {
  Strategies,
  mergeActionStrategies,
  setPageActionStrategies,
  clearPageActionStrategies,
  type ActionStrategies,
  setClickStrategy,
  setFillStrategy,
  setHoverStrategy,
  setDblClickStrategy,
  type ClickStrategy,
  type FillStrategy,
  type HoverStrategy,
  type DblClickStrategy,
  type CaptureStrategy,
  type OcrStrategy,
} from './strategies.js';

export interface BindOcrScreenOptions {
  /** Attach competing control crops and earlier live OCR inputs to Playwright reports. Defaults to true. */
  placementCrops?: boolean;
  /** Known ratio of live screenshot pixels to authored pixels. Does not change browser zoom. */
  scale?: number;
  shotDir?: string;
  /** Per-screen action overrides; unspecified actions inherit fixture/page defaults. */
  actions?: ActionStrategies;
  /**
   * Show live match outlines while waiting/asserting.
   * Default inherits `init({ overlay })`.
   */
  overlay?: boolean;
  /**
   * Override `init({ unhoverBeforeCapture })` for this screen.
   * Default inherits global config (true when unset).
   */
  unhover?: boolean;
  /**
   * Override `init({ read })` for this screen.
   * Default inherits the init-level read mode.
   */
  read?: FieldRead;
  /**
   * When false, returns the ScreenResult synchronously without waiting.
   * Default is to wait — `await screen(name)` resolves after `waitFor()`.
   */
  wait?: boolean;
}

/** Warm OCR + OpenCV (safe to call more than once). */
export async function ensureOcrRuntime(): Promise<void> {
  await Promise.all([getOCRUtil(), ensureCvReady()]);
}

/** New extractor for a Playwright fixture scope. */
export async function createOcrExtractor(reader?: OcrReader, language?: string): Promise<FieldExtractor> {
  await ensureOcrRuntime();
  return new FieldExtractor(await getOCRUtil(), !!process.env.OCR_DEBUG, reader, language);
}

export function bindOcrScreen(
  page: Page,
  config: ScreenConfig,
  extractor: FieldExtractor,
  shotDir: string,
  options: BindOcrScreenOptions = {},
  locator?: LocatorScope,
): ScreenResult {
  const atScale = (scale: number) => scaleScreen(config, resizeReference, scale);
  return ScreenResult.bind(page, extractor, atScale(options.scale === undefined ? 1 : options.scale), shotDir, {
    atScale,
    placementCrops: options.placementCrops ?? true,
    ...(locator && { locator }),
    ...(options.overlay !== undefined && { overlay: options.overlay }),
    ...(options.unhover !== undefined && { unhover: options.unhover }),
    ...(options.actions !== undefined && { actions: { ...options.actions } }),
    ...(options.read !== undefined && { initRead: options.read }),
  });
}

// ─── init() state ────────────────────────────────────────────────────────────

export interface InitStrategies {
  /** OCR configuration: charsets, inference map, global swaps, default charset, read mode. */
  ocr?: OcrStrategy;
  /** Interaction strategies for click, fill, hover, and double-click. */
  actions?: ActionStrategies;
  capture?: CaptureStrategy;
}

export { Strategies, type ActionStrategies, type OcrStrategy, type ClickStrategy, type FillStrategy, type HoverStrategy, type DblClickStrategy, type CaptureStrategy };

interface InitOptions {
  page: Page;
  storage?: { root: string };
  devtools?: boolean;
  unhoverBeforeCapture?: boolean;
  /** Global overlay default. Per-screen `{ overlay }` still wins. */
  overlay?: boolean;
  /** Environment-level read override. Wins over index.json; call site wins over this. */
  read?: FieldRead;
  /**
   * Override the default unhover destination (top-left corner).
   * Useful when the top-left corner overlaps interactive content.
   */
  unhoverPoint?: { x: number; y: number };
  strategies?: InitStrategies;
}

interface InitState {
  config: InitOptions;
  extractor: FieldExtractor;
  locator: LocatorScope | undefined;
  locators: LocatorScope[];
  extractors: Array<{ reader: OcrReader | undefined; language: string; extractor: FieldExtractor }>;
  shotDir: string;
}

let initState: InitState | null = null;
let exitHandlerRegistered = false;

function defaultShotDir(): string {
  const dir = path.join(os.tmpdir(), 'smart-vision-shots');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Warm OCR/CV, configure the page and storage root, and make `screen()` sync.
 * Idempotent — calling again with a new page updates the active page.
 *
 *   await init({ page, storage: { root: process.env.SCREENS_DIR } });
 *   const customerInfo = screen('customer-info');
 */
export async function init(options: InitOptions): Promise<void> {
  let existing = getOcrStrategy();
  // A full-screen provider must be selected explicitly on a different page.
  const resetLocator = existing?.locator && initState && initState.config.page !== options.page;
  if (resetLocator) {
    existing = { ...existing };
    delete existing.locator;
  }
  const next = options.strategies?.ocr;
  const merged = existing && next
    ? {
        ...existing,
        ...next,
        ...(next.charsets && existing.charsets
          ? { charsets: { ...existing.charsets, ...next.charsets } }
          : {}),
      }
    : next ?? existing;
  // A screen bound before a later init() still owns its original reader.
  const reader = merged?.reader;
  const language = merged?.language ?? 'eng';
  const locators = initState?.locators ?? [];
  const provider = merged?.locator;
  let locator = locators.find(entry => entry.provider === provider && entry.language === language);
  if (provider && !locator) {
    locator = new LocatorScope(provider, language);
    locators.push(locator);
  }
  const extractors = initState?.extractors ?? [];
  const previous = extractors.find(entry => entry.reader === reader && entry.language === language);
  const extractor = previous?.extractor ?? await createOcrExtractor(reader, language);
  if (!previous) extractors.push({ reader, language, extractor });
  initState = {
    config: { ...initState?.config, ...options },
    locator, locators, extractor, extractors, shotDir: initState?.shotDir ?? defaultShotDir(),
  };

  if (options.unhoverPoint !== undefined) {
    setUnhoverPoint(options.unhoverPoint);
  }
  if (options.strategies?.capture !== undefined) {
    const cap = options.strategies.capture;
    initState.config.unhoverBeforeCapture = cap.unhover;
    if (cap.unhoverPoint !== undefined) setUnhoverPoint(cap.unhoverPoint);
  }
  if (options.strategies?.actions) {
    setPageActionStrategies(options.page, options.strategies.actions);
  }
  if (next !== undefined || resetLocator) {
    setOcrStrategy(merged);
    await getOCRUtil();
  }

  try {
    await options.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  } catch {
    // clipboard is optional until a field sets read: 'clipboard'
  }

  if (options.storage) {
    await configure({ storage: options.storage });
  }

  if (options.devtools) {
    const { injectDevtools } = await import('./devtools.js');
    await injectDevtools(options.page);
  }

  if (!exitHandlerRegistered) {
    exitHandlerRegistered = true;
    process.on('beforeExit', () => {
      void release();
    });
  }
}

/**
 * Bind a screen to the page set by `init()` and wait for it to appear.
 * Pass `{ wait: false }` to skip waiting and get the result synchronously.
 *
 *   const customerInfo = await screen('customer-info');
 *   const s = screen('service', { wait: false }); // already visible
 */
export function screen(nameOrConfig: string | ScreenConfig, options: BindOcrScreenOptions & { wait: false }): ScreenResult;
export function screen(nameOrConfig: string | ScreenConfig, options?: BindOcrScreenOptions): Promise<ScreenResult>;
export function screen(
  nameOrConfig: string | ScreenConfig,
  options: BindOcrScreenOptions = {},
): ScreenResult | Promise<ScreenResult> {
  if (!initState) {
    const name = typeof nameOrConfig === 'string' ? nameOrConfig : nameOrConfig.name;
    throw new Error(`screen('${name}'): call await init({ page, storage: { root } }) first`);
  }
  const config = typeof nameOrConfig === 'string' ? loadScreen(nameOrConfig) : nameOrConfig;
  const mergedOptions: BindOcrScreenOptions = { ...options };
  if (mergedOptions.unhover === undefined && initState.config.unhoverBeforeCapture !== undefined) {
    mergedOptions.unhover = initState.config.unhoverBeforeCapture;
  }
  if (mergedOptions.overlay === undefined && initState.config.overlay !== undefined) {
    mergedOptions.overlay = initState.config.overlay;
  }
  if (mergedOptions.read === undefined && initState.config.read !== undefined) {
    mergedOptions.read = initState.config.read;
  }
  const result = bindOcrScreen(
    initState.config.page,
    config,
    initState.extractor,
    options.shotDir ?? initState.shotDir,
    mergedOptions,
    initState.locator,
  );
  if (options.wait === false) {
    return result;
  }
  return result.waitFor().then(() => result);
}

/** Release shared OCR/CV resources. Optional — registered automatically by init(). */
export async function release(): Promise<void> {
  const extractors = initState?.extractors ?? [];
  const locators = initState?.locators ?? [];
  initState = null;
  setUnhoverPoint(undefined);
  clearConfigUnhoverPoint();
  clearScreenHandlers();
  clearPageActionStrategies();
  setClickStrategy(undefined);
  setFillStrategy(undefined);
  setHoverStrategy(undefined);
  setDblClickStrategy(undefined);
  const results = await Promise.allSettled([
    // Detach the previous page's strategy before awaiting provider cleanup.
    cleanupOCR({ resetStrategy: true }),
    ...extractors.map(({ extractor }) => extractor.dispose()),
    ...locators.map(locator => locator.dispose()),
  ]);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}

/** @deprecated Use release() */
export const releaseOcrScreen = release;

// ─── createFixture() ─────────────────────────────────────────────────────────

export type ScreenFixture = (config: ScreenConfig | string, options?: Omit<BindOcrScreenOptions, 'wait'>) => ScreenResult;

export interface VisionFixture {
  screen: ScreenFixture;
}

export interface ScreenFixtures {
  vision: VisionFixture;
  /** Per-test action recipes, applied without changing process-global strategies. */
  actionStrategies: ActionStrategies;
  ocrOverlay: boolean;
  ocrReader?: OcrReader;
  ocrLocator?: OcrLocator;
  /** Directory containing `{name}/index.json` + templates. Required for `vision.screen('name')`. */
  storageRoot?: string;
}

interface ScreenWorkerFixtures {
  _ocrReady: void;
}

/**
 * Create a Playwright test object with a `vision` fixture and an `ocrOverlay` option.
 *
 *   const test = createFixture();
 *   export { test };
 *
 *   test('my test', async ({ vision }) => {
 *     const login = vision.screen(htmlLoginScreen);
 *     await login.element('username').fill('admin');
 *   });
 *
 *   // Enable overlay rendering and load TM screens by name:
 *   test.use({ ocrOverlay: true, storageRoot: './screens',
 *     actionStrategies: { fill: Strategies.Fill.clearAndType() } });
 */
export function createFixture(): TestType<ScreenFixtures & PlaywrightTestArgs & PlaywrightTestOptions, ScreenWorkerFixtures & PlaywrightWorkerArgs & PlaywrightWorkerOptions> {
  return base.extend<ScreenFixtures & { _screenHandlerScope: void }, ScreenWorkerFixtures>({
    // Start before beforeEach, even when the test never requests vision.
    _screenHandlerScope: [
      async ({ storageRoot }, use) => {
        const previous = getGlobalConfig().storage;
        if (storageRoot) await configure({ storage: { root: storageRoot } });
        try {
          await withTestScreenHandlers(use);
        } finally {
          if (previous) getGlobalConfig().storage = previous;
          else delete getGlobalConfig().storage;
        }
      },
      { auto: true },
    ],

    _ocrReady: [
      async ({}, use) => {
        await ensureOcrRuntime();
        await use();
        await cleanupOCR();
      },
      { scope: 'worker' },
    ],

    ocrLocator: [undefined, { option: true }],
    ocrReader: [undefined, { option: true }],
    ocrOverlay: [false, { option: true }],
    storageRoot: [undefined, { option: true }],
    actionStrategies: [{}, { option: true }],

    vision: async (
      { page, _ocrReady, ocrOverlay, ocrReader, ocrLocator, actionStrategies }: {
        page: Page;
        _ocrReady: void;
        ocrReader?: OcrReader;
        ocrLocator?: OcrLocator;
        ocrOverlay: boolean;
        actionStrategies: ActionStrategies;
      },
      use: (vision: VisionFixture) => Promise<void>,
      testInfo: { outputPath: (...pathSegments: string[]) => string },
    ) => {
      void _ocrReady;
      try {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      } catch {
        // optional
      }
      const locator = ocrLocator && new LocatorScope(ocrLocator, getOcrStrategy()?.language ?? 'eng');
      const extractor = await createOcrExtractor(ocrReader);
      const shotDir = testInfo.outputPath('ocr-shots');
      fs.mkdirSync(shotDir, { recursive: true });
      const fixtureActions = { ...actionStrategies };
      try {
        await use({
          screen: (screenArg, options = {}) => {
            const config = typeof screenArg === 'string' ? loadScreen(screenArg) : screenArg;
            return bindOcrScreen(page, config, extractor, options.shotDir ?? shotDir, {
              overlay: ocrOverlay, ...options,
              actions: mergeActionStrategies(fixtureActions, options.actions),
            }, locator);
          },
        });
      } finally {
        try { await locator?.dispose(); } finally { await extractor.dispose(); }
      }
    },
  }) as unknown as TestType<ScreenFixtures & PlaywrightTestArgs & PlaywrightTestOptions, ScreenWorkerFixtures & PlaywrightWorkerArgs & PlaywrightWorkerOptions>;
}
