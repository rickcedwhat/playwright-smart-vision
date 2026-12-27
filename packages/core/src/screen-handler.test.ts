import * as steps from './ocr-step.js';
import { loadScreen } from './configure.js';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { addScreenHandler, removeScreenHandler, clearScreenHandlers, withTestScreenHandlers, runHandlers } from './screen-handler.js';
import { ScreenResult } from './screen-result.js';
import { ScreenElement } from './element.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeExtractor(confidence = 0.95) {
  return {
    loadForms: vi.fn().mockResolvedValue(undefined),
    locateOnScreenshot: vi.fn().mockResolvedValue({
      name: 'ok',
      value: '',
      location: { x: 10, y: 20, width: 80, height: 30 },
      confidence,
      isEmpty: true,
    }),
    extractElements: vi.fn().mockResolvedValue({
      elements: [{ name: 'ok', value: '', location: { x: 10, y: 20, width: 80, height: 30 }, isEmpty: false }],
      totalElements: 1,
      filledElements: 1,
      emptyElements: 0,
    }),
  };
}

function makeHost(extractor = makeExtractor()) {
  return {
    extractor,
    screen: {
      name: 'license-warning',
      blankScreenPath: '/tmp/blank.png',
      ready: 'ok',
      elementConfigs: [
        { name: 'ok', templatePath: '/tmp/ok.png' },
        { name: 'cancel', templatePath: '/tmp/cancel.png' },
      ],
    },
    shotDir: '/tmp/shots',
  };
}

function makePage() {
  return {
    screenshot: vi.fn().mockResolvedValue(Buffer.from('')),
    mouse: { click: vi.fn() },
  } as unknown as import('@playwright/test').Page;
}

// Stub loadScreen so handlers can be added without touching disk
vi.mock('./configure.js', () => ({
  loadScreen: vi.fn((name: string) => ({
    name,
    blankScreenPath: `/tmp/${name}/blank.png`,
    ready: 'ok',
    elementConfigs: [
      { name: 'ok', templatePath: `/tmp/${name}/ok.png` },
      { name: 'dismiss-btn', templatePath: `/tmp/${name}/dismiss-btn.png` },
    ],
  })),
}));

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('addScreenHandler / removeScreenHandler', () => {
  beforeEach(() => {
    clearScreenHandlers();
  });

  it('cleans up a failed test without forgetting existing handlers or restoring removed ones', async () => {
    const shared = vi.fn();
    const removed = vi.fn();
    const local = vi.fn();
    const target = 'license-warning.ok';
    const stop = addScreenHandler(target, removed, { noWaitAfter: true });
    addScreenHandler(target, shared, { noWaitAfter: true });
    await expect(withTestScreenHandlers(async () => {
      stop();
      addScreenHandler(target, local, { noWaitAfter: true });
      throw new Error('test failed');
    })).rejects.toThrow('test failed');
    await runHandlers('/tmp/shot.png', makeHost(), makePage());
    expect(shared).toHaveBeenCalledOnce();
    expect(removed).not.toHaveBeenCalled();
    expect(local).not.toHaveBeenCalled();
  });

  it('does not dispatch a pending match after its test scope ends', async () => {
    const fn = vi.fn();
    const extractor = makeExtractor();
    const located = extractor.locateOnScreenshot.getMockImplementation()!;
    let finish!: () => void;
    extractor.locateOnScreenshot.mockImplementationOnce(async () => {
      await new Promise<void>(resolve => { finish = resolve; });
      return located();
    });
    let pending!: Promise<boolean>;
    await withTestScreenHandlers(async () => {
      addScreenHandler('license-warning.ok', fn, { noWaitAfter: true });
      pending = runHandlers('/tmp/shot.png', makeHost(extractor), makePage());
    });
    finish();
    expect(await pending).toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });

  it('drops late OCR without releasing the next test’s active handler for the same screen', async () => {
    const old = vi.fn();
    const capture = () => runHandlers('/tmp/shot.png', makeHost(), makePage());
    let finish!: () => void;
    let started!: () => void;
    const reading = new Promise<void>(resolve => { started = resolve; });
    const fromShot = vi.spyOn(ScreenResult, 'fromShot').mockImplementationOnce(async () => {
      await new Promise<void>(resolve => { finish = resolve; started(); });
      return {} as ScreenResult;
    });
    try {
      let pending!: Promise<boolean>;
      await withTestScreenHandlers(async () => {
        addScreenHandler('license-warning', old, { noWaitAfter: true });
        pending = capture();
        await reading;
      });
      const current = vi.fn(async () => {
        finish();
        expect(await pending).toBe(false);
        expect(await capture()).toBe(false);
      });
      addScreenHandler('license-warning', current, { noWaitAfter: true });
      expect(await capture()).toBe(true);
      expect(current).toHaveBeenCalledOnce();
      expect(old).not.toHaveBeenCalled();
    } finally { fromShot.mockRestore(); }
  });

  it('returns a cleanup function that removes the handler', async () => {
    const fn = vi.fn();
    const cleanup = addScreenHandler('license-warning', fn);
    cleanup();
    const host = makeHost();
    await runHandlers('/tmp/shot.png', host, makePage());
    expect(fn).not.toHaveBeenCalled();
  });

  it('removeScreenHandler removes by target string', async () => {
    const fn = vi.fn();
    addScreenHandler('license-warning', fn);
    removeScreenHandler('license-warning');
    const host = makeHost();
    await runHandlers('/tmp/shot.png', host, makePage());
    expect(fn).not.toHaveBeenCalled();
  });

  it('multiple handlers for the same target are independently removable', async () => {
    const fn1 = vi.fn();
    const fn2 = vi.fn();
    const cleanup1 = addScreenHandler('license-warning', fn1, { noWaitAfter: true });
    addScreenHandler('license-warning', fn2, { noWaitAfter: true });
    cleanup1();
    const host = makeHost();
    await runHandlers('/tmp/shot.png', host, makePage());
    expect(fn1).not.toHaveBeenCalled();
    expect(fn2).toHaveBeenCalledOnce();
  });
});

describe('runHandlers — screen form', () => {
  beforeEach(() => {
    clearScreenHandlers();
  });

  it('fires when detection confidence is above threshold', async () => {
    const fn = vi.fn();
    addScreenHandler('license-warning', fn, { noWaitAfter: true });
    const host = makeHost(makeExtractor(0.95));
    await runHandlers('/tmp/shot.png', host, makePage());
    expect(fn).toHaveBeenCalledOnce();
  });

  it('does not fire when confidence is below threshold', async () => {
    const fn = vi.fn();
    addScreenHandler('license-warning', fn, { noWaitAfter: true });
    const host = makeHost(makeExtractor(0.3));
    await runHandlers('/tmp/shot.png', host, makePage());
    expect(fn).not.toHaveBeenCalled();
  });

  it('passes a ScreenResult to the callback', async () => {
    let received: unknown;
    addScreenHandler('license-warning', async (s) => { received = s; }, { noWaitAfter: true });
    const host = makeHost();
    await runHandlers('/tmp/shot.png', host, makePage());
    expect(received).toBeInstanceOf(ScreenResult);
  });

  it('respects times: 1 — fires once then removes itself', async () => {
    const fn = vi.fn();
    addScreenHandler('license-warning', fn, { times: 1, noWaitAfter: true });
    const host = makeHost();
    await runHandlers('/tmp/shot.png', host, makePage());
    await runHandlers('/tmp/shot.png', host, makePage());
    expect(fn).toHaveBeenCalledOnce();
  });

  it('fires up to times: 2', async () => {
    const fn = vi.fn();
    addScreenHandler('license-warning', fn, { times: 2, noWaitAfter: true });
    const host = makeHost();
    await runHandlers('/tmp/shot.png', host, makePage());
    await runHandlers('/tmp/shot.png', host, makePage());
    await runHandlers('/tmp/shot.png', host, makePage());
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('does not re-enter while the handler is active', async () => {
    const calls: string[] = [];
    addScreenHandler('license-warning', async () => {
      calls.push('enter');
      const host = makeHost();
      // simulate a nested runHandlers call (e.g. from a click inside the handler)
      await runHandlers('/tmp/shot.png', host, makePage());
      calls.push('exit');
    }, { noWaitAfter: true });
    const host = makeHost();
    await runHandlers('/tmp/shot.png', host, makePage());
    expect(calls).toEqual(['enter', 'exit']);
  });
});

describe('runHandlers — dotted element form', () => {
  beforeEach(() => {
    clearScreenHandlers();
  });

  it.each([false, true])('respects placementCrops=%s for a handler OCR mismatch', async placementCrops => {
    const host = { ...makeHost(), unhover: false, placementCrops };
    vi.mocked(loadScreen).mockReturnValueOnce({
      ...host.screen, elementConfigs: [{ name: 'ok', templatePath: '/tmp/ok.png', ocrSource: 'live' }],
    });
    const field = { name: 'ok', location: { x: 10, y: 20, width: 80, height: 30 }, isEmpty: false };
    const crop = Buffer.from('input');
    host.extractor.extractElements
      .mockResolvedValueOnce({ elements: [{ ...field, value: 'failed', traceName: 'ocr-live:ok', traceImage: crop }] })
      .mockResolvedValue({ elements: [{ ...field, value: '', valueState: 'unavailable', unavailableReason: 'anchor missing' }] });
    const attach = vi.spyOn(steps, 'attachOcrImage').mockResolvedValue(true);
    try {
      addScreenHandler('license-warning.ok', async (el: ScreenElement) => {
        await el.toHaveText('saved', { timeout: 150 });
      }, { noWaitAfter: true });
      await expect(runHandlers('/tmp/shot.png', host, makePage())).rejects.toThrow(/anchor missing[\s\S]*Actual: "failed"/);
      if (placementCrops) expect(attach).toHaveBeenCalledExactlyOnceWith('ok OCR input (attempt 1)', crop);
      else expect(attach).not.toHaveBeenCalled();
    } finally {
      attach.mockRestore();
    }
  });

  it('passes a ScreenElement to the callback', async () => {
    let received: unknown;
    addScreenHandler('license-warning.dismiss-btn', async (el) => { received = el; }, { noWaitAfter: true });
    const host = makeHost();
    await runHandlers('/tmp/shot.png', host, makePage());
    expect(received).toBeInstanceOf(ScreenElement);
  });

  it('fires when detection confidence is above threshold', async () => {
    const fn = vi.fn();
    addScreenHandler('license-warning.dismiss-btn', fn, { noWaitAfter: true });
    const host = makeHost(makeExtractor(0.9));
    await runHandlers('/tmp/shot.png', host, makePage());
    expect(fn).toHaveBeenCalledOnce();
  });

  it('does not fire when confidence is below threshold', async () => {
    const fn = vi.fn();
    addScreenHandler('license-warning.dismiss-btn', fn, { noWaitAfter: true });
    const host = makeHost(makeExtractor(0.2));
    await runHandlers('/tmp/shot.png', host, makePage());
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('noWaitAfter option', () => {
  beforeEach(() => {
    clearScreenHandlers();
  });

  it('skips the wait-until-gone poll when noWaitAfter is true', async () => {
    const fn = vi.fn();
    addScreenHandler('license-warning', fn, { noWaitAfter: true });
    const page = makePage();
    const host = makeHost();
    await runHandlers('/tmp/shot.png', host, page);
    expect(fn).toHaveBeenCalledOnce();
    // No page.screenshot call for the gone-poll (the mock extractor would keep returning high confidence)
    expect(page.screenshot).not.toHaveBeenCalled();
  });

  it('waits until gone when noWaitAfter is false — polls page.screenshot until low confidence', async () => {
    const fn = vi.fn();
    addScreenHandler('license-warning', fn); // noWaitAfter defaults to false
    const extractor = makeExtractor(0.95);
    // Detection returns high confidence; gone-poll returns low confidence on the first poll
    extractor.locateOnScreenshot
      .mockResolvedValueOnce({ name: 'ok', value: '', location: { x: 0, y: 0, width: 1, height: 1 }, confidence: 0.95, isEmpty: true }) // detection
      .mockResolvedValueOnce({ name: 'ok', value: '', location: { x: 0, y: 0, width: 1, height: 1 }, confidence: 0.1, isEmpty: true }); // gone-poll succeeds
    const host = makeHost(extractor);
    const page = makePage();
    await runHandlers('/tmp/shot.png', host, page);
    expect(fn).toHaveBeenCalledOnce();
    // page.screenshot should be called at least once for the gone-poll
    expect(page.screenshot).toHaveBeenCalled();
  });
});

it('forwards the active locator to a handler screen', async () => {
  const { LocatorScope } = await import('./ocr-locator.js');
  const locator = new LocatorScope({
    name: 'local', languages: ['eng'], granularity: 'word',
    create: () => ({ locate: () => [] }),
  }, 'eng');
  const fromShot = vi.spyOn(ScreenResult, 'fromShot');
  clearScreenHandlers();
  const remove = addScreenHandler('license-warning', async () => {}, { noWaitAfter: true });
  try {
    await runHandlers('/tmp/shot.png', { ...makeHost(), locator }, makePage());
    expect(fromShot.mock.calls[0]?.[2].locator).toBe(locator);
  } finally {
    remove();
    fromShot.mockRestore();
    await locator.dispose();
  }
});

describe('handler ownership and fresh evidence', () => {
  beforeEach(() => clearScreenHandlers());
  const target = 'license-warning.ok';
  it('rechecks the screen before spending a second one-shot registration', async () => {
    const page = makePage();
    const extractor = makeExtractor();
    const host = makeHost(extractor);
    const second = vi.fn();
    let visible = true;
    const locate = extractor.locateOnScreenshot.getMockImplementation()!;
    extractor.locateOnScreenshot.mockImplementation(async () => ({
      ...await locate(), confidence: visible ? 1 : 0,
    }));
    vi.mocked(page.screenshot).mockImplementation(async () => {
      visible = false;
      return Buffer.alloc(0);
    });
    addScreenHandler(target, async () => {}, { times: 1, noWaitAfter: true });
    addScreenHandler(target, second, { times: 1, noWaitAfter: true });
    await runHandlers('/tmp/shot.png', host, page);
    expect(page.screenshot).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
    visible = true;
    await runHandlers('/tmp/shot.png', host, page);
    expect(second).toHaveBeenCalledOnce();
  });

  it('keeps a running target claimed across teardown without polling the expired page', async () => {
    const page = makePage();
    const host = makeHost();
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const entered = new Promise<void>(resolve => { started = resolve; });
    let dispatch!: Promise<boolean>;
    const late = vi.fn();
    await withTestScreenHandlers(async () => {
      addScreenHandler(target, async () => {
        started();
        await gate;
        addScreenHandler(target, late, { noWaitAfter: true });
      });
      dispatch = runHandlers('/tmp/shot.png', host, page);
      await entered;
    });
    await withTestScreenHandlers(async () => {
      const next = vi.fn();
      addScreenHandler(target, next, { noWaitAfter: true });
      expect(await runHandlers('/tmp/shot.png', host, page)).toBe(false);
      release();
      await dispatch;
      expect(page.screenshot).not.toHaveBeenCalled();
      await runHandlers('/tmp/shot.png', host, page);
      expect(next).toHaveBeenCalledOnce();
      expect(late).not.toHaveBeenCalled();
    });
  });

  it('retains ownership and waits for disappearance after self-disposal', async () => {
    const page = makePage();
    const host = makeHost();
    const next = vi.fn();
    let nested: boolean | undefined;
    const dispose = addScreenHandler(target, async () => {
      dispose();
      addScreenHandler(target, next, { noWaitAfter: true });
      nested = await runHandlers('/tmp/shot.png', host, page);
      host.extractor.locateOnScreenshot.mockResolvedValueOnce({
        ...await makeExtractor(0).locateOnScreenshot(), confidence: 0,
      });
    });
    await runHandlers('/tmp/shot.png', host, page);
    expect(nested).toBe(false);
    expect(next).not.toHaveBeenCalled();
    expect(page.screenshot).toHaveBeenCalledOnce();
    await runHandlers('/tmp/shot.png', host, page);
    expect(next).toHaveBeenCalledOnce();
  });
});
