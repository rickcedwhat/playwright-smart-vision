import { attachOcrImage } from './ocr-step.js';
import type { ElementResult } from './types.js';

export const readCrops = Symbol('readCrops');

// A composite can mix live and changed-ink reads. Only a live input can
// illustrate this assertion. Prefer a readable part over an empty one.
function livePart(parts: ElementResult[]): ElementResult | undefined {
  let empty: ElementResult | undefined;
  for (const part of parts) {
    if (part.valueState === 'unavailable' || !part.traceName?.startsWith('ocr-live:')) continue;
    if (part.value.trim()) return part;
    empty ??= part;
  }
  return empty;
}

/** One assertion owns one crop. Never infer text from a location-only observation. */
export class ReadRetryEvidence {
  private readonly started = Date.now();
  private attempts = 0;
  private earlier?: {
    label: string;
    attempt: number;
    elapsed: number;
    failure: string;
    detail: string;
    image: Buffer | undefined;
    readable: boolean;
  };

  constructor(private readonly label: string, private readonly allowCrops: boolean) {}

  beginAttempt(): void {
    this.attempts++;
  }

  remember(result: ElementResult, failure: string): void {
    if (this.earlier?.readable) return;
    const input = result.parts?.length ? livePart(result.parts) : result;
    if (!input || (!input.ocrRead && !input.traceName?.startsWith('ocr-live:'))) return;
    const readable = Boolean(input.value.trim());
    if (this.earlier && !readable) return;
    const part = input !== result;
    const detail = part ? ` Part "${input.name}" read ${JSON.stringify(input.value)}.` : '';
    this.earlier = {
      label: part ? `${this.label}.${input.name}` : this.label,
      attempt: this.attempts, elapsed: Date.now() - this.started,
      failure, detail, image: this.allowCrops ? input.traceImage : undefined, readable,
    };
  }

  async describe(last: string): Promise<string> {
    const read = this.earlier;
    if (!read || read.attempt === this.attempts || read.failure === last) return last;
    const elapsed = Date.now() - this.started;
    const name = read.label + ' OCR input (attempt ' + read.attempt + ')';
    const attached = read.image && await attachOcrImage(name, read.image);
    const note = read.detail || read.readable ? read.failure + read.detail : 'No readable text. ' + read.failure;
    return last + '\nFinal observation: attempt ' + this.attempts + ' (+' + elapsed + ' ms).' +
      '\nEarlier observation: attempt ' + read.attempt + ' (+' + read.elapsed + ' ms). ' + note +
      (attached ? '\nAttachment: ' + name : '');
  }
}
