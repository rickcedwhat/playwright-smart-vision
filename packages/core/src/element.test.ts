import * as steps from './ocr-step.js';
import { readCrops } from './read-retry-evidence.js';
import { EventEmitter } from 'node:events';
import type { Page } from '@playwright/test';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ScreenElement, NegatedScreenElement } from './element.js';
import { expectTimeout } from './ocr-step.js';
import type { ElementResult } from './types.js';
import type { LiveScreen, WaitForOptions, MatchOptions } from './element.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const zeroRect = { x: 0, y: 0, width: 0, height: 0 };

/**
 * A mock LiveScreen whose elementResult cycles through `sequence` on each
 * ensureFresh() call. The last entry is held once the sequence is exhausted.
 */
function makeLiveScreen(sequence: Array<Partial<ElementResult>>): LiveScreen {
  let callCount = 0;
  return {
    async ensureFresh() { callCount++; },
    elementResult(name: string): ElementResult | undefined {
      const idx = Math.min(Math.max(callCount - 1, 0), sequence.length - 1);
      return { name, value: '', location: zeroRect, isEmpty: true, ...sequence[idx] };
    },
    matchOptions(_name: string, _part?: string): MatchOptions { return {}; },
    markDirty() {},
    async waitForElement(_name: string, _opts?: WaitForOptions) {},
    async paintOverlay() {},
    async hideOverlay() {},
  };
}

function makeElement(result: Partial<ElementResult>, live?: LiveScreen): ScreenElement {
  const full: ElementResult = { name: 'field', value: '', location: zeroRect, isEmpty: true, ...result };
  return new ScreenElement(full, undefined, live);
}

// ---------------------------------------------------------------------------
// expectTimeout
// ---------------------------------------------------------------------------

describe('expectTimeout', () => {
  it('returns the provided override unchanged', () => {
    expect(expectTimeout(0)).toBe(0);
    expect(expectTimeout(3_000)).toBe(3_000);
    expect(expectTimeout(10_000)).toBe(10_000);
  });

  it('returns 0 outside a Playwright test (test.info() throws)', () => {
    // In Vitest, Playwright's test.info() throws — expectTimeout() should catch that.
    expect(expectTimeout()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// retryAssertion — tested through toBeFilled / toBeEmpty / toHaveVariant
// ---------------------------------------------------------------------------

describe('retryAssertion — no live screen (single-shot always)', () => {
  it('passes immediately when condition holds', async () => {
    const el = makeElement({ isEmpty: false });
    await expect(el.toBeFilled()).resolves.toBeUndefined();
  });

  it('throws immediately when condition does not hold', async () => {
    const el = makeElement({ isEmpty: true });
    await expect(el.toBeFilled()).rejects.toThrow(/is not filled/);
  });

  it('does not retry even when a non-zero timeout is passed', async () => {
    // Without a LiveScreen, retryAssertion short-circuits after the first check.
    const el = makeElement({ isEmpty: true });
    await expect(el.toBeFilled({ timeout: 5_000 })).rejects.toThrow(/is not filled/);
  });
});

describe('retryAssertion — timeout: 0 (explicit single-shot)', () => {
  it('asserts once and passes', async () => {
    const live = makeLiveScreen([{ isEmpty: false }]);
    const el = makeElement({ isEmpty: true }, live);
    await expect(el.toBeFilled({ timeout: 0 })).resolves.toBeUndefined();
  });

  it('asserts once and throws — ensureFresh called exactly once', async () => {
    const live = makeLiveScreen([{ isEmpty: true }]);
    const spy = vi.spyOn(live, 'ensureFresh');
    const el = makeElement({ isEmpty: true }, live);
    await expect(el.toBeFilled({ timeout: 0 })).rejects.toThrow(/is not filled/);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('retryAssertion — live screen, passes on retry', () => {
  afterEach(() => vi.useRealTimers());

  it('toBeFilled: retries until the element becomes filled', async () => {
    vi.useFakeTimers();
    const live = makeLiveScreen([
      { isEmpty: true },   // first check: fails
      { isEmpty: false },  // after retry: passes
    ]);
    const el = makeElement({ isEmpty: true }, live);
    const p = el.toBeFilled({ timeout: 1_000 });
    await vi.runAllTimersAsync();
    await expect(p).resolves.toBeUndefined();
  });

  it('toBeEmpty: retries until the element becomes empty', async () => {
    vi.useFakeTimers();
    const live = makeLiveScreen([
      { isEmpty: false },  // first check: fails
      { isEmpty: true },   // after retry: passes
    ]);
    const el = makeElement({ isEmpty: false }, live);
    const p = el.toBeEmpty({ timeout: 1_000 });
    await vi.runAllTimersAsync();
    await expect(p).resolves.toBeUndefined();
  });

  it('toHaveVariant: retries until the variant matches', async () => {
    vi.useFakeTimers();
    const live = makeLiveScreen([
      { variant: 'enabled' },   // first check: wrong variant
      { variant: 'disabled' },  // after retry: matches
    ]);
    const el = makeElement({ variant: 'enabled' }, live);
    const p = el.toHaveVariant('disabled', { timeout: 1_000 });
    await vi.runAllTimersAsync();
    await expect(p).resolves.toBeUndefined();
  });

  it('toBeChecked: retries until the checkbox becomes checked', async () => {
    vi.useFakeTimers();
    const live = makeLiveScreen([
      { value: 'unchecked' },
      { value: 'checked' },
    ]);
    const el = makeElement({ value: 'unchecked' }, live);
    const p = el.toBeChecked({ timeout: 1_000 });
    await vi.runAllTimersAsync();
    await expect(p).resolves.toBeUndefined();
  });
});

describe('retryAssertion — live screen, times out', () => {
  afterEach(() => vi.useRealTimers());

  it('throws the last error message after timeout', async () => {
    vi.useFakeTimers();
    const live = makeLiveScreen([{ isEmpty: true }]); // never fills
    const el = makeElement({ isEmpty: true }, live);
    const rejection = el.toBeFilled({ timeout: 300 });
    // Attach .catch() before advancing timers to prevent unhandled-rejection warning.
    const caught = rejection.catch((e: Error) => e);
    await vi.runAllTimersAsync();
    const err = await caught;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/is not filled/);
  });

  it('throws with the correct variant in the error message', async () => {
    vi.useFakeTimers();
    const live = makeLiveScreen([{ variant: 'enabled' }]);
    const el = makeElement({ variant: 'enabled' }, live);
    const rejection = el.toHaveVariant('disabled', { timeout: 300 });
    const caught = rejection.catch((e: Error) => e);
    await vi.runAllTimersAsync();
    const err = await caught;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/disabled/);
    expect((err as Error).message).toMatch(/enabled/);
  });
});

// ---------------------------------------------------------------------------
// toHaveText / toHaveValue — assertion logic (no retry; timeout implicitly 0 outside test)
// ---------------------------------------------------------------------------

describe('toHaveText', () => {
  it('ignores case only when requested', async () => {
    const el = makeElement({ value: 'STATE: CA' });
    await expect(el.toHaveText('state: ca')).rejects.toThrow(/does not have text/);
    await expect(el.toHaveText('state: ca', { caseInsensitive: true })).resolves.toBeUndefined();
    await expect(el.toHaveText('ca', { caseInsensitive: true })).rejects.toThrow(/does not have text/);
    await el.toContainText('ca', { caseInsensitive: true });
    await expect(el.toHaveText('ny', { caseInsensitive: true })).rejects.toThrow(/does not have text/);
  });

  it.each(['Settings saved?', 'Settings saved twice', 'No Settings saved'])(
    'reports extra text in "%s" while allowing explicit substring checks', async value => {
      const el = makeElement({ value });
      await expect(el.toHaveText('Settings saved')).rejects.toThrow(
        'does not have text "Settings saved". Actual: "' + value + '"',
      );
      await el.toContainText('Settings saved');
      await el.toHaveText(value);
    },
  );

  it('normalizes both strings and leaves regex and value comparisons alone', async () => {
    const el = makeElement({ value: '  Set\u200btings\n\tsaved!  ' });
    await el.toHaveText(' Settings\u00a0  saved! ');
    await el.toHaveText(/tings\n\tsaved/);
    await expect(el.toHaveValue('Settings saved!')).rejects.toThrow(/does not have value/);
  });

  it('permits clipped text only with explicit overflow', async () => {
    const el = makeElement({ value: 'Settings sav' });
    await el.toHaveText('Settings saved', { overflow: 'end' });
    await expect(el.toHaveText('Settings saved')).rejects.toThrow(/does not have text/);
  });

  it('inherits overflow when the assertion omits it', async () => {
    const result = { value: 'Settings saved?' };
    const live = makeLiveScreen([result]);
    live.matchOptions = () => ({ overflow: 'end' });
    await makeElement(result, live).toHaveText('Settings saved');
    live.matchOptions = () => ({});
    await expect(makeElement(result, live).toHaveText('Settings saved')).rejects.toThrow(/does not have text/);
  });

  it('retries until the whole read matches', async () => {
    const live = makeLiveScreen([{ value: 'Settings saved?' }, { value: 'Settings saved' }]);
    const el = makeElement({ value: 'Settings saved?' }, live);
    await el.toHaveText('Settings saved', { timeout: 1000 });
    expect(el.value()).toBe('Settings saved');
  });

  it('passes for a matching RegExp', async () => {
    const el = makeElement({ value: 'ABC123' });
    await expect(el.toHaveText(/^\w+\d+$/)).resolves.toBeUndefined();
  });

  it('throws when actual does not match', async () => {
    const el = makeElement({ value: 'WORLD' });
    await expect(el.toHaveText('HELLO')).rejects.toThrow(/does not have text/);
  });

  it('passes with a swap substitution', async () => {
    const el = makeElement({ value: 'USER Q EXAMPLE.COM' });
    await expect(
      el.toHaveText('USER @ EXAMPLE.COM', { swaps: { '@': 'Q' } }),
    ).resolves.toBeUndefined();
  });
});

describe('live OCR retry evidence', () => {
  const missing = { valueState: 'unavailable' as const, unavailableReason: 'anchor missing' };
  const read = (value: string) => ({
    value, traceName: 'ocr-live:field', traceImage: Buffer.from(value || 'empty'),
  });

  function setup(sequence: Array<Partial<ElementResult>>, crops = true) {
    vi.useFakeTimers();
    const live = makeLiveScreen(sequence);
    live.matchOptions = () => ({ ocrSource: 'live' });
    const el = makeElement({}, { ...live, [readCrops]: crops });
    const attach = vi.spyOn(steps, 'attachOcrImage').mockResolvedValue(true);
    return { el, attach };
  }

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function fail(el: ScreenElement, timeout = 150) {
    const result = el.toHaveText('Settings saved', { timeout }).catch((e: Error) => e.message);
    await vi.runAllTimersAsync();
    const message = await result;
    expect(message).toBeTypeOf('string');
    return message;
  }

  it('pairs the first readable mismatch with its own crop and preserves the final reason', async () => {
    const wrong = read('Settings failed');
    const { el, attach } = setup([read(''), wrong, read('Later'), missing]);
    const message = await fail(el, 450);
    expect(message).toMatch(/^anchor missing\nFinal observation: attempt 4 \(\+450 ms\)/);
    expect(message).toContain('Earlier observation: attempt 2 (+150 ms)');
    expect(message).toContain('does not have text "Settings saved". Actual: "Settings failed"');
    expect(attach).toHaveBeenCalledExactlyOnceWith('field OCR input (attempt 2)', wrong.traceImage);
    expect(message).toContain('Attachment: field OCR input (attempt 2)');
  });

  it('pairs the joined parent mismatch with one identified live part from the same attempt', async () => {
    const part = (name: string, value: string) => ({
      ...read(value), name, location: zeroRect, isEmpty: !value, traceName: 'ocr-live:' + name,
    });
    const status = part('status', 'failed');
    const parts = [
      { ...part('prefix', 'Settings'), traceName: 'ocr-changes:prefix' },
      part('empty', ''), status,
    ];
    const { el, attach } = setup([{ value: 'Settings failed', parts }, missing]);
    const message = await fail(el);
    expect(message).toContain('Actual: "Settings failed"');
    expect(message).toContain('Part "status" read "failed"');
    expect(attach).toHaveBeenCalledExactlyOnceWith('field.status OCR input (attempt 1)', status.traceImage);
  });

  it('never uses text at a rejected location or invents a read for a missing target', async () => {
    const { el, attach } = setup([{ ...read('Settings saved'), ...missing }, missing]);
    expect(await fail(el)).toBe('anchor missing');
    expect(attach).not.toHaveBeenCalled();
  });

  it('reports a custom reader without promising an unavailable attachment', async () => {
    const { el, attach } = setup([{
      value: 'Settings failed', ocrRead: { reader: 'custom', rawText: 'Settings failed' },
    }, missing]);
    const message = await fail(el);
    expect(message).toContain('OCR reader "custom" returned "Settings failed"');
    expect(message).not.toContain('Attachment:');
    expect(attach).not.toHaveBeenCalled();
  });

  it('describes an empty crop without claiming text was recognized', async () => {
    const { el } = setup([read(''), missing]);
    expect(await fail(el)).toContain('No readable text.');
  });

  it('honors disabled crop attachments and keeps calls independent', async () => {
    const { el, attach } = setup([read('Settings failed'), missing], false);
    const message = await fail(el);
    expect(message).toContain('Settings failed');
    expect(message).not.toContain('Attachment:');
    expect(await fail(el)).toBe('anchor missing');
    expect(attach).not.toHaveBeenCalled();
  });

  it('discards evidence on eventual success', async () => {
    const { el, attach } = setup([read('Settings failed'), read('Settings saved'), missing]);
    const result = el.toHaveText('Settings saved', { timeout: 150 });
    await vi.runAllTimersAsync();
    await result;
    expect(await fail(el)).toBe('anchor missing');
    expect(attach).not.toHaveBeenCalled();
  });

  it('keeps a single observation concise', async () => {
    const { el, attach } = setup([read('Settings failed')]);
    expect(await fail(el, 0)).toBe('Element "field" does not have text "Settings saved". Actual: "Settings failed"');
    expect(attach).not.toHaveBeenCalled();
  });
});

describe('toHaveValue', () => {
  it('ignores case only when requested', async () => {
    const el = makeElement({ value: 'CA' });
    await expect(el.toHaveValue('ca')).rejects.toThrow(/does not have value/);
    await expect(el.toHaveValue('ca', { caseInsensitive: true })).resolves.toBeUndefined();
    await expect(el.toHaveValue('c', { caseInsensitive: true })).rejects.toThrow(/does not have value/);
  });

  it('passes on exact match', async () => {
    const el = makeElement({ value: '760 543 2987' });
    await expect(el.toHaveValue('760 543 2987')).resolves.toBeUndefined();
  });

  it('throws when actual differs', async () => {
    const el = makeElement({ value: '760 543 2987' });
    await expect(el.toHaveValue('555 555 5555')).rejects.toThrow(/does not have value/);
  });

  it('throws when actual is only a substring of expected (exact by default)', async () => {
    const el = makeElement({ value: '760' });
    await expect(el.toHaveValue('760 543 2987')).rejects.toThrow(/does not have value/);
  });
});

// ---------------------------------------------------------------------------
// toBeChecked / toBeUnchecked — state assertions
// ---------------------------------------------------------------------------

describe('toBeChecked / toBeUnchecked', () => {
  it('toBeChecked passes when value is "checked"', async () => {
    const el = makeElement({ value: 'checked' });
    await expect(el.toBeChecked()).resolves.toBeUndefined();
  });

  it('toBeChecked throws when value is "unchecked"', async () => {
    const el = makeElement({ value: 'unchecked' });
    await expect(el.toBeChecked()).rejects.toThrow(/is not checked/);
  });

  it('toBeUnchecked passes when value is "unchecked"', async () => {
    const el = makeElement({ value: 'unchecked' });
    await expect(el.toBeUnchecked()).resolves.toBeUndefined();
  });

  it('toBeUnchecked throws when value is "checked"', async () => {
    const el = makeElement({ value: 'checked' });
    await expect(el.toBeUnchecked()).rejects.toThrow(/is not unchecked/);
  });
});

// ---------------------------------------------------------------------------
// toContainText — strict substring (no swap fuzzing)
// ---------------------------------------------------------------------------

describe('toContainText', () => {
  it('passes when actual contains expected', async () => {
    const el = makeElement({ value: 'HELLO WORLD' });
    await expect(el.toContainText('HELLO')).resolves.toBeUndefined();
  });

  it('throws when actual does not contain expected', async () => {
    const el = makeElement({ value: 'WORLD' });
    await expect(el.toContainText('HELLO')).rejects.toThrow(/does not contain text/);
  });

  it('throws without swaps when OCR confuses a glyph', async () => {
    const el = makeElement({ value: 'USER Q EXAMPLE.COM' });
    await expect(el.toContainText('USER @ EXAMPLE.COM')).rejects.toThrow(/does not contain text/);
  });

  it('passes with swap substitution', async () => {
    const el = makeElement({ value: 'USER Q EXAMPLE.COM' });
    await expect(
      el.toContainText('USER @ EXAMPLE.COM', { swaps: { '@': 'Q' } }),
    ).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Enabled metadata is separate from variant identity and checkbox value.
// ---------------------------------------------------------------------------

describe('toBeEnabled / toBeDisabled', () => {
  it.each(['loading', 'locked'])('accepts %s as disabled', async variant => {
    const el = makeElement({ variant, enabled: false, value: 'checked' });
    await el.toBeDisabled();
    await el.not.toBeEnabled();
    await el.toBeChecked();
    await expect(el.toBeEnabled()).rejects.toThrow(/enabled=false/);
    await expect(el.not.toBeDisabled()).rejects.toThrow(/enabled=false/);
  });

  it('accepts a declared ready state while the checkbox is unchecked', async () => {
    const el = makeElement({ variant: 'ready', enabled: true, value: 'unchecked' });
    await el.toBeEnabled();
    await el.not.toBeDisabled();
    await el.toBeUnchecked();
    await expect(el.toBeDisabled()).rejects.toThrow(/enabled=true/);
    await expect(el.not.toBeEnabled()).rejects.toThrow(/enabled=true/);
  });

  it.each(['enabled', 'disabled', 'pending', undefined])('does not infer availability from %s', async variant => {
    const el = makeElement({ variant });
    const reason = variant ? /no enabled flag/ : /No confirmed variant/;
    await expect(el.toBeEnabled()).rejects.toThrow(reason);
    await expect(el.toBeDisabled()).rejects.toThrow(reason);
    await expect(el.not.toBeDisabled()).rejects.toThrow(reason);
    await expect(el.not.toBeEnabled()).rejects.toThrow(reason);
    if (variant) await el.toHaveVariant(variant);
  });

  it('retries an unknown state until it finds a confirmed flag', async () => {
    const el = makeElement({}, makeLiveScreen([
      { variantRejection: 'Ambiguous variants' }, { variant: 'ready', enabled: true },
    ]));
    await el.toBeEnabled({ timeout: 1000 });
    expect(el.info().enabled).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// .not — NegatedScreenElement
// ---------------------------------------------------------------------------

describe('.not getter', () => {
  it('returns a NegatedScreenElement', () => {
    const el = makeElement({});
    expect(el.not).toBeInstanceOf(NegatedScreenElement);
  });
});

describe('.not assertions — simple inverses', () => {
  it('not.toBeFilled passes when element is empty', async () => {
    const el = makeElement({ isEmpty: true });
    await expect(el.not.toBeFilled()).resolves.toBeUndefined();
  });

  it('not.toBeFilled throws when element is filled', async () => {
    const el = makeElement({ isEmpty: false });
    await expect(el.not.toBeFilled()).rejects.toThrow(/is not empty/);
  });

  it('not.toBeEmpty passes when element is filled', async () => {
    const el = makeElement({ isEmpty: false });
    await expect(el.not.toBeEmpty()).resolves.toBeUndefined();
  });

  it('not.toBeEmpty throws when element is empty', async () => {
    const el = makeElement({ isEmpty: true });
    await expect(el.not.toBeEmpty()).rejects.toThrow(/is not filled/);
  });

  it('not.toBeChecked passes when unchecked', async () => {
    const el = makeElement({ value: 'unchecked' });
    await expect(el.not.toBeChecked()).resolves.toBeUndefined();
  });

  it('not.toBeChecked throws when checked', async () => {
    const el = makeElement({ value: 'checked' });
    await expect(el.not.toBeChecked()).rejects.toThrow(/is still checked/);
  });

  it('indeterminate excludes both binary states', async () => {
    const el = makeElement({ value: 'indeterminate' });
    await el.not.toBeChecked();
    await el.not.toBeUnchecked();
    await expect(el.toBeChecked()).rejects.toThrow();
    await expect(el.toBeUnchecked()).rejects.toThrow();
  });

  it.each(['', 'unreadable', 'unknown'])('an unrecognized value %j cannot exclude either state', async value => {
    const el = makeElement({ value });
    await expect(el.not.toBeChecked()).rejects.toThrow();
    await expect(el.not.toBeUnchecked()).rejects.toThrow();
  });

  it('not.toBeUnchecked passes when checked', async () => {
    const el = makeElement({ value: 'checked' });
    await expect(el.not.toBeUnchecked()).resolves.toBeUndefined();
  });

});

describe('.not.toHaveVariant', () => {
  it('passes when variant differs from expected', async () => {
    const el = makeElement({ variant: 'enabled' });
    await expect(el.not.toHaveVariant('disabled')).resolves.toBeUndefined();
  });

  it('throws when variant matches expected', async () => {
    const el = makeElement({ variant: 'disabled' });
    await expect(el.not.toHaveVariant('disabled')).rejects.toThrow(/still has variant/);
  });

  it('retries until variant changes', async () => {
    vi.useFakeTimers();
    const live = makeLiveScreen([
      { variant: 'disabled' },  // first check: still matches — should retry
      { variant: 'enabled' },   // after retry: different — passes
    ]);
    const el = makeElement({ variant: 'disabled' }, live);
    const p = el.not.toHaveVariant('disabled', { timeout: 1_000 });
    await vi.runAllTimersAsync();
    await expect(p).resolves.toBeUndefined();
    vi.useRealTimers();
  });
});

describe('.not.toContainText', () => {
  it('passes when actual does not contain expected', async () => {
    const el = makeElement({ value: 'HELLO WORLD' });
    await expect(el.not.toContainText('FOO')).resolves.toBeUndefined();
  });

  it('throws when actual contains expected', async () => {
    const el = makeElement({ value: 'HELLO WORLD' });
    await expect(el.not.toContainText('HELLO')).rejects.toThrow(/still contains/);
  });
});

describe('variant polling', () => {
  afterEach(() => vi.useRealTimers());

  it('starts immediately, waits after each completed read and resets to the default next time', async () => {
    vi.useFakeTimers();
    const live = makeLiveScreen([{ variant: 'ready' }, { variant: 'loading' }]);
    const read = live.ensureFresh.bind(live);
    const starts: number[] = [];
    const start = Date.now();
    live.ensureFresh = async () => {
      starts.push(Date.now() - start);
      await new Promise(resolve => setTimeout(resolve, 25));
      await read();
    };
    const save = makeElement({}, live);
    const positive = save.toHaveVariant(['loading', 'locked'], { timeout: 200, pollInterval: 40 });
    await vi.runAllTimersAsync();
    await positive;
    expect(starts).toEqual([0, 65]);
    const negative = expect(save.not.toHaveVariant('loading', { timeout: 200 })).rejects.toThrow(/still has/);
    await vi.runAllTimersAsync();
    await negative;
    expect(starts).toEqual([0, 65, 90, 265]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('caps the last pause at the deadline and reports the last confirmed state', async () => {
    vi.useFakeTimers();
    const live = makeLiveScreen([{ variant: 'loading' }, { variant: 'locked' }]);
    const read = vi.spyOn(live, 'ensureFresh');
    const start = Date.now();
    const pending = expect(makeElement({}, live).not.toHaveVariant(['loading', 'locked'],
      { timeout: 65, pollInterval: 40 })).rejects.toThrow(/still has variant "locked"/);
    await vi.runAllTimersAsync();
    await pending;
    expect(Date.now() - start).toBe(65);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('does not retry a zero timeout or a failed capture', async () => {
    const live = makeLiveScreen([{ variant: 'ready' }]);
    const read = vi.spyOn(live, 'ensureFresh');
    const save = makeElement({}, live);
    await expect(save.toHaveVariant('loading', { timeout: 0, pollInterval: 40 })).rejects.toThrow(/ready/);
    read.mockRejectedValueOnce(new Error('Page closed'));
    await expect(save.toHaveVariant('loading', { timeout: 500, pollInterval: 40 })).rejects.toThrow(/Page closed/);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('cancels a pending pause when the page closes and removes old listeners', async () => {
    vi.useFakeTimers();
    const page = Object.assign(new EventEmitter(), { isClosed: () => false });
    const live = makeLiveScreen([{ variant: 'ready' }]);
    const read = vi.spyOn(live, 'ensureFresh');
    const save = new ScreenElement({ name: 'save', value: '', isEmpty: true, location: zeroRect },
      page as unknown as Page, live);
    const pending = expect(save.toHaveVariant('loading', { timeout: 5000, pollInterval: 400 }))
      .rejects.toThrow(/Page closed/);
    await vi.advanceTimersByTimeAsync(450);
    expect(page.listenerCount('close')).toBe(1);
    page.emit('close');
    await pending;
    expect(page.listenerCount('close')).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([0, -1, 0.5, NaN, Infinity, 2 ** 31])('rejects interval %s before capture', async pollInterval => {
    const live = makeLiveScreen([{ variant: 'ready' }]);
    const read = vi.spyOn(live, 'ensureFresh');
    await expect(makeElement({}, live).toHaveVariant('ready', { pollInterval })).rejects.toThrow(/pollInterval/);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('one assertion for several variants', () => {
  afterEach(() => vi.useRealTimers());

  it('uses one observation per attempt and accepts the second state', async () => {
    vi.useFakeTimers();
    const live = makeLiveScreen([{ variant: 'ready' }, { variant: 'locked' }]);
    const captures = vi.spyOn(live, 'ensureFresh');
    const save = makeElement({}, live);
    const names = ['loading', 'locked'];
    const pending = save.toHaveVariant(names, { timeout: 300 });
    names.pop();
    await vi.runAllTimersAsync();
    await pending;
    expect(captures).toHaveBeenCalledTimes(2);
    expect(save.variant()).toBe('locked');
  });

  it('charges the first observation to one deadline, regardless of the list length', async () => {
    vi.useFakeTimers();
    const live = makeLiveScreen([{ variant: 'ready' }]);
    const capture = vi.spyOn(live, 'ensureFresh').mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 60));
    });
    const start = Date.now();
    const pending = expect(makeElement({}, live).toHaveVariant(['loading', 'locked', 'disabled'], { timeout: 310 }))
      .rejects.toThrow(/loading.*locked.*disabled.*ready/);
    await vi.runAllTimersAsync();
    await pending;
    expect(Date.now() - start).toBe(310);
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it('requires a known state outside the entire excluded set', async () => {
    const names = ['loading', 'locked'] as const;
    await makeElement({ variant: 'ready' }).not.toHaveVariant(names);
    await expect(makeElement({ variant: 'locked' }).not.toHaveVariant(names)).rejects.toThrow(/still has variant "locked"/);
    for (const result of [{}, { variantRejection: 'Ambiguous variants' }, { variantRejection: 'Weak variant match' }]) {
      await expect(makeElement(result).toHaveVariant(names)).rejects.toThrow(/loading.*locked/);
      await expect(makeElement(result).not.toHaveVariant(names)).rejects.toThrow(/cannot exclude/);
    }
  });

  it('rejects invalid inputs before taking a screenshot', async () => {
    const live = makeLiveScreen([{ variant: 'ready' }]);
    const captures = vi.spyOn(live, 'ensureFresh');
    const save = makeElement({}, live);
    for (const value of ['', [], ['ready', ' '], Array<string>(2), [null] as unknown as string[]]) {
      await expect(save.toHaveVariant(value)).rejects.toThrow(/non-empty/);
      await expect(save.not.toHaveVariant(value)).rejects.toThrow(/non-empty/);
    }
    expect(captures).not.toHaveBeenCalled();
  });
});
