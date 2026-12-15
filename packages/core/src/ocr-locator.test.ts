import { expect, test, vi } from 'vitest';
import { LocatorScope, type OcrLocator, type OcrLocatorSession } from './ocr-locator.js';

const image = Buffer.alloc(24);
image.writeUInt32BE(80, 16);
image.writeUInt32BE(50, 20);
const word = { text: 'Save', confidence: 98, x: 3, y: 2, width: 35, height: 15 };
const locator = (create: OcrLocator['create']): OcrLocator => ({
  name: 'test',
  granularity: 'word',
  languages: ['eng'],
  create,
});

test('sessions are lazy, serialized per scope and isolated between tests', async () => {
  const dispose = vi.fn();
  const create = vi.fn(() => {
    let count = 0;
    let busy = false;
    return {
      async locate() {
        expect(busy).toBe(false);
        busy = true;
        await Promise.resolve();
        busy = false;
        return [{ ...word, text: String(++count) }];
      },
      dispose,
    };
  });
  const provider = locator(create);
  const a = new LocatorScope(provider, 'eng'),
    b = new LocatorScope(provider, 'eng');
  expect(create).not.toHaveBeenCalled();
  const results = await Promise.all([a.words(image), a.words(image), b.words(image)]);
  expect(results.map((r) => r[0]?.text)).toEqual(['1', '2', '1']);
  await a.dispose();
  await a.dispose();
  await expect(a.words(image)).rejects.toThrow('closed');
  await b.dispose();
  expect(dispose).toHaveBeenCalledTimes(2);
});

test.each([
  { confidence: 101 },
  { x: -1 },
  { width: 99 },
  { height: Infinity },
  { y: NaN },
  { width: 0 },
  { text: 'Save changes' },
])('rejects invalid word output %o before matching', async (invalid) => {
  const dispose = vi.fn();
  const scope = new LocatorScope(
    locator(() => ({ locate: () => [{ ...word, ...invalid }], dispose })),
    'eng',
  );
  await expect(scope.words(image)).rejects.toThrow(/test.*invalid word/);
  expect(dispose).toHaveBeenCalledOnce();
});

test('unsupported granularity and language fail before starting a provider', async () => {
  const create = vi.fn(() => ({ locate: () => [] }));
  await expect(new LocatorScope(locator(create), 'fra').words(image)).rejects.toThrow('unsupported language');
  const line = { ...locator(create), granularity: 'line' } as unknown as OcrLocator;
  await expect(new LocatorScope(line, 'eng').words(image)).rejects.toThrow('word bounds required');
  expect(create).not.toHaveBeenCalled();
});

test('bounds a hung search by the remaining lookup budget and signals cancellation', async () => {
  const abort = vi.fn(),
    dispose = vi.fn();
  const locate: OcrLocatorSession['locate'] = ({ signal }) => {
    signal.addEventListener('abort', abort);
    return new Promise(() => {});
  };
  const scope = new LocatorScope(
    locator(() => ({ locate, dispose })),
    'eng',
  );
  await expect(scope.words(image, Date.now() + 50)).rejects.toThrow(/test.*timed out/);
  expect(abort).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledOnce();
});

test('a queued lookup can expire without invoking or closing the busy provider', async () => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const locate = vi.fn(async () => {
    await gate;
    return [word];
  });
  const scope = new LocatorScope(
    locator(() => ({ locate })),
    'eng',
  );
  const first = scope.words(image);
  await expect(scope.words(image, Date.now() + 50)).rejects.toThrow(/timed out/);
  finish();
  expect(await first).toEqual([word]);
  expect(await scope.words(image)).toEqual([word]);
  expect(locate).toHaveBeenCalledTimes(2);
  await scope.dispose();
});

test('an active timeout does not wait for cleanup, but teardown does', async () => {
  let finish!: () => void;
  const cleanup = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const scope = new LocatorScope(
    locator(() => ({
      locate: () => new Promise<never>(() => {}),
      dispose: () => cleanup,
    })),
    'eng',
  );
  try {
    await expect(scope.words(image, Date.now() + 50)).rejects.toThrow('timed out');
    const waiting = scope.dispose();
    expect(await Promise.race([waiting, Promise.resolve('pending')])).toBe('pending');
  } finally {
    finish();
    await scope.dispose();
  }
}, 1500);
