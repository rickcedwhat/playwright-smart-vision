import { checkboxSummary, usesCheckboxStates } from './checkbox-states.js';
import { readCrops, ReadRetryEvidence } from './read-retry-evidence.js';
import { VISIBLE_CONFIDENCE } from './visual-confidence.js';
import { scaleRevision } from './screen-scale.js';
import { PNG } from 'pngjs';
import { colorCheck, rankColors, readColors, type ElementColor, type HaveColorsOptions } from './element-colors.js';
import { appearanceFrame, assertAppearanceName, checkAppearance, type AppearanceCheck, type AppearanceFrame } from './appearance-check.js';
import { appearanceSummary } from './template-evidence.js';
import { AmbiguousPlacementError, LiveValueUnavailableError } from './types.js';
import type { ElementResult, Rect, ElementType } from './types.js';
import type { Page } from '@playwright/test';
import {
  ocrTextMatches,
  resolveCharsetSwaps,
  type Charset,
  type FieldRead,
  type OcrSource,
  type OcrOverflow,
  type OcrSwaps,
} from './utils/ocr.js';
import { ocrStep, expectTimeout, attachOcrImage } from './ocr-step.js';
import type { ActionStrategies, ClickStrategy, FillStrategy, SelectOptionStrategy } from './strategies.js';
import { cssInputRect, getClickStrategy, getFillStrategy, getHoverStrategy, getDblClickStrategy, getSelectOptionStrategy, Strategies } from './strategies.js';

export const hasLocationOverride = Symbol('hasLocationOverride');
export { VISIBLE_CONFIDENCE };

export type MatchOptions = {
  swaps?: OcrSwaps;
  overflow?: OcrOverflow;
  read?: FieldRead;
  ocrSource?: OcrSource;
};

export type HaveTextOptions = {
  timeout?: number;
  /** Expected glyph → OCR glyphs allowed in its place, e.g. `{ '@': ['Q', 'C'], '5': 'S' }`. */
  swaps?: OcrSwaps;
  /**
   * Charset to use for this assertion — name registered in `init()` or an inline `Charset` object.
   * Only the bundled `swaps` are applied at assertion time; `chars` has no effect here because
   * OCR extraction already ran. For `chars` to take effect, set `charset` on the element config.
   * Explicit `swaps` always win over `charset.swaps`.
   */
  charset?: string | Charset;
  /** Clip handling. Prefer setting this on the screen config. */
  overflow?: OcrOverflow;
  overflowSlop?: number;
  /** Override config `read`. `clipboard` is click / select-all / copy. */
  read?: FieldRead;
  /** Compare actual and expected case-insensitively. Swap keys are also lowercased automatically. */
  caseInsensitive?: boolean;
};

const DEFAULT_POLL_INTERVAL = 150;

export type HaveVariantOptions = {
  timeout?: number;
  /** Milliseconds to pause after a miss. Defaults to 150. Must be a positive integer. */
  pollInterval?: number;
};

export type WaitForOptions = {
  visible?: boolean;
  timeout?: number;
};

export type LiveScreen = {
  readonly [readCrops]?: boolean;
  readonly [scaleRevision]?: number;
  [hasLocationOverride]?(name: string): boolean;
  [usesCheckboxStates]?(name: string): boolean;
  [appearanceFrame]?(name: string): Promise<AppearanceFrame>;
  locateForAction?(name: string, part: string | undefined, timeout?: number, readValue?: boolean): Promise<{
    result: ElementResult;
    deviceScale: number;
    locateOnly: boolean;
  }>;
  waitForElement(name: string, options?: WaitForOptions): Promise<void>;
  elementResult(name: string, partName?: string): ElementResult | undefined;
  matchOptions(name: string, partName?: string): MatchOptions;
  templateManagerLink?(name: string): string | undefined;
  actionStrategies?(): ActionStrategies | undefined;
  openMenu?(rect: Rect, value: string, open: () => Promise<void>): ReturnType<import('./strategies.js').SelectOptionContext['findText']>;
  getAllByText?(value: string, options?: { preservePunctuation?: boolean }): ReturnType<import('./strategies.js').SelectOptionContext['findText']>;
  markDirty(): void;
  ensureFresh(): Promise<void>;
  paintOverlay(result: ElementResult, label?: string): Promise<void>;
  hideOverlay(): Promise<void>;
};

/** A location-only observation updates bounds without rereading the field or its parts. */
function retainRead(current: ElementResult, previous: ElementResult): ElementResult {
  return {
    ...current,
    value: previous.value,
    isEmpty: previous.isEmpty,
    ...(previous.valueState && { valueState: previous.valueState }),
    ...(previous.unavailableReason !== undefined && { unavailableReason: previous.unavailableReason }),
    parts: current.parts?.map(part => {
      const prior = previous.parts?.find(item => item.name === part.name);
      return prior ? retainRead(part, prior) : part;
    }),
  };
}

function normalizeElementText(text: string): string {
  return text.replace(/[\u200b\u00ad]/g, '').trim().replace(/\s+/g, ' ');
}

function formatExpected(expected: string | RegExp): string {
  return expected instanceof RegExp ? String(expected) : `"${expected}"`;
}

function formatSwaps(swaps: OcrSwaps): string {
  return Object.entries(swaps).map(([from, to]) => {
    const targets = (typeof to === 'string' ? [to] : to).join('|');
    return `[${from}]→[${targets}]`;
  }).join(', ');
}

function formatMatchNote(match: MatchOptions): string {
  const bits: string[] = [];
  if (match.swaps && Object.keys(match.swaps).length) {
    bits.push(`allowed swaps: ${formatSwaps(match.swaps)}`);
  }
  if (match.overflow) bits.push(`overflow: ${match.overflow}`);
  if (match.read && match.read !== 'ocr') bits.push(`read: ${match.read}`);
  return bits.length ? ` (${bits.join('; ')})` : '';
}

function appearanceNote(result: ElementResult): string {
  const summary = appearanceSummary(result);
  return summary ? '\n' + summary : '';
}

function assertVariant(
  element: ScreenElement, expected: string | readonly string[], negated: boolean, options?: HaveVariantOptions,
): Promise<void> {
  const names = typeof expected === 'string' ? [expected] : Array.isArray(expected) ? Array.from(expected) : [];
  if (!names.length || names.some(name => typeof name !== 'string' || !name.trim())) {
    throw new TypeError('toHaveVariant requires a non-empty variant name or a non-empty list of names.');
  }
  const { timeout, pollInterval = DEFAULT_POLL_INTERVAL } = options ?? {};
  if (!Number.isInteger(pollInterval) || pollInterval < 1 || pollInterval > 2_147_483_647) {
    throw new RangeError('pollInterval must be an integer from 1 to 2147483647 milliseconds.');
  }
  const allowed = new Set(names);
  const label = JSON.stringify(typeof expected === 'string' ? expected : names);
  const i = element._internals();
  return i.assertionStep(`element('${i.label}').${negated ? 'not.' : ''}toHaveVariant(${label})`, async () => {
    try {
      await retryUntil(i.live, i.sync, () => {
        const result = i.result;
        const actual = result.variant;
        const reason = result.variantRejection ?? (result.valueState === 'unavailable' && !result.checkbox
          ? result.unavailableReason ?? 'Value unavailable.' : undefined);
        if (!reason && actual && allowed.has(actual) !== negated) return;
        const prefix = `Element "${i.label}"`;
        const note = appearanceNote(result);
        if (negated) {
          return reason || !actual
            ? `${prefix} cannot exclude variant ${label}. ${reason ?? 'No confirmed variant.'}${note}`
            : `${prefix} still has variant "${actual}"` + (names.length > 1 ? ` from ${label}` : '') + note;
        }
        return `${prefix} does not have variant ${label}. Actual: "${actual || 'none'}"` +
          (reason ? `. ${reason}` : '') + note;
      }, expectTimeout(timeout), 'fresh', { pollInterval, page: i.page });
    } finally {
      await i.overlay();
    }
  });
}

type RetryTiming = { pollInterval: number; page: Page | undefined };

async function pauseBeforeRetry(delay: number, page?: Page) {
  if (!page) return new Promise<void>(resolve => setTimeout(resolve, delay));
  const closed = () => new Error('Page closed while waiting to retry a variant assertion.');
  if (page.isClosed()) throw closed();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      page.off('close', onClose);
      resolve();
    }, delay);
    function onClose() {
      clearTimeout(timer);
      reject(closed());
    }
    page.once('close', onClose);
  });
}

async function retryUntil(
  live: LiveScreen | undefined,
  sync: () => void,
  check: () => string | undefined,
  timeout: number,
  start: 'cached' | 'fresh' = 'cached',
  timing?: RetryTiming,
  evidence?: ReadRetryEvidence,
): Promise<void> {
  const attempt = async (): Promise<string | undefined> => {
    evidence?.beginAttempt();
    try {
      await live?.ensureFresh();
      sync();
      return check();
    } catch (error) {
      if (error instanceof LiveValueUnavailableError) return error.message;
      throw error;
    }
  };
  return retryAttempts(live, attempt, timeout, start, timing, evidence);
}

export async function retryAttempts(
  live: LiveScreen | undefined, attempt: () => Promise<string | undefined>,
  timeout: number, start: 'cached' | 'fresh', timing?: RetryTiming,
  evidence?: ReadRetryEvidence,
): Promise<void> {
  // State assertions start on a new frame and charge it to their deadline.
  // Existing value assertions may start with a cached read before polling.
  const pollInterval = timing?.pollInterval ?? DEFAULT_POLL_INTERVAL;
  const fresh = start === 'fresh';
  const started = Date.now();
  if (fresh) live?.markDirty();
  const first = await attempt();
  if (first === undefined) return;
  if (!live || timeout === 0) throw new Error(first);
  const deadline = (fresh ? started : Date.now()) + timeout;
  let lastErr = first;
  while (Date.now() < deadline) {
    const delay = fresh ? Math.min(pollInterval, deadline - Date.now()) : pollInterval;
    await pauseBeforeRetry(delay, timing?.page);
    if (fresh && Date.now() >= deadline) break;
    live.markDirty();
    const next = await attempt();
    if (next === undefined) return;
    lastErr = next;
  }
  throw new Error(evidence ? await evidence.describe(lastErr) : lastErr);
}

/**
 * Playwright-style element wrapper with chainable assertions
 * Includes built-in retry logic similar to Playwright's auto-waiting
 */
export class ScreenElement {
  constructor(
    private observation: ElementResult,
    private page?: Page,
    private live?: LiveScreen,
    private readonly parentName?: string,
  ) {
    this.observedScale = live?.[scaleRevision];
  }

  private observedScale: number | undefined;
  private awaitingScaleRead = false;

  private get needsScaleRead(): boolean {
    return this.awaitingScaleRead || this.observedScale !== this.live?.[scaleRevision];
  }

  private get result(): ElementResult {
    if (!this.needsScaleRead) return this.observation;
    const latest = this.live?.elementResult(this.rootName, this.partName);
    // Hidden observations update geometry only. Keep waiting for extraction.
    if (latest && !this.live?.[hasLocationOverride]?.(this.rootName)) {
      if (this.awaitingScaleRead) this.result = latest;
      return latest;
    }
    if (!latest && this.observedScale === this.live?.[scaleRevision]) return this.observation;
    const { name, type } = this.observation;
    return {
      name, type, ...latest, value: '', valueState: 'unavailable', isEmpty: false,
      unavailableReason: 'Screen scale changed. Refresh the screen before reading its value.',
      location: latest?.location ?? { x: 0, y: 0, width: 0, height: 0 },
    };
  }

  private set result(value: ElementResult) {
    this.awaitingScaleRead = false;
    this.observation = value;
    this.observedScale = this.live?.[scaleRevision];
  }

  private updateGeometry(located: ElementResult): void {
    const latest = this.live?.elementResult(this.rootName, this.partName);
    const pending = this.needsScaleRead && (!latest || !!this.live?.[hasLocationOverride]?.(this.rootName));
    this.result = retainRead(located, pending ? this.result : latest ?? this.result);
    this.awaitingScaleRead = pending;
  }

  private get label(): string {
    return this.parentName ? `${this.parentName}.${this.result.name}` : this.result.name;
  }

  private get rootName(): string {
    return this.parentName ?? this.observation.name;
  }

  private get partName(): string | undefined {
    return this.parentName ? this.observation.name : undefined;
  }

  /**
   * Get the element's current value
   */
  value(): string {
    if (this.result.valueState === 'unavailable') throw new LiveValueUnavailableError(this.result.unavailableReason ?? 'Value unavailable');
    return this.result.value;
  }

  /**
   * OCR for one inner box on a shared-label row.
   */
  part(name: string): ScreenElement {
    const found = this.result.parts?.find((part) => part.name === name);
    if (!found) {
      const known = (this.result.parts || []).map((part) => part.name).join(', ') || 'none';
      throw new Error(
        `Part "${name}" not found on element "${this.result.name}" (parts: ${known})`,
      );
    }
    return new ScreenElement(found, this.page, this.live, this.parentName ?? this.result.name);
  }

  /**
   * Get the element's location on screen
   */
  location(): Rect {
    return this.result.location;
  }

  /**
   * Get the element's match confidence
   */
  confidence(): number | undefined {
    return this.result.confidence;
  }

  /**
   * Get the element's type
   */
  type(): ElementType | undefined {
    return this.result.type;
  }

  /**
   * Last matched variant name, if this element has variants.
   * Call `getVariant()` or `waitFor()` first so the live screenshot is current.
   */
  variant(): string | undefined {
    return this.result.variant;
  }

  /**
   * Locate the element and return the matching variant name.
   */
  async getVariant(options?: { timeout?: number }): Promise<string | undefined> {
    return ocrStep(`element('${this.label}').getVariant()`, async () => {
      if (this.live) await this.waitUntil(options);
      else await this.ensureLocated(options?.timeout);
      await this.withOverlay();
      return this.result.variant;
    });
  }

  /**
   * Wait until this element's template matches the live screenshot.
   */
  async waitFor(options: WaitForOptions = {}): Promise<void> {
    const visible = options.visible !== false;
    return ocrStep(`element('${this.label}').waitFor({ visible: ${visible} })`, async () => {
      await this.waitUntil(options);
      await this.withOverlay();
    });
  }

  /**
   * Assert element is filled/has content
   * @throws if element is empty after timeout
   */
  async toBeFilled(options?: { timeout?: number }): Promise<void> {
    return this.assertionStep(`element('${this.label}').toBeFilled()`, async () => {
      try {
        await this.retryAssertion(
          () => this.result.isEmpty ? `Element "${this.label}" is not filled` : undefined,
          expectTimeout(options?.timeout),
        );
      } finally {
        await this.withOverlay();
      }
    });
  }

  /**
   * Assert element is empty/has no content
   * @throws if element is filled after timeout
   */
  async toBeEmpty(options?: { timeout?: number }): Promise<void> {
    return this.assertionStep(`element('${this.label}').toBeEmpty()`, async () => {
      try {
        await this.retryAssertion(
          () => !this.result.isEmpty ? `Element "${this.label}" is not empty` : undefined,
          expectTimeout(options?.timeout),
        );
      } finally {
        await this.withOverlay();
      }
    });
  }

  private assertionStep(title: string, body: () => Promise<void>): Promise<void> {
    return ocrStep(title, async () => {
      try {
        await body();
      } catch (error) {
        try {
          const link = this.live?.templateManagerLink?.(this.rootName);
          const note = '\nOpen in Template Manager: ' + link;
          if (link && error instanceof Error && !error.message.endsWith(note)) error.message += note;
        } catch {
          // Preserve the failure even if its message cannot be modified.
        }
        throw error;
      }
    });
  }

  /** @internal — used by NegatedScreenElement in this module only */
  _internals() {
    const self = this;
    return {
      live: this.live,
      page: this.page,
      assertionStep: this.assertionStep.bind(this),
      assertCheckbox: this.assertCheckbox.bind(this),
      get result() { return self.result; },
      sync: () => this.syncResult(),
      overlay: (body?: () => Promise<void>) => this.withOverlay(body),
      label: this.label,
      resolvedMatch: (options?: HaveTextOptions) => this.resolvedMatch(options),
    };
  }

  get not(): NegatedScreenElement {
    return new NegatedScreenElement(this);
  }

  /**
   * Assert element is visible (found with confidence > threshold).
   * When bound to a live page, waits until the template matches.
   */
  async toBeVisible(options?: { timeout?: number }): Promise<void> {
    return this.assertionStep(`element('${this.label}').toBeVisible()`, async () => {
      if (this.live && this.page) {
        await this.waitUntil(options?.timeout !== undefined
          ? { visible: true, timeout: options.timeout }
          : { visible: true });
      }
      this.syncResult();
      await this.withOverlay();
      if (!this.result.confidence || this.result.confidence < VISIBLE_CONFIDENCE) {
        throw new Error(
          `Element "${this.label}" is not visible (confidence: ${this.result.confidence})`,
        );
      }
    });
  }

  /**
   * Assert element is hidden (confidence below visible threshold).
   * When bound to a live page, waits until the template is no longer visible.
   */
  async toBeHidden(options?: { timeout?: number }): Promise<void> {
    return this.assertionStep(`element('${this.label}').toBeHidden()`, async () => {
      if (this.live && this.page) {
        await this.waitUntil(options?.timeout !== undefined
          ? { visible: false, timeout: options.timeout }
          : { visible: false });
      }
      this.syncResult();
      await this.withOverlay();
      if (this.result.confidence && this.result.confidence >= VISIBLE_CONFIDENCE) {
        throw new Error(
          `Element "${this.label}" is not hidden (confidence: ${this.result.confidence})`,
        );
      }
    });
  }

  /** Require a matched variant explicitly marked enabled. */
  async toBeEnabled(options?: { timeout?: number }): Promise<void> {
    return this.assertEnabled(true, options);
  }

  /** Require a matched variant explicitly marked disabled. */
  async toBeDisabled(options?: { timeout?: number }): Promise<void> {
    return this.assertEnabled(false, options);
  }

  private async assertEnabled(expected: boolean, options?: { timeout?: number }): Promise<void> {
    const method = expected ? 'toBeEnabled' : 'toBeDisabled';
    return this.assertionStep(`element('${this.label}').${method}()`, async () => {
      try {
        await retryUntil(this.live, () => this.syncResult(), () => {
          const { enabled, variant, variantRejection, valueState } = this.result;
          if (valueState === 'unavailable' && !this.result.checkbox) return (this.result.unavailableReason ?? 'Value unavailable') + appearanceNote(this.result);
          if (variant && !variantRejection && enabled === expected) return;
          const reason = variantRejection ?? (!variant ? 'No confirmed variant.'
            : enabled === undefined ? `Variant "${variant}" has no enabled flag.`
            : `Variant "${variant}" has enabled=${enabled}.`);
          return `Expected "${this.label}" to be ${expected ? 'enabled' : 'disabled'}. ${reason}` +
            appearanceNote(this.result);
        }, expectTimeout(options?.timeout), 'fresh');
      } finally {
        await this.withOverlay();
      }
    });
  }

  /**
   * Assert element value contains the given text as a substring.
   * Supports OCR swap substitutions via options or configured Strategies.Ocr.
   * @throws if actual value does not contain expected after timeout
   */
  async toContainText(expected: string, options?: HaveTextOptions): Promise<void> {
    return this.assertionStep(`element('${this.label}').toContainText(${formatExpected(expected)})`, async () => {
      const match = this.resolvedMatch(options);
      try {
        await this.retryAssertion(() => {
          const actual = this.result.value;
          return ocrTextMatches(actual, expected, {
            ...(match.swaps && { swaps: match.swaps }),
            ...(options?.caseInsensitive && { caseInsensitive: true }),
          })
            ? undefined
            : `Element "${this.label}" does not contain text "${expected}". Actual: "${actual}"`;
        }, expectTimeout(options?.timeout), 'text');
      } finally {
        await this.withOverlay();
      }
    });
  }

  /**
   * Match the whole whitespace-normalized string unless overflow is configured. Regexes see the original read.
   * @throws if text doesn't match after timeout
   */
  async toHaveText(expected: string | RegExp, options?: HaveTextOptions): Promise<void> {
    return this.assertionStep(`element('${this.label}').toHaveText(${formatExpected(expected)})`, async () => {
      const match = this.resolvedMatch(options);
      const matchOpts = {
        exact: !match.overflow,
        ...(match.swaps !== undefined && { swaps: match.swaps }),
        ...(match.overflow !== undefined && { overflow: match.overflow }),
        ...(options?.overflowSlop !== undefined && { overflowSlop: options.overflowSlop }),
        ...(options?.caseInsensitive && { caseInsensitive: true }),
      };
      const matches = (actual: string) => typeof expected === 'string'
        ? ocrTextMatches(normalizeElementText(actual), normalizeElementText(expected), matchOpts)
        : ocrTextMatches(actual, expected);
      if (match.read === 'clipboard') {
        const actual = await this.copyFromField(options?.timeout);
        try {
          if (!matches(actual)) {
            throw new Error(`Element "${this.label}" does not have text ${formatExpected(expected)}${formatMatchNote(match)}. Actual: "${actual}"`);
          }
        } finally {
          await this.withOverlay();
        }
        return;
      }
      try {
        await this.retryAssertion(() => {
          const actual = this.result.value;
          return matches(actual)
            ? undefined
            : `Element "${this.label}" does not have text ${formatExpected(expected)}${formatMatchNote(match)}. Actual: "${actual}"`;
        }, expectTimeout(options?.timeout), 'text');
      } finally {
        await this.withOverlay();
      }
    });
  }

  /**
   * Assert element has exact text/value
   * @throws if text doesn't match exactly after timeout
   */
  async toHaveValue(expected: string, options?: HaveTextOptions): Promise<void> {
    return this.assertionStep(`element('${this.label}').toHaveValue(${formatExpected(expected)})`, async () => {
      const match = this.resolvedMatch(options);
      const matchOpts = {
        ...(match.swaps !== undefined && { swaps: match.swaps }),
        ...(match.overflow !== undefined && { overflow: match.overflow }),
        ...(options?.overflowSlop !== undefined && { overflowSlop: options.overflowSlop }),
        exact: !match.overflow,
        ...(options?.caseInsensitive && { caseInsensitive: true }),
      };
      if (match.read === 'clipboard') {
        const actual = await this.copyFromField(options?.timeout);
        try {
          if (!ocrTextMatches(actual, expected, matchOpts)) {
            throw new Error(`Element "${this.label}" does not have value "${expected}"${formatMatchNote(match)}. Actual: "${actual}"`);
          }
        } finally {
          await this.withOverlay();
        }
        return;
      }
      try {
        await this.retryAssertion(() => {
          const actual = this.result.value;
          return ocrTextMatches(actual, expected, matchOpts)
            ? undefined
            : `Element "${this.label}" does not have value "${expected}"${formatMatchNote(match)}. Actual: "${actual}"`;
        }, expectTimeout(options?.timeout), 'text');
      } finally {
        await this.withOverlay();
      }
    });
  }

  async toBeChecked(options?: { timeout?: number }): Promise<void> {
    return this.assertCheckbox('checked', options?.timeout);
  }

  async toBeUnchecked(options?: { timeout?: number }): Promise<void> {
    return this.assertCheckbox('unchecked', options?.timeout);
  }

  private assertCheckbox(state: 'checked' | 'unchecked', timeout?: number, negated = false) {
    const method = state === 'checked' ? 'toBeChecked' : 'toBeUnchecked';
    return this.assertionStep(`element('${this.label}').${negated ? 'not.' : ''}${method}()`, async () => {
      try {
        // A cached anchor miss has no state evidence. Consult the definition.
        if (this.live?.[usesCheckboxStates]?.(this.rootName)) this.live.markDirty();
        await this.retryAssertion(() => {
          const actual = this.result.value;
          if (!negated) return actual === state ? undefined : `Element "${this.label}" is not ${state}`;
          if (actual === state) return `Element "${this.label}" is still ${state}`;
          // Missing or unknown values cannot prove an exclusion.
          if (!['checked', 'unchecked', 'indeterminate'].includes(actual)) {
            return `Element "${this.label}" has no confirmed checkbox state`;
          }
        }, expectTimeout(timeout));
      } catch (error) {
        await this.describeCheckboxFailure(error);
        throw error;
      } finally {
        await this.withOverlay();
      }
    });
  }

  private async describeCheckboxFailure(error: unknown) {
    const { checkbox, location, ocrLocation } = this.result;
    if (!checkbox || !ocrLocation) return;
    const summary = checkboxSummary(checkbox, location, ocrLocation);
    if (error instanceof Error && !error.message.includes(summary)) error.message += ' ' + summary;
    if (this.live?.[readCrops] === false) return;
    await attachOcrImage(this.label + ' observed checkbox', checkbox.observed);
    for (const ref of checkbox.references) {
      await attachOcrImage(this.label + ' expected ' + ref.state, ref.image);
    }
  }

  /** Exact RGB counts for the live matched crop, most common first. */
  async getColors(options?: { timeout?: number }): Promise<ElementColor[]> {
    return ocrStep(`element('${this.label}').getColors()`, async () => rankColors(await this.observeColors(options?.timeout)));
  }

  /** Require every requested color on one fresh observation of this element. */
  async toHaveColors(expected: readonly string[], options: HaveColorsOptions = {}): Promise<void> {
    const check = colorCheck(expected, options);
    return this.assertionStep(`element('${this.label}').toHaveColors(${JSON.stringify(expected)})`, async () => {
      await this.observeColors(options.timeout, check);
    });
  }

  private async observeColors(timeout?: number, check?: ReturnType<typeof colorCheck>) {
    const live = this.live;
    if (this.parentName || !live?.[appearanceFrame]) throw new Error('Color checks require a live, template-backed element.');
    let histogram = new Map<number, number>();
    let crop: PNG | undefined;
    try {
      await retryAttempts(live, async () => {
        crop = undefined;
        const frame = await live[appearanceFrame]!(this.rootName);
        this.updateGeometry(frame.result);
        const observation = readColors(frame);
        if (!observation.histogram) return `Element "${this.label}": ${observation.error}`;
        histogram = observation.histogram;
        crop = observation.crop;
        const error = check?.(histogram);
        return error && `Element "${this.label}": ${error}`;
      }, expectTimeout(timeout), 'fresh');
      return histogram;
    } catch (error) {
      if (crop && error instanceof Error) {
        const top = rankColors(histogram, 5).map(({ hex, pixels }) => `${hex} (${pixels})`);
        error.message += ` Most common colors: ${top.join(', ')}.`;
        await attachOcrImage(`${this.label} actual colors`, PNG.sync.write(crop));
      }
      throw error;
    }
  }

  /** Check a named appearance, or use its PNG filename to disambiguate. */
  async toHaveAppearance(name: string, options?: { timeout?: number }): Promise<void> {
    assertAppearanceName(name);
    const live = this.live;
    if (this.parentName || !live?.[appearanceFrame]) throw new Error('toHaveAppearance requires a live, template-backed element.');
    return this.assertionStep(`element('${this.label}').toHaveAppearance(${JSON.stringify(name)})`, async () => {
      let last: AppearanceCheck | undefined;
      try {
        await retryAttempts(live, async () => {
          last = undefined;
          const frame = await live[appearanceFrame]!(this.rootName);
          this.updateGeometry(frame.result);
          last = checkAppearance(frame, name);
          return last.error;
        }, expectTimeout(options?.timeout), 'fresh');
      } catch (error) {
        if (last?.expected) await attachOcrImage(`${this.label} expected ${name}`, last.expected);
        if (last?.actual) await attachOcrImage(`${this.label} actual`, last.actual);
        throw error;
      } finally {
        await this.withOverlay();
      }
    });
  }

  /** Require one confirmed state from the supplied names, within one retry budget. */
  async toHaveVariant(expected: string | readonly string[], options?: HaveVariantOptions): Promise<void> {
    return assertVariant(this, expected, false, options);
  }

  /**
   * Assert element matches with high confidence
   * @throws if confidence below threshold after timeout
   */
  async toHaveConfidence(threshold: number, options?: { timeout?: number }): Promise<void> {
    return this.assertionStep(`element('${this.label}').toHaveConfidence(${threshold})`, async () => {
      try {
        await this.retryAssertion(() => {
          const conf = this.result.confidence;
          return !conf || conf < threshold
            ? `Element "${this.label}" confidence ${conf} is below ${threshold}`
            : undefined;
        }, expectTimeout(options?.timeout));
      } finally {
        await this.withOverlay();
      }
    });
  }

  /**
   * Click the element at its center
   * Requires page to be provided
   */
  async click(options?: { timeout?: number; strategy?: ClickStrategy }): Promise<void> {
    return ocrStep(`element('${this.label}').click()`, async () => {
      const currentRect = await this.actionRect(options?.timeout);
      await this.withOverlay(async () => {
        await this.clickRect(currentRect(), options?.strategy);
        this.live?.markDirty();
      });
    });
  }

  /**
   * Type text into the element.
   * Clicks the value box (ocrRect), not the label crop, then types.
   * Requires page to be provided
   */
  async fill(text: string, options?: { timeout?: number; strategy?: FillStrategy }): Promise<void> {
    return ocrStep(`element('${this.label}').fill(${JSON.stringify(text)})`, async () => {
      const currentRect = await this.actionRect(options?.timeout);
      await this.withOverlay(async () => {
        await (options?.strategy ?? getFillStrategy(this.page, this.live?.actionStrategies?.())).fill(this.page!, currentRect(), text);
        this.live?.markDirty();
      });
    });
  }

  async check(options?: { timeout?: number }): Promise<void> {
    return ocrStep(`element('${this.label}').check()`, () => this.setCheckboxState('checked', options?.timeout));
  }

  async uncheck(options?: { timeout?: number }): Promise<void> {
    return ocrStep(`element('${this.label}').uncheck()`, () => this.setCheckboxState('unchecked', options?.timeout));
  }

  private async setCheckboxState(state: 'checked' | 'unchecked', timeout?: number): Promise<void> {
    const currentRect = await this.actionRect(timeout, true);
    const { checkbox, enabled, variantRejection } = this.result;
    const observe = checkbox && this.live?.locateForAction?.bind(this.live);
    try {
      if (this.value() === state) return;
      if (checkbox && !observe) throw new Error('Checkbox verification requires strict placement checks. No click dispatched.');
      if (checkbox && (checkbox.decision === 'indeterminate' || enabled === false || variantRejection)) {
        const reason = variantRejection ?? (enabled === false ? 'disabled' : 'indeterminate');
        throw new Error(`Cannot set "${this.label}" to ${state}: ${reason}. No click dispatched.`);
      }
      await this.withOverlay(() => this.clickRect(currentRect()));
    } catch (error) {
      await this.describeCheckboxFailure(error);
      throw error;
    } finally {
      // Even a no-op may have observed an external change since the last comparison.
      this.live?.markDirty();
    }
    if (observe) await this.verifyCheckbox(state, expectTimeout(timeout), observe);
  }

  private async verifyCheckbox(state: 'checked' | 'unchecked', timeout: number, observe: NonNullable<LiveScreen['locateForAction']>) {
    const deadline = Date.now() + timeout;
    let observed = false;
    try {
      // Repeat only the strict observation. A newly revealed copy of the
      // caption must never confirm a change to the original control.
      await retryAttempts(this.live, async () => {
        observed = false;
        const remaining = Math.max(0, deadline - Date.now());
        const { result } = await observe(this.rootName, this.partName, remaining, true);
        this.result = result;
        observed = true;
        if (result.valueState === 'unavailable') return result.unavailableReason ?? 'Checkbox unavailable';
        return result.value === state ? undefined : `Element "${this.label}" is not ${state}`;
      }, timeout, 'fresh');
    } catch (error) {
      if (error instanceof AmbiguousPlacementError) {
        throw new AmbiguousPlacementError(error.target, error.candidates, error.similarity, true);
      }
      if (observed) await this.describeCheckboxFailure(error);
      throw error;
    }
  }

  async selectOption(value: string, options?: { timeout?: number; strategy?: SelectOptionStrategy }): Promise<void> {
    return ocrStep(`element('${this.label}').selectOption(${JSON.stringify(value)})`, async () => {
      if (!this.page) throw new Error('Page not provided. Cannot select option.');
      const page = this.page;
      const strategy = options?.strategy ?? getSelectOptionStrategy(page, this.live?.actionStrategies?.());
      const currentRect = await this.actionRect(options?.timeout);
      if (strategy) {
        const match = this.resolvedMatch();
        if (match.ocrSource !== 'live' || match.read === 'clipboard' || !this.result.ocrLocation) {
          throw new Error(`Element "${this.label}" needs a bounded live OCR value region for verified selection.`);
        }
      }
      try {
        const valueRect = this.result.ocrLocation ?? this.result.location;
        const open = () => this.withOverlay(() => this.clickRect(currentRect()));
        await (strategy ?? Strategies.SelectOption.keyboard()).select({
          page,
          rect: valueRect,
          value,
          open,
          openMenu: async () => {
            if (!this.live?.openMenu) throw new Error('Automatic menu detection requires a live screen.');
            return this.live.openMenu(valueRect, value, open);
          },
          findText: query => {
            if (!this.live?.getAllByText) throw new Error('Visual menu selection requires a live screen.');
            return this.live.getAllByText(query, { preservePunctuation: true });
          },
        });
      } finally {
        this.live?.markDirty();
      }
      if (strategy) await this.toHaveValue(value, options?.timeout === undefined ? undefined : { timeout: options.timeout });
    });
  }

  async dblclick(options?: { timeout?: number }): Promise<void> {
    return ocrStep(`element('${this.label}').dblclick()`, async () => {
      const currentRect = await this.actionRect(options?.timeout);
      await this.withOverlay(async () => {
        const rect = currentRect();
        if (!this.page) throw new Error('Page not provided. Cannot double-click element.');
        const strategy = getDblClickStrategy(this.page, this.live?.actionStrategies?.());
        if (strategy) {
          await strategy.dblclick(this.page, rect, this.live?.actionStrategies?.());
        } else {
          const { x, y } = getClickStrategy(this.page, this.live?.actionStrategies?.()).getPoint(rect);
          await this.page.mouse.dblclick(x, y);
        }
        this.live?.markDirty();
      });
    });
  }

  async hover(options?: { timeout?: number }): Promise<void> {
    return ocrStep(`element('${this.label}').hover()`, async () => {
      const currentRect = await this.actionRect(options?.timeout);
      const rect = currentRect();
      if (!this.page) throw new Error('Page not provided. Cannot hover element.');
      const strategy = getHoverStrategy(this.page, this.live?.actionStrategies?.());
      if (strategy) {
        await strategy.hover(this.page, rect, this.live?.actionStrategies?.());
      } else {
        await this.page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
      }
    });
  }

  // Check the scale again at dispatch. An overlay or a delayed menu strategy
  // can yield after the lookup, even while another action reuses this handle.
  private async actionRect(timeout?: number, readValue = false): Promise<() => Rect> {
    if (!this.live?.locateForAction) {
      if (this.live && this.isLocated()) await this.live.ensureFresh();
      await this.ensureLocated(timeout);
      return () => this.result.ocrLocation ?? this.result.location;
    }
    const generation = this.live[scaleRevision];
    const { result, deviceScale, locateOnly } = await this.live.locateForAction(
      this.rootName, this.partName, timeout, readValue,
    );
    const rect = cssInputRect(result.ocrLocation ?? result.location, deviceScale);
    const currentRect = () => {
      if (generation !== this.live?.[scaleRevision]) throw new Error('Screen scale changed before input. Retry the operation.');
      return rect;
    };
    currentRect();
    if (locateOnly) this.updateGeometry(result);
    else this.result = result;
    return currentRect;
  }

  private async clickRect(rect: Rect, strategy?: ClickStrategy): Promise<void> {
    if (!this.page) {
      throw new Error('Page not provided. Cannot click element.');
    }
    const { x, y } = (strategy ?? getClickStrategy(this.page, this.live?.actionStrategies?.())).getPoint(rect);
    await this.page.mouse.click(x, y);
  }

  /**
   * Get custom metadata from custom matcher
   * Returns undefined if no metadata available
   */
  metadata(): Record<string, any> | undefined {
    return this.result.metadata;
  }

  /**
   * Get a specific metadata value
   */
  getMetadata<T = any>(key: string): T | undefined {
    return this.result.metadata?.[key] as T | undefined;
  }

  /**
   * Get element info for debugging
   */
  info(): ElementResult {
    return { ...this.result };
  }

  private syncResult(): void {
    if (!this.live) return;
    const latest = this.live.elementResult(this.rootName, this.partName);
    if (this.needsScaleRead && this.live[hasLocationOverride]?.(this.rootName)) return;
    if (latest) this.result = latest;
  }

  private async highlight(): Promise<void> {
    await this.live?.paintOverlay(this.result, this.label);
  }

  private async withOverlay<T>(body?: () => Promise<T>): Promise<T | void> {
    try {
      await this.highlight();
      if (body) return await body();
    } finally {
      await this.live?.hideOverlay();
    }
  }

  private isLocated(): boolean {
    this.syncResult();
    return this.result.location.width > 0 && (this.result.confidence ?? 0) >= VISIBLE_CONFIDENCE;
  }

  private async ensureLocated(timeout?: number): Promise<void> {
    if (this.isLocated()) return;
    await this.waitUntil(timeout !== undefined ? { visible: true, timeout } : { visible: true });
  }

  private async waitUntil(options: WaitForOptions = {}): Promise<void> {
    if (!this.live) {
      throw new Error(
        `element('${this.label}').waitFor() requires ScreenResult.bind(page, extractor, screen, shotDir)`,
      );
    }
    await this.live.waitForElement(this.rootName, options);
    this.syncResult();
  }

  private resolvedMatch(options?: HaveTextOptions): MatchOptions {
    const fromConfig = this.live?.matchOptions(this.rootName, this.partName) ?? {};
    const match: MatchOptions = {};
    // Priority: explicit call-site swaps > call-site charset swaps > config swaps (which already
    // incorporates the element config's charset bundled swaps as a fallback).
    const callCharsetSwaps = options?.charset ? resolveCharsetSwaps(options.charset) : undefined;
    const swaps = options?.swaps ?? callCharsetSwaps ?? fromConfig.swaps;
    const overflow = options?.overflow ?? fromConfig.overflow;
    const read = options?.read ?? fromConfig.read;
    if (swaps) match.swaps = swaps;
    if (overflow) match.overflow = overflow;
    if (read) match.read = read;
    if (fromConfig.ocrSource) match.ocrSource = fromConfig.ocrSource;
    return match;
  }

  private async retryAssertion(check: () => string | undefined, timeout: number, kind?: 'text'): Promise<void> {
    // A selected value may have changed via another screen/menu or direct page input.
    const liveRead = this.resolvedMatch().ocrSource === 'live';
    if (liveRead) this.live?.markDirty();
    const evidence = liveRead && kind === 'text'
      ? new ReadRetryEvidence(this.label, this.live?.[readCrops] ?? true)
      : undefined;
    return retryUntil(this.live, () => {
      this.syncResult();
      if (this.result.valueState === 'unavailable') throw new LiveValueUnavailableError((this.result.unavailableReason ?? 'Value unavailable') + appearanceNote(this.result));
    }, () => {
      const failure = check();
      const read = this.result.ocrRead;
      const message = failure && read
        ? failure + ` OCR reader "${read.reader}" returned ${JSON.stringify(read.rawText)}.`
        : failure;
      if (message) evidence?.remember(this.result, message);
      return message;
    }, timeout, 'cached', undefined, evidence);
  }

  private async copyFromField(timeout?: number): Promise<string> {
    if (!this.page) {
      throw new Error(`element('${this.label}') clipboard read requires a page`);
    }
    await this.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const currentRect = await this.actionRect(timeout);
    await this.highlight();
    await this.clickRect(currentRect());
    await this.page.keyboard.press('ControlOrMeta+A');
    await this.page.keyboard.press('ControlOrMeta+C');
    return this.page.evaluate(() => navigator.clipboard.readText());
  }
}

/**
 * Negated assertion façade returned by `ScreenElement.not`.
 * Each method is the logical inverse of the corresponding `ScreenElement` method.
 */
export class NegatedScreenElement {
  constructor(private readonly el: ScreenElement) {}

  async toBeFilled(options?: { timeout?: number }): Promise<void> {
    return this.el.toBeEmpty(options);
  }

  async toBeEmpty(options?: { timeout?: number }): Promise<void> {
    return this.el.toBeFilled(options);
  }

  async toBeVisible(options?: { timeout?: number }): Promise<void> {
    return this.el.toBeHidden(options);
  }

  async toBeHidden(options?: { timeout?: number }): Promise<void> {
    return this.el.toBeVisible(options);
  }

  async toBeChecked(options?: { timeout?: number }): Promise<void> {
    return this.el._internals().assertCheckbox('checked', options?.timeout, true);
  }

  async toBeUnchecked(options?: { timeout?: number }): Promise<void> {
    return this.el._internals().assertCheckbox('unchecked', options?.timeout, true);
  }

  async toBeEnabled(options?: { timeout?: number }): Promise<void> {
    return this.el.toBeDisabled(options);
  }

  async toBeDisabled(options?: { timeout?: number }): Promise<void> {
    return this.el.toBeEnabled(options);
  }

  /** Require a confirmed state outside the supplied names. Unknown never proves exclusion. */
  async toHaveVariant(expected: string | readonly string[], options?: HaveVariantOptions): Promise<void> {
    return assertVariant(this.el, expected, true, options);
  }

  async toContainText(expected: string, options?: HaveTextOptions): Promise<void> {
    const i = this.el._internals();
    const match = i.resolvedMatch(options);
    if (match.ocrSource === 'live') i.live?.markDirty();
    return i.assertionStep(`element('${i.label}').not.toContainText(${formatExpected(expected)})`, async () => {
      try {
        await retryUntil(i.live, () => {
          i.sync();
          if (i.result.valueState === 'unavailable') throw new LiveValueUnavailableError(i.result.unavailableReason ?? 'Value unavailable');
        }, () => {
          const actual = i.result.value;
          return ocrTextMatches(actual, expected, { ...(match.swaps && { swaps: match.swaps }) })
            ? `Element "${i.label}" still contains text "${expected}". Actual: "${actual}"`
            : undefined;
        }, expectTimeout(options?.timeout));
      } finally {
        await i.overlay();
      }
    });
  }
}
