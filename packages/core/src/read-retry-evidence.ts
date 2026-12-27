import { attachOcrImage } from './ocr-step.js';
import type { ElementResult } from './types.js';

export const readCrops = Symbol('readCrops');

/** One assertion owns one crop. Never infer text from a location-only observation. */
export class ReadRetryEvidence {
  private readonly started = Date.now();
  private attempts = 0;
  private earlier?: { attempt: number; elapsed: number; failure: string; image: Buffer | undefined; readable: boolean };

  constructor(private readonly label: string, private readonly allowCrops: boolean) {}

  beginAttempt(): void {
    this.attempts++;
  }

  remember(result: ElementResult, failure: string): void {
    if (this.earlier?.readable) return;
    if (!result.ocrRead && !result.traceName?.startsWith('ocr-live:')) return;
    const readable = Boolean(result.value.trim());
    if (this.earlier && !readable) return;
    this.earlier = {
      attempt: this.attempts, elapsed: Date.now() - this.started, failure,
      image: this.allowCrops ? result.traceImage : undefined, readable,
    };
  }

  async describe(last: string): Promise<string> {
    const read = this.earlier;
    if (!read || read.attempt === this.attempts || read.failure === last) return last;
    const elapsed = Date.now() - this.started;
    const name = this.label + ' OCR input (attempt ' + read.attempt + ')';
    const attached = read.image && await attachOcrImage(name, read.image);
    const note = read.readable ? read.failure : 'No readable text. ' + read.failure;
    return last + '\nFinal observation: attempt ' + this.attempts + ' (+' + elapsed + ' ms).' +
      '\nEarlier observation: attempt ' + read.attempt + ' (+' + read.elapsed + ' ms). ' + note +
      (attached ? '\nAttachment: ' + name : '');
  }
}
