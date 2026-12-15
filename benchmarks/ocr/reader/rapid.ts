// Optional consumer example. No Python or model dependency in PSV.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { OcrReader } from '@rickcedwhat/playwright-smart-vision';

export const rapid: OcrReader = {
  name: 'RapidOCR',
  languages: ['eng'],
  create() {
    const script = fileURLToPath(new URL('./rapid.py', import.meta.url));
    const child = spawn(process.env.PSV_RAPID_PYTHON ?? 'python3', ['-u', script], {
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
      async read({ image, signal }) {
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
  },
};
