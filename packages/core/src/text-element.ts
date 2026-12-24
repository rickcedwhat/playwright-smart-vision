import { LocatorError, type LocatorScope } from './ocr-locator.js';
import type { Page } from '@playwright/test';
import { AmbiguousTextError, ScreenHandlerError, type Rect } from './types.js';
import { ocrStep, expectTimeout } from './ocr-step.js';
import { getOCRUtil } from './utils/ocr.js';
import { unhoverBeforeCapture } from './unhover.js';
import { VISIBLE_CONFIDENCE } from './element.js';
import { cssInputRect, getClickStrategy, type ActionStrategies, type ClickStrategy } from './strategies.js';
import * as fs from 'node:fs';
import * as path from 'node:path';

// ---------------------------------------------------------------------------
// Text matching
// ---------------------------------------------------------------------------

export type TextQuery = string | RegExp;

/** Normalise a word for matching: lowercase, strip non-alphanumeric. */
function normalise(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

export interface WordBox {
  text: string;
  /** Word recognition confidence from the selected engine, 0–100. */
  confidence: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Group a flat list of word boxes into lines by y-center proximity (within 6px),
 * then sort each line left-to-right.
 */
function groupIntoLines(words: WordBox[]): WordBox[][] {
  const lines: WordBox[][] = [];
  for (const word of words) {
    const cy = word.y + word.height / 2;
    const line = lines.find((l) => l.some((w) => Math.abs(w.y + w.height / 2 - cy) <= 6));
    if (line) {
      line.push(word);
    } else {
      lines.push([word]);
    }
  }
  for (const line of lines) line.sort((a, b) => a.x - b.x);
  return lines;
}

function testRegex(query: RegExp, text: string): boolean {
  return query.global || query.sticky ? new RegExp(query.source, query.flags).test(text) : query.test(text);
}

/**
 * Test a phrase (joined from a word window) against a query.
 * String query: normalised case-insensitive equality.
 * RegExp query: tested against the raw joined phrase.
 */
function phraseMatches(rawPhrase: string, query: TextQuery): boolean {
  if (query instanceof RegExp) return testRegex(query, rawPhrase);
  return normalise(rawPhrase) === normalise(query);
}

/**
 * Union rect of a window of word boxes.
 */
function unionRect(window: WordBox[]): Rect {
  const x = window[0]!.x;
  const y = Math.min(...window.map((w) => w.y));
  const x2 = Math.max(...window.map((w) => w.x + w.width));
  const y2 = Math.max(...window.map((w) => w.y + w.height));
  return { x, y, width: x2 - x, height: y2 - y };
}

/** Average word recognition confidence (0–100) → 0–1. */
function avgConfidence(window: WordBox[]): number {
  return window.reduce((s, w) => s + w.confidence, 0) / window.length / 100;
}

export interface TextMatch {
  location: Rect;
  deviceScale?: number | undefined;
  confidence: number;
  text: string;
}

/**
 * Find all matches for a query in a flat list of word boxes.
 * For string queries, tries every consecutive window of N words (N = word count of query).
 * For regex queries, tries every window of 1–4 words.
 */
export function findAllMatches(words: WordBox[], query: TextQuery, options?: MatchOptions): TextMatch[] {
  const lines = groupIntoLines(words);
  const matches: TextMatch[] = [];

  const maxWindow = query instanceof RegExp
    ? 4
    : (typeof query === 'string' ? query.trim().split(/\s+/).length : 4);

  for (const line of lines) {
    const limit = options?.wholeLine ? line.length : Math.min(maxWindow, line.length);
    // Windows grow from shortest to longest. A regex such as /Edit/ can
    // match "Edit", "Jane Edit" and "Edit John" for the same word.
    const accepted = options?.distinct ? new Map<number, number>() : undefined;
    for (let n = options?.wholeLine ? limit : 1; n <= limit; n++) {
      for (let i = 0; i <= line.length - n; i++) {
        const window = line.slice(i, i + n);
        const rawPhrase = window.map((w) => w.text).join(' ');
        const matchesQuery = options?.preservePunctuation && typeof query === 'string'
          ? rawPhrase.toLowerCase() === query.trim().replace(/\s+/g, ' ').toLowerCase()
          : phraseMatches(rawPhrase, query);
        if (matchesQuery) {
          if (accepted) {
            if (window.some((_, offset) => (accepted.get(i + offset) ?? Infinity) <= i + n)) continue;
            accepted.set(i, i + n);
          }
          matches.push({
            location: unionRect(window),
            confidence: avgConfidence(window),
            text: rawPhrase,
          });
        }
      }
    }
  }

  if (!options?.distinct) return matches;
  const seen = new Set<string>();
  return matches.filter(({ location: { x, y, width, height } }) => {
    const key = [x, y, width, height].join(',');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------------------------------------------------------------------------
// TextElement
// ---------------------------------------------------------------------------

const TEXT_VISIBLE_CONFIDENCE = VISIBLE_CONFIDENCE;

function overlapsOccurrence(a: Rect, b: Rect): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  const overlap = Math.max(width, 0) * Math.max(height, 0);
  const union = a.width * a.height + b.width * b.height - overlap;
  return overlap >= union / 2;
}

// A stronger read can change the returned box without changing which boxes
// corroborate the occurrence. Merge at most one hit from each independent pass.
export function combineTextReads(first: TextMatch[], next: TextMatch[], evidence = first): TextMatch[] {
  if (!first.length) return next;
  if (first.length > 1 || !next.length) return first;
  const prior = first[0]!;
  const index = next.findIndex(hit => evidence.some(read => overlapsOccurrence(read.location, hit.location)));
  if (index < 0) return [prior, ...next];
  if (next[index]!.confidence > prior.confidence) return next;
  return next.map((hit, i) => i === index ? prior : hit);
}

type MatchOptions = { strict?: boolean; wholeLine?: boolean; preservePunctuation?: boolean; distinct?: boolean };

export async function matchPageText(
  image: Buffer,
  query: TextQuery,
  options?: MatchOptions,
  include: (word: WordBox) => boolean = () => true,
  canReadAgain: () => boolean = () => true,
  locator?: LocatorScope,
  deadline?: number,
): Promise<TextMatch[]> {
  if (locator) {
    const words = await locator.words(image, deadline);
    return findAllMatches(words.filter(include), query, options);
  }
  const ocr = await getOCRUtil();
  const sparse = findAllMatches((await ocr.extractPageWords(image)).filter(include), query, options);
  if (options?.strict && typeof query === 'string') {
    if (sparse.length > 1) return sparse;
    // Even a good single hit can hide a second label. Share the original
    // deadline and refuse an incomplete read rather than certify uniqueness.
    const checkBudget = () => {
      if (!canReadAgain()) throw new Error('Incomplete strict OCR lookup');
      return true;
    };
    checkBudget();
    const auto = findAllMatches((await ocr.extractPageWords(image, 'auto')).filter(include), query, options);
    const native = combineTextReads(sparse, auto);
    const width = image.readUInt32BE(16);
    const height = image.readUInt32BE(20);
    if (native.length > 1 || width * height > 1920 * 1080) return native;
    checkBudget();
    const { scaledWords } = await import('./utils/scaled-ocr.js');
    const words = await scaledWords(image, { x: 0, y: 0, width, height }, ocr, checkBudget, 'mixed');
    return combineTextReads(native, findAllMatches(words.filter(include), query, options), [...sparse, ...auto]);
  }
  if (sparse.length || !canReadAgain()) return sparse;
  // Sparse segmentation can omit entire blocks of light text on dark controls.
  const automatic = await ocr.extractPageWords(image, 'auto');
  return findAllMatches(automatic.filter(include), query, options);
}

/** Capture screenshot pixels and their scale as one observation. */
export async function captureScaledScreenshot(page: Page, shotPath: string) {
  const getScale = () => page.evaluate(() => window.devicePixelRatio);
  const deviceScale = await getScale();
  const image = await page.screenshot({ path: shotPath, timeout: 2_000 });
  if (deviceScale !== await getScale()) {
    throw new Error('Device scale changed while capturing the screen.');
  }
  return { image, deviceScale };
}

/** Match visible text in a single live screenshot. */
export async function captureTextMatches(
  page: Page, shotDir: string, screenName: string, query: TextQuery, unhover?: boolean, options?: MatchOptions,
  canReadAgain?: () => boolean, locator?: LocatorScope, deadline?: number,
): Promise<TextMatch[]> {
  fs.mkdirSync(shotDir, { recursive: true });
  const shotPath = path.join(shotDir, `${screenName}-text-live.png`);
  await unhoverBeforeCapture(page, unhover);
  const { image, deviceScale } = await captureScaledScreenshot(page, shotPath);
  const matches = await matchPageText(image, query, options, undefined, canReadAgain, locator, deadline);
  return matches.map(match => ({ ...match, deviceScale }));
}

export { AmbiguousTextError };

export type TextLookupOptions = TextElementOptions & {
  /** Require one distinct OCR occurrence at lookup and again before clicking. */
  strict?: boolean;
};

export type TextElementOptions = {
  timeout?: number;
};

/**
 * A lightweight element located by visible text via OCR.
 * Returned by `ScreenResult.getByText()` and `ScreenResult.getAllByText()`.
 * Supports click, visibility assertions, and text assertions.
 * Does not support fill/toHaveValue — use a registered element for inputs.
 */
export class TextElement {
  private readonly originalText: string;
  constructor(
    private match: TextMatch,
    private query: TextQuery,
    private page?: Page,
    private shotDir?: string,
    private screenName?: string,
    private unhover?: boolean,
    private actions?: ActionStrategies,
    private refreshMatches?: (deadline?: number, purpose?: 'absence') => Promise<TextMatch[]>,
    private assertCurrentScale?: () => void,
    // Preserve ordinary text handles' cached click behavior. Only route
    // actual polling captures through the owning screen and its handlers.
    private pollMatches?: () => Promise<TextMatch[]>,
  ) {
    this.originalText = match.text;
  }

  /** The bounding rect of the matched text in screenshot pixels. */
  bounds(): Rect {
    this.assertCurrentScale?.();
    return this.match.location;
  }

  /** The raw OCR text that was matched. */
  text(): string {
    this.assertCurrentScale?.();
    return this.match.text;
  }

  /** Click the matched text region using the configured ClickStrategy. */
  async click(options?: { strategy?: ClickStrategy }): Promise<void> {
    return ocrStep(`getByText(${formatQuery(this.query)}).click()`, async () => {
      this.assertCurrentScale?.();
      if (!this.page) throw new Error('click() requires a live page');
      if (this.refreshMatches) {
        const current = (await this.refreshMatches()).find(match => match.confidence >= TEXT_VISIBLE_CONFIDENCE);
        if (!current || current.text !== this.originalText) {
          throw new Error(`Text ${formatQuery(this.query)} is no longer visible at its matched position.`);
        }
        this.match = current;
      }
      const deviceScale = this.match.deviceScale ?? await this.page.evaluate(() => window.devicePixelRatio);
      this.assertCurrentScale?.();
      const rect = cssInputRect(this.match.location, deviceScale);
      const point = (options?.strategy ?? getClickStrategy(this.page, this.actions)).getPoint(rect);
      await this.page.mouse.click(point.x, point.y);
    });
  }

  /**
   * Assert the text is visible on screen.
   * When bound to a live page, polls until the text appears or timeout expires.
   */
  async toBeVisible(options?: TextElementOptions): Promise<void> {
    return ocrStep(`getByText(${formatQuery(this.query)}).toBeVisible()`, async () => {
      if (this.page) {
        await this.pollUntil(true, options?.timeout ?? expectTimeout());
      } else {
        if (this.match.confidence < TEXT_VISIBLE_CONFIDENCE) {
          throw new Error(
            `Text ${formatQuery(this.query)} not visible (confidence: ${this.match.confidence.toFixed(3)})`,
          );
        }
      }
    });
  }

  /**
   * Assert the text is not visible on screen.
   */
  async toBeHidden(options?: TextElementOptions): Promise<void> {
    return ocrStep(`getByText(${formatQuery(this.query)}).toBeHidden()`, async () => {
      if (this.page) {
        await this.pollUntil(false, options?.timeout ?? expectTimeout());
      } else {
        if (this.match.confidence >= TEXT_VISIBLE_CONFIDENCE) {
          throw new Error(`Text ${formatQuery(this.query)} is still visible`);
        }
      }
    });
  }

  /**
   * Assert the matched OCR text equals or matches expected.
   */
  async toHaveText(expected: string | RegExp, options?: TextElementOptions): Promise<void> {
    return ocrStep(`getByText(${formatQuery(this.query)}).toHaveText(${formatQuery(expected)})`, async () => {
      this.assertCurrentScale?.();
      const check = () => {
        this.assertCurrentScale?.();
        const actual = this.match.text;
        const ok = expected instanceof RegExp ? testRegex(expected, actual) : normalise(actual) === normalise(expected);
        if (!ok) return `Expected text ${formatQuery(expected)}, got "${actual}"`;
        return undefined;
      };
      if (this.refreshMatches) {
        const timeout = options?.timeout ?? expectTimeout();
        const deadline = Date.now() + timeout;
        let issue: string | undefined;
        let cause: unknown;
        do {
          let found: TextMatch | undefined;
          try {
            found = (await this.refreshMatches(timeout > 0 ? deadline : undefined))[0];
            cause = undefined;
          } catch (error) {
            this.assertCurrentScale?.();
            if (error instanceof ScreenHandlerError || error instanceof AmbiguousTextError || error instanceof LocatorError) throw error;
            cause = error;
          }
          if (found) {
            this.match = found;
            issue = check();
            if (issue === undefined) return;
          } else {
            issue = `Text ${formatQuery(this.query)} is no longer visible.`;
          }
          if (Date.now() >= deadline) break;
          await new Promise<void>(resolve => setTimeout(resolve, Math.min(150, deadline - Date.now())));
        } while (Date.now() < deadline);
        throw new Error(issue, { cause });
      }
      const first = check();
      if (first === undefined) return;
      if (!this.page || !this.shotDir) throw new Error(first);
      const deadline = Date.now() + (options?.timeout ?? expectTimeout());
      let lastErr = first;
      while (Date.now() < deadline) {
        await new Promise<void>((r) => setTimeout(r, 150));
        const found = await this.currentMatches();
        if (found[0]) this.match = found[0];
        const next = check();
        if (next === undefined) return;
        lastErr = next;
      }
      throw new Error(lastErr);
    });
  }

  /**
   * Wait until this text is visible on screen.
   * Equivalent to toBeVisible() — exists for ergonomic parity with ScreenElement.waitFor().
   */
  async waitFor(options?: TextElementOptions): Promise<void> {
    return this.toBeVisible(options);
  }

  private async currentMatches(deadline?: number, purpose?: 'absence'): Promise<TextMatch[]> {
    if (this.refreshMatches) return this.refreshMatches(deadline, purpose);
    if (this.pollMatches) return this.pollMatches();
    return captureTextMatches(this.page!, this.shotDir!, this.screenName ?? 'screen', this.query, this.unhover);
  }

  private async pollUntil(wantVisible: boolean, timeout: number): Promise<void> {
    if (!this.page || !this.shotDir) {
      throw new Error('pollUntil requires a live page');
    }
    const deadline = Date.now() + timeout;
    this.assertCurrentScale?.();
    let lastConf = this.refreshMatches ? 0 : this.match.confidence;
    const already = (wantVisible ? lastConf >= TEXT_VISIBLE_CONFIDENCE : lastConf < TEXT_VISIBLE_CONFIDENCE);
    if (!this.refreshMatches && already) return;
    let firstCapture = true;
    while (firstCapture || Date.now() < deadline) {
      if (!firstCapture) {
        await new Promise<void>((r) => setTimeout(r, Math.min(150, deadline - Date.now())));
        if (Date.now() >= deadline) break;
      }
      firstCapture = false;
      try {
        const found = await this.currentMatches(timeout > 0 ? deadline : undefined, wantVisible ? undefined : 'absence');
        lastConf = found[0]?.confidence ?? 0;
        if (found[0]) this.match = found[0];
        this.assertCurrentScale?.();
        const met = wantVisible ? lastConf >= TEXT_VISIBLE_CONFIDENCE : lastConf < TEXT_VISIBLE_CONFIDENCE;
        if (met) return;
      } catch (error) {
        this.assertCurrentScale?.();
        if (error instanceof ScreenHandlerError || error instanceof AmbiguousTextError || error instanceof LocatorError) throw error;
        // navigation / partial screenshot
      }
    }
    const state = wantVisible ? 'visible' : 'hidden';
    throw new Error(
      `Text ${formatQuery(this.query)} not ${state} within ${timeout}ms (confidence: ${lastConf.toFixed(3)})`,
    );
  }
}

function formatQuery(q: string | RegExp): string {
  return q instanceof RegExp ? String(q) : `"${q}"`;
}
