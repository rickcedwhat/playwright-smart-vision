import { ValueReadConfigurationError } from './types.js';

/** One isolated field image. The expected assertion value is never supplied. */
export interface OcrReadRequest {
  /** PNG of the live grayscale crop or isolated changes, before Tesseract preprocessing. */
  image: Buffer;
  language: string;
  /** Explicitly configured character allowlist, when present. */
  charset?: string;
  signal: AbortSignal;
}

export interface OcrReaderSession {
  read(request: OcrReadRequest): Promise<string> | string;
  dispose?(): Promise<void> | void;
}

/** A reusable configuration. Each fixture, init scope or validateRead owns a lazy session. */
export interface OcrReader {
  name: string;
  languages: readonly string[];
  supportsCharset?: boolean;
  /** Limit per recognition or disposal, in ms. Default 5000. */
  timeoutMs?: number;
  create(): OcrReaderSession;
}

export class ReaderScope {
  private session?: OcrReaderSession;
  private closed = false;
  private readonly timeout: number;

  get name(): string {
    return this.reader.name;
  }

  constructor(private readonly reader: OcrReader) {
    this.timeout = reader.timeoutMs ?? 5000;
    if (!Number.isInteger(this.timeout) || this.timeout < 1 || this.timeout > 2147483647) {
      throw new ValueReadConfigurationError('OCR reader timeoutMs must be a positive 32-bit integer.');
    }
  }

  private async bounded<T>(operation: string, run: (signal: AbortSignal) => T | Promise<T>): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`timed out after ${this.timeout}ms`));
            controller.abort();
          }, this.timeout);
        }),
        run(controller.signal),
      ]);
    } catch (cause) {
      throw new ValueReadConfigurationError(
        `OCR reader "${this.reader.name}" ${operation}: ${String(cause)}`,
        { cause },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async read(image: Buffer, language: string, charset?: string): Promise<string> {
    if (this.closed) throw new ValueReadConfigurationError(`OCR reader "${this.reader.name}" is closed.`);
    try {
      return await this.bounded('read', async (signal) => {
        if (!this.reader.languages.includes(language)) throw new Error(`unsupported language "${language}"`);
        if (charset !== undefined && !this.reader.supportsCharset)
          throw new Error('unsupported explicit charset');
        this.session ??= this.reader.create();
        const raw = await this.session.read({
          image,
          language,
          signal,
          ...(charset !== undefined && { charset }),
        });
        if (typeof raw !== 'string') throw new Error('expected a string result');
        return raw;
      });
    } catch (error) {
      // Never send another crop to a failed or still-running session.
      await this.dispose().catch(() => {});
      throw error;
    }
  }

  async dispose(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.session?.dispose) await this.bounded('dispose', () => this.session!.dispose!());
  }
}
