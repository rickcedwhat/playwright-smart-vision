import type { WordBox } from './text-element.js';
import { withExtractorFrame } from './extractor-queue.js';
import { withOcrTimeout } from './ocr-timeout.js';

export interface OcrLocateRequest {
  /** Full Playwright screenshot PNG, in device pixels. */
  image: Buffer;
  language: string;
  signal: AbortSignal;
}

export interface OcrLocatorSession {
  /** One box per word, with recognition confidence on a 0–100 scale. */
  locate(request: OcrLocateRequest): readonly WordBox[] | Promise<readonly WordBox[]>;
  dispose?(): void | Promise<void>;
}

export interface OcrLocator {
  name: string;
  languages: readonly string[];
  granularity: 'word';
  timeoutMs?: number;
  create(): OcrLocatorSession;
}

/** Provider errors must never be retried as a missing or hidden label. */
export class LocatorError extends Error {}

function validateWords(words: readonly WordBox[], w: number, h: number): WordBox[] {
  if (!Array.isArray(words)) throw new Error('expected an array of words');
  return Array.from(words, ({ text, confidence, x, y, width, height }, index) => {
    if (
      typeof text !== 'string' ||
      !text.trim() ||
      /\s/u.test(text) ||
      ![x, y, width, height, confidence].every(Number.isFinite) ||
      confidence < 0 ||
      confidence > 100 ||
      x < 0 ||
      y < 0 ||
      width <= 0 ||
      height <= 0 ||
      x + width > w ||
      y + height > h
    ) {
      throw new Error(`invalid word, recognition confidence or screenshot bounds at index ${index}`);
    }
    return { text, confidence, x, y, width, height };
  });
}

export class LocatorScope {
  private session?: OcrLocatorSession;
  private cleanup?: Promise<void>;
  private readonly timeout: number;

  constructor(
    readonly provider: OcrLocator,
    readonly language: string,
  ) {
    this.timeout = provider.timeoutMs ?? 5000;
    if (!Number.isInteger(this.timeout) || this.timeout < 1 || this.timeout > 2147483647) {
      throw new LocatorError('OCR locator timeoutMs must be a positive 32-bit integer.');
    }
  }

  async words(image: Buffer, deadline?: number): Promise<WordBox[]> {
    const { provider, language } = this;
    const label = `OCR locator "${provider.name}"`;
    if (this.cleanup) throw new LocatorError(`${label} is closed.`);
    const remaining = deadline === undefined ? this.timeout : Math.min(this.timeout, deadline - Date.now());
    if (remaining <= 0) throw new LocatorError(`${label} lookup deadline reached.`);
    let active = false;
    try {
      // Include time waiting for another lookup, without cancelling that lookup.
      return await withOcrTimeout(remaining, (signal) =>
        withExtractorFrame(this, async () => {
          signal.throwIfAborted();
          if (this.cleanup) throw new Error('session closed');
          active = true;
          try {
            if (provider.granularity !== 'word') throw new Error('word bounds required');
            if (!provider.languages.includes(language)) throw new Error(`unsupported language "${language}"`);
            const w = image.readUInt32BE(16),
              h = image.readUInt32BE(20);
            this.session ??= provider.create();
            const words = await this.session.locate({ image, language, signal });
            return validateWords(words, w, h);
          } catch (cause) {
            void this.dispose().catch(() => {});
            throw cause;
          }
        }),
      );
    } catch (cause) {
      if (active) void this.dispose().catch(() => {});
      throw new LocatorError(`${label}: ${String(cause)}`, { cause });
    }
  }

  // Mark failed sessions closed immediately. Teardown waits for any pending
  // cleanup, without adding the disposal timeout to the lookup deadline.
  dispose(): Promise<void> {
    return (this.cleanup ??= this.closeSession());
  }

  private async closeSession(): Promise<void> {
    const session = this.session;
    if (session?.dispose) {
      try {
        await withOcrTimeout(this.timeout, () => session.dispose!());
      } catch (cause) {
        throw new LocatorError(`OCR locator "${this.provider.name}" dispose: ${String(cause)}`, { cause });
      }
    }
  }
}
