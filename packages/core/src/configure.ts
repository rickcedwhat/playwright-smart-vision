import { resolveCheckboxStates } from './checkbox-states.js';
import { enabledFlag } from './template-files.js';
import { safeTemplatePath } from './template-path.js';
import { captureDirectory } from './author/captures.js';
import * as fs from 'fs';
import * as path from 'path';
import type { Page } from '@playwright/test';
import type { ScreenConfig } from './screen-config.js';
import type { ElementConfig, FieldPart } from './types.js';

interface StorageConfig {
  root: string;
  /** Charset presets for generated catalogs. Defaults to charsets.json beside the storage root. */
  catalogCharsetsFile?: string;
}

interface GlobalConfig {
  storage?: StorageConfig;
  devtools?: boolean;
  /** Pause for interactive inspection of lookup feedback in headed Playwright. */
  keepFeedbackOpen?: boolean;
  /** HTTP(S) address of the Template Manager server or workspace. */
  templateManager?: string;
  page?: Page;
  /**
   * Move the mouse to a neutral corner before live OCR screenshots
   * (`waitFor`, `refresh`, locate). Clears hover highlights that break
   * template matching. Default: true.
   */
  unhoverBeforeCapture?: boolean;
  /**
   * Override the default unhover destination (top-left corner).
   * Useful when the top-left corner overlaps interactive content.
   */
  unhoverPoint?: { x: number; y: number };
}

let globalConfig: GlobalConfig = {};

export function getGlobalConfig(): GlobalConfig {
  return globalConfig;
}

/** Reset merged config (unit tests). */
export function resetGlobalConfig(): void {
  globalConfig = {};
}

/** Clear only the unhoverPoint from the global config (called by release()). */
export function clearConfigUnhoverPoint(): void {
  delete (globalConfig as { unhoverPoint?: unknown }).unhoverPoint;
}

/**
 * Configure storage root and optional devtools FAB.
 * Pass `page` to inject the FAB immediately (non-fixture usage).
 * In fixture-based Playwright tests the FAB is injected automatically by the vision fixture.
 *
 * await configure({
 *   storage: { root: './screens' },
 *   devtools: true,
 *   page,
 *   // unhoverBeforeCapture: false, // keep hover for a rare case
 * });
 */
export async function configure(config: GlobalConfig): Promise<void> {
  const { page, ...rest } = config;
  globalConfig = { ...globalConfig, ...rest };
  if (page) globalConfig.page = page;
  if (rest.devtools && page) {
    const { injectDevtools } = await import('./devtools.js');
    await injectDevtools(page);
  }
}

/**
 * Take a screenshot of the current page and save it as blank.png
 * under {storage.root}/{name}/. Creates the directory if needed.
 */
export async function saveScreen(page: Page, name: string): Promise<string> {
  if (!globalConfig.storage) {
    throw new Error(`saveScreen('${name}'): call configure({ storage: { root } }) first`);
  }
  const buffer = await page.screenshot({ timeout: 5_000 });
  return writeScreenBuffer(name, buffer);
}

export function writeScreenBuffer(name: string, buffer: Buffer): string {
  if (!globalConfig.storage) {
    throw new Error(`saveScreen('${name}'): call configure({ storage: { root } }) first`);
  }
  const dir = path.join(globalConfig.storage.root, name);
  fs.mkdirSync(dir, { recursive: true });
  const blankPath = path.join(dir, 'blank.png');
  fs.writeFileSync(blankPath, buffer);
  return blankPath;
}

export interface StorageElement {
  name: string;
  capture?: string;
  filename?: string;
  checkboxStates?: ElementConfig['checkboxStates'];
  section?: string;
  type?: string;
  ocrRect?: { x: number; y: number; width: number; height: number };
  parts?: Array<{
    name?: string;
    x: number;
    y: number;
    width: number;
    height: number;
    charset?: ElementConfig['charset'];
    swaps?: Record<string, string[]>;
    overflow?: string;
    read?: string;
    ocrSource?: ElementConfig['ocrSource'];
  }>;
  charset?: ElementConfig['charset'];
  options?: string[];
  overflow?: string;
  swaps?: Record<string, string[]>;
  read?: string;
  ocrSource?: ElementConfig['ocrSource'];
  variants?: Record<string, { filename: string; enabled?: boolean }>;
  animated?: boolean;
}

interface StorageIndex {
  name?: string;
  ready?: string | string[] | { any: string[] };
  elements: StorageElement[];
}

/**
 * Load a ScreenConfig by name from the configured storage root.
 * Reads {root}/{name}/index.json, blank.png, and templates/.
 */
export function loadScreen(name: string): ScreenConfig {
  if (!globalConfig.storage) {
    throw new Error(
      `Screen '${name}' needs a storage root. Set storageRoot on the Playwright fixture or call configure({ storage: { root } }).`,
    );
  }
  const dir = path.join(globalConfig.storage.root, name);
  const indexPath = path.join(dir, 'index.json');

  let raw: StorageIndex;
  try {
    raw = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as StorageIndex;
  } catch {
    throw new Error(`Screen '${name}': could not read ${indexPath}`);
  }

  return {
    name,
    blankScreenPath: path.join(dir, 'blank.png'),
    ready: raw.ready,
    elementConfigs: raw.elements.map(el => storageElementConfig(dir, el)),
  };
}

export function storageElementConfig(dir: string, el: StorageElement): ElementConfig {
  const cfg: ElementConfig = { name: el.name };

  if (el.capture !== undefined) cfg.alternateCapturePath = path.join(captureDirectory(dir, el.capture), 'blank.png');
  if (el.type) cfg.type = el.type as ElementConfig['type'];
  if (el.filename) cfg.templatePath = path.join(dir, 'templates', el.filename);
  if (el.section) cfg.sectionTemplatePath = path.join(dir, 'templates', el.section);
  if (el.animated) cfg.animated = el.animated;
  if (el.checkboxStates !== undefined) cfg.checkboxStates = resolveCheckboxStates(path.join(dir, 'templates'), el.checkboxStates);
  if (el.ocrRect) cfg.ocrRect = el.ocrRect;
  if (el.charset) cfg.charset = el.charset;
  if (el.options?.length) cfg.options = el.options;
  if (el.overflow) cfg.overflow = el.overflow as ElementConfig['overflow'];
  if (el.swaps) cfg.swaps = el.swaps;
  if (el.read) cfg.read = el.read as ElementConfig['read'];
  if (el.ocrSource) cfg.ocrSource = el.ocrSource;
  if (el.parts?.length) {
    cfg.parts = el.parts.map((p): FieldPart => {
      const part: FieldPart = {
        name: p.name ?? '',
        x: p.x,
        y: p.y,
        width: p.width,
        height: p.height,
      };
      if (p.charset) part.charset = p.charset;
      if (p.swaps) part.swaps = p.swaps;
      if (p.overflow) part.overflow = p.overflow as FieldPart['overflow'];
      if (p.read) part.read = p.read as FieldPart['read'];
      if (p.ocrSource) part.ocrSource = p.ocrSource;
      return part;
    });
  }
  if (el.variants) {
    cfg.variants = Object.fromEntries(
      Object.entries(el.variants).map(([variant, entry]) => {
        if (!variant.trim()) throw new Error(`Element "${el.name}" has an empty variant name.`);
        try {
          return [variant, {
            template: safeTemplatePath(path.join(dir, 'templates'), entry?.filename),
            ...enabledFlag(`${el.name}.${variant}`, entry.enabled),
          }];
        } catch (error) {
          throw new Error(`Element "${el.name}" variant "${variant}": ${String(error)}`, { cause: error });
        }
      }),
    );
  }

  return cfg;
}
