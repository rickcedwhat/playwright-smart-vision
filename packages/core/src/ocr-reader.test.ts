import type { OcrStrategy } from './utils/ocr.js';
import { expect, test, vi } from 'vitest';
import { ReaderScope, type OcrReader } from './ocr-reader.js';
import { ValueReadConfigurationError } from './types.js';

const image = Buffer.from('crop');
const provider = (create: OcrReader['create']): OcrReader => ({
  name: 'example',
  languages: ['eng'],
  create,
});

test('sessions are lazy, isolated and disposed exactly once', async () => {
  const closed = vi.fn();
  const create = vi.fn(() => {
    let calls = 0;
    return { read: () => String(++calls), dispose: closed };
  });
  const reader = provider(create);
  const a = new ReaderScope(reader),
    b = new ReaderScope(reader);
  expect(create).not.toHaveBeenCalled();
  expect(await Promise.all([a.read(image, 'eng'), b.read(image, 'eng')])).toEqual(['1', '1']);
  await a.dispose();
  await a.dispose();
  await expect(a.read(image, 'eng')).rejects.toThrow('closed');
  expect(await b.read(image, 'eng')).toBe('2');
  await b.dispose();
  expect(closed).toHaveBeenCalledTimes(2);
});

test('unsupported constraints are never silently ignored', async () => {
  const create = vi.fn(() => ({ read: () => 'value' }));
  await expect(new ReaderScope(provider(create)).read(image, 'fra')).rejects.toThrow(/example.*fra/);
  await expect(new ReaderScope(provider(create)).read(image, 'eng', '012')).rejects.toThrow(
    /example.*charset/,
  );
  expect(create).not.toHaveBeenCalled();
  expect(
    await new ReaderScope({ ...provider(() => ({ read: (r) => r.charset! })), supportsCharset: true }).read(
      image,
      'eng',
      '012',
    ),
  ).toBe('012');
});

test('reader failures propagate without retry and clean up', async () => {
  const dispose = vi.fn();
  const reader = new ReaderScope(
    provider(() => ({
      read() {
        throw new Error('not installed');
      },
      dispose,
    })),
  );
  await expect(reader.read(image, 'eng')).rejects.toThrow(/example.*not installed/);
  expect(dispose).toHaveBeenCalledOnce();
});

test('a hung read is cancelled and cleanup is bounded', async () => {
  const abort = vi.fn(),
    dispose = vi.fn(() => new Promise<void>(() => {}));
  const reader = new ReaderScope({
    ...provider(() => ({
      read({ signal }) {
        signal.addEventListener('abort', abort);
        return new Promise<string>(() => {});
      },
      dispose,
    })),
    timeoutMs: 15,
  });
  await expect(reader.read(image, 'eng')).rejects.toThrow(ValueReadConfigurationError);
  expect(abort).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledOnce();
});

vi.mock('tesseract.js', () => ({ createWorker: vi.fn() }));

test('shutdown drains a pending language switch without starting a replacement worker', async () => {
  const { createWorker } = await import('tesseract.js');
  const { cleanupOCR, getOCRUtil, getOcrStrategy, setOcrStrategy } = await import('./utils/ocr.js');
  const terminate = vi.fn();
  vi.mocked(createWorker).mockClear().mockImplementation(async () => ({ terminate }) as any);
  await getOCRUtil();
  setOcrStrategy({ language: 'fra' });
  await cleanupOCR({ resetStrategy: true });
  expect(getOcrStrategy()).toBeUndefined();
  expect(vi.mocked(createWorker).mock.calls.map(([language]) => language)).toEqual(['eng', 'fra']);
  expect(terminate).toHaveBeenCalledTimes(2);
});

test('init binds readers using the effective language after merging OCR options', async () => {
  const { init, release } = await import('./screen.js');
  const { createWorker } = await import('tesseract.js');
  vi.mocked(createWorker).mockResolvedValue({ terminate: vi.fn() } as unknown as import('tesseract.js').Worker);
  const { FieldExtractor } = await import('./field-extractor.js');
  const page = { context: () => ({ grantPermissions: vi.fn() }) } as unknown as import('@playwright/test').Page;
  const reader = { ...provider(() => ({ read: () => '' })), languages: ['eng', 'fra'] };
  const setup = (ocr: OcrStrategy) => init({ page, strategies: { ocr } });
  const languages = () => vi.mocked(FieldExtractor).mock.calls.map(([, , , language]) => language);
  try {
    await setup({ language: 'fra', reader });
    await setup({});
    expect(languages()).toEqual(['fra']);
    // JavaScript callers can explicitly clear a previously configured language.
    const reset: OcrStrategy = {};
    Reflect.set(reset, 'language', undefined);
    await setup(reset);
    expect(languages()).toEqual(['fra', 'eng']);
    await setup({ language: 'eng' });
    expect(vi.mocked(FieldExtractor).mock.calls[1]?.[2]).toBe(reader);
    expect(languages()).toEqual(['fra', 'eng']);
  } finally {
    await release();
  }
});

vi.mock('./field-extractor.js', () => ({
  FieldExtractor: vi.fn(() => ({ dispose: vi.fn() })),
}));
vi.mock('./utils/vision.js', () => ({ ensureCvReady: vi.fn() }));
