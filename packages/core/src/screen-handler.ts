import { AsyncLocalStorage } from 'node:async_hooks';
import type { Page } from '@playwright/test';
import { ScreenHandlerError, type ElementConfig, type ElementResult } from './types.js';
import type { ScreenConfig } from './screen-config.js';
import type { ScreenHost, ScreenExtractor } from './screen-result.js';
import { ScreenResult } from './screen-result.js';
import { ScreenElement, VISIBLE_CONFIDENCE } from './element.js';
import { loadScreen } from './configure.js';
import * as path from 'node:path';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ScreenHandlerOptions {
  /** Maximum number of times the handler fires. Default: Infinity. */
  times?: number;
  /** Skip the wait-until-gone poll after the handler returns. Default: false. */
  noWaitAfter?: boolean;
}

interface HandlerEntry {
  target: string;
  screenName: string;
  elementName: string | undefined;
  screenConfig: ScreenConfig;
  detectionConfig: ElementConfig;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fn: (matched: any) => Promise<void>;
  times: number;
  noWaitAfter: boolean;
  fireCount: number;
  scope: { expired: boolean } | undefined;
  running?: boolean;
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

let currentScope: HandlerEntry['scope'];
// Playwright owns the fixture lifecycle, but its callbacks may outlive it.
const callbackScope = new AsyncLocalStorage<HandlerEntry['scope']>();
const handlers: HandlerEntry[] = [];
const activeTargets = new Map<string, HandlerEntry>();

function releaseTarget(entry: HandlerEntry): void {
  if (activeTargets.get(entry.target) === entry) activeTargets.delete(entry.target);
}

function unregister(entry: HandlerEntry): void {
  const idx = handlers.indexOf(entry);
  if (idx !== -1) handlers.splice(idx, 1);
  if (!entry.running) releaseTarget(entry);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Register a handler that fires when an authored screen is detected on any
 * live capture. The callback receives a bound, OCR-populated ScreenResult.
 */
export function addScreenHandler(
  target: string,
  fn: (matched: ScreenResult) => Promise<void>,
  options?: ScreenHandlerOptions,
): () => void;

/**
 * Register a handler that fires when a specific element within a screen is
 * detected on any live capture. Dotted target: `'screen-name.element-name'`.
 * The callback receives the matched ScreenElement.
 */
export function addScreenHandler(
  target: `${string}.${string}`,
  fn: (matched: ScreenElement) => Promise<void>,
  options?: ScreenHandlerOptions,
): () => void;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function addScreenHandler(target: string, fn: (matched: any) => Promise<void>, options: ScreenHandlerOptions = {}): () => void {
  const scope = callbackScope.getStore() ?? currentScope;
  if (scope?.expired) return () => {};
  const dot = target.indexOf('.');
  const screenName = dot === -1 ? target : target.slice(0, dot);
  const elementName = dot === -1 ? undefined : target.slice(dot + 1);

  const screenConfig = loadScreen(screenName);

  let detectionConfig: ElementConfig | undefined;
  if (elementName) {
    detectionConfig = screenConfig.elementConfigs.find((c) => c.name === elementName);
    if (!detectionConfig) {
      throw new Error(`addScreenHandler: element "${elementName}" not found in screen "${screenName}"`);
    }
  } else {
    const ready = screenConfig.ready;
    const readyName =
      typeof ready === 'string' ? ready
      : Array.isArray(ready) ? ready[0]
      : ready && 'any' in ready ? ready.any[0]
      : undefined;
    detectionConfig = readyName
      ? screenConfig.elementConfigs.find((c) => c.name === readyName)
      : screenConfig.elementConfigs[0];
    if (!detectionConfig) {
      throw new Error(`addScreenHandler: screen "${screenName}" has no elements to detect`);
    }
  }

  const entry: HandlerEntry = {
    target,
    screenName,
    elementName,
    screenConfig,
    detectionConfig,
    fn,
    times: options.times ?? Infinity,
    noWaitAfter: options.noWaitAfter ?? false,
    fireCount: 0,
    scope,
  };
  handlers.push(entry);
  return () => unregister(entry);
}

/** Remove all handlers registered for the given target (screen or element). */
export function removeScreenHandler(target: string): void {
  for (let i = handlers.length - 1; i >= 0; i--) {
    if (handlers[i]!.target === target) unregister(handlers[i]!);
  }
}

/** @internal Playwright runs one test at a time per worker. Preserve registrations
 * made outside this test, including ones with the same target. */
export async function withTestScreenHandlers(use: () => Promise<void>): Promise<void> {
  const previous = currentScope;
  const scope = { expired: false };
  currentScope = scope;
  try {
    await use();
  } finally {
    scope.expired = true;
    currentScope = previous;
    for (let i = handlers.length - 1; i >= 0; i--) {
      if (handlers[i]!.scope === scope) unregister(handlers[i]!);
    }
  }
}

/** Remove all registered handlers (called by release()). */
export function clearScreenHandlers(): void {
  for (const entry of [...handlers]) unregister(entry);
}

// ---------------------------------------------------------------------------
// Detection + dispatch
// ---------------------------------------------------------------------------

/**
 * Check all registered handlers against an already-taken screenshot.
 * Called from ScreenResult.captureLive() after every live screenshot.
 */
export async function runHandlers(shot: string, host: ScreenHost, page: Page): Promise<boolean> {
  let fired = false;
  let stale = false;
  for (const entry of [...handlers]) {
    if (!handlers.includes(entry) || activeTargets.has(entry.target)) continue;
    if (entry.fireCount >= entry.times) continue;

    // A previous callback may have dismissed the trigger or replaced the page.
    if (stale) {
      await page.screenshot({ path: shot, timeout: 2_000 });
      stale = false;
    }
    let located: ElementResult;
    try {
      located = await host.extractor.locateOnScreenshot(shot, entry.detectionConfig);
    } catch {
      continue;
    }
    if ((located.confidence ?? 0) < VISIBLE_CONFIDENCE) continue;

    // A pending lookup may outlive removal or race another capture.
    if (!handlers.includes(entry) || activeTargets.has(entry.target) || entry.fireCount >= entry.times) continue;
    activeTargets.set(entry.target, entry);
    try {
      const handlerHost: ScreenHost = {
        extractor: host.extractor,
        screen: entry.screenConfig,
        ...(host.locator && { locator: host.locator }),
        shotDir: host.shotDir,
        ...(host.placementCrops !== undefined && { placementCrops: host.placementCrops }),
        ...(host.actions !== undefined && { actions: host.actions }),
        ...(host.unhover !== undefined && { unhover: host.unhover }),
      };

      let arg: ScreenResult | ScreenElement;
      if (entry.elementName) {
        const bound = ScreenResult.bind(page, host.extractor, entry.screenConfig, host.shotDir, handlerHost);
        arg = new ScreenElement(located, page, bound);
      } else {
        arg = await ScreenResult.fromShot(shot, page, handlerHost);
      }

      // Whole-screen OCR can finish after this test has already torn down.
      if (!handlers.includes(entry)) continue;
      entry.fireCount++;
      fired = true;
      entry.running = true;
      try {
        await callbackScope.run(entry.scope ?? currentScope, () => entry.fn(arg));
      } catch (cause) {
        throw new ScreenHandlerError(`Screen handler "${entry.target}" failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
      }
      stale = true;

      if (!entry.noWaitAfter && !entry.scope?.expired) {
        await waitUntilGone(page, host.shotDir, entry.screenName, host.extractor, entry.detectionConfig, entry.scope);
      }
    } finally {
      entry.running = false;
      releaseTarget(entry);
      if (entry.fireCount >= entry.times) unregister(entry);
    }
  }
  return fired;
}

async function waitUntilGone(
  page: Page,
  shotDir: string,
  screenName: string,
  extractor: ScreenExtractor,
  detectionConfig: ElementConfig,
  scope: HandlerEntry['scope'],
): Promise<void> {
  const pollShot = path.join(shotDir, `${screenName}-handler-gone.png`);
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    await new Promise<void>((r) => setTimeout(r, 150));
    if (scope?.expired) return;
    try {
      await page.screenshot({ path: pollShot, timeout: 2_000 });
      const located = await extractor.locateOnScreenshot(pollShot, detectionConfig);
      if ((located.confidence ?? 0) < VISIBLE_CONFIDENCE) return;
    } catch {
      return;
    }
  }
}
