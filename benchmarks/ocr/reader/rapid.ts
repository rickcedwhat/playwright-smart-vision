// Optional consumer example. No Python or model dependency in PSV.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { OcrLocator, OcrReader, WordBox } from '@rickcedwhat/playwright-smart-vision';

function start<T>(mode: 'words' | 'field') {
  const script = fileURLToPath(new URL('./rapid.py', import.meta.url));
  const child = spawn(process.env.PSV_RAPID_PYTHON ?? 'python3', ['-u', script, mode], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: child.stdout });
  const answers = lines[Symbol.asyncIterator]();
  let error: Error | undefined;
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
  child.on('error', (err) => {
    error = err;
    lines.close();
  });
  child.stdin.on('error', (err) => {
    error = err;
    lines.close();
  });
  return {
    async request({ image, signal }: { image: Buffer; signal: AbortSignal }): Promise<T> {
      const stop = () => {
        child.kill();
      };
      signal.addEventListener('abort', stop, { once: true });
      try {
        if (error) throw error;
        child.stdin.write(image.toString('base64') + '\n');
        const answer = await answers.next();
        if (answer.done) throw error ?? new Error('RapidOCR exited before responding');
        return JSON.parse(answer.value);
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },
    async dispose() {
      lines.close();
      child.stdin.end();
      child.kill();
      await closed;
    },
  };
}

export const rapid: OcrReader = {
  name: 'RapidOCR',
  languages: ['eng'],
  create() {
    const session = start<string>('field');
    return { read: session.request, dispose: session.dispose };
  },
};

export const rapidLocator: OcrLocator = {
  name: 'RapidOCR',
  granularity: 'word',
  languages: ['eng'],
  create() {
    const session = start<WordBox[]>('words');
    return { locate: session.request, dispose: session.dispose };
  },
};
