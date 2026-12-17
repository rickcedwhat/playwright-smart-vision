import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { configure } from '../src/configure.js';

async function draw(page: Page, color: string) {
  await page.evaluate((fill) => {
    const canvas = document.querySelector('canvas')!;
    const context = canvas.getContext('2d')!;
    context.fillStyle = fill;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }, color);
}

async function decode(page: Page, encoded: Buffer) {
  return page.evaluate(async (base64) => {
    const video = document.createElement('video');
    video.muted = true;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d')!;
    const sample = () => {
      context.drawImage(video, 0, 0, 1, 1);
      const pixels = context.getImageData(0, 0, 1, 1).data;
      return ['red', 'green', 'blue'][pixels[0]! > 180 ? 0 : pixels[1]! > 180 ? 1 : pixels[2]! > 180 ? 2 : -1] ?? 'unknown';
    };
    const frames: Array<{ color: string; atMs: number }> = [];
    const playback = new Promise<void>((resolve, reject) => {
      video.addEventListener('ended', () => resolve(), { once: true });
      video.addEventListener('error', () => reject(new Error(video.error?.message)), { once: true });
    });
    let callback: number;
    const onFrame: VideoFrameRequestCallback = (_, frame) => {
      const color = sample();
      if (frames.at(-1)?.color !== color) frames.push({ color, atMs: frame.mediaTime * 1000 });
      callback = video.requestVideoFrameCallback(onFrame);
    };

    document.body.append(video);
    video.src = 'data:video/webm;base64,' + base64;
    callback = video.requestVideoFrameCallback(onFrame);
    try {
      await Promise.all([video.play(), playback]);
      return { frames, last: sample(), elapsedMs: Math.round(video.currentTime * 1000) };
    } finally {
      video.cancelVideoFrameCallback(callback);
      video.remove();
    }
  }, encoded.toString('base64'));
}

for (const scenario of ['static', 'delayed-redraw', 'dropped-stop-frame'] as const) {
  test(`canvas recorder preserves the first and last frames (${scenario})`, async ({ page }, info) => {
    await fs.mkdir(info.outputPath('screens'), { recursive: true });
    await page.goto('about:blank');
    await page.setContent('<canvas width="320" height="180"></canvas>');
    await draw(page, '#ff0000');
    if (scenario === 'dropped-stop-frame') {
      // Model a capture sink that misses the first blue publication. All other
      // draws still go through Chromium's real capture stream and encoder.
      await page.evaluate(() => {
        const capture = HTMLCanvasElement.prototype.captureStream;
        HTMLCanvasElement.prototype.captureStream = function (fps) {
          const sink = document.createElement('canvas');
          sink.width = this.width;
          sink.height = this.height;
          const output = sink.getContext('2d')!;
          output.drawImage(this, 0, 0);
          const input = this.getContext('2d')!;
          const drawImage = input.drawImage;
          let dropped = false;
          input.drawImage = function (...args) {
            Reflect.apply(drawImage, input, args);
            if (!dropped && input.getImageData(0, 0, 1, 1).data[2] === 255) {
              dropped = true;
              document.body.dataset.dropped = 'blue';
              return;
            }
            output.drawImage(input.canvas, 0, 0);
          } as typeof drawImage;
          return capture.call(sink, fps);
        };
      });
    }
    await configure({ storage: { root: info.outputPath('screens') }, devtools: true, page });

    await page.locator('#__ocr-fab').hover();
    await page.locator('#__ocr-fab-record').click();
    await expect(page.locator('#__ocr-fab')).toHaveClass(/recording/);
    await page.waitForTimeout(450);
    if (scenario !== 'static') {
      await draw(page, '#00ff00');
      await page.waitForTimeout(350);
      // Stop immediately after changing the canvas. Later app draws are not
      // used in the video while the last recording frame is being flushed.
      await page.evaluate(() => {
        const canvas = document.querySelector('canvas')!;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#0000ff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
    } else {
      await page.keyboard.press('Escape');
    }
    if (scenario !== 'static') await draw(page, '#ff0000');

    await expect(page.locator('#__ocr-toast')).toContainText('Saved:');
    const recordings = info.outputPath('recordings');
    const dirs = await fs.readdir(recordings);
    expect(dirs).toHaveLength(1);
    const dir = path.join(recordings, dirs[0]!);
    const metadata = JSON.parse(await fs.readFile(path.join(dir, 'metadata.json'), 'utf8'));
    expect(metadata.file).toBe('recording.webm');
    const video = await decode(page, await fs.readFile(path.join(dir, metadata.file)));
    expect(video.frames[0]?.color).toBe('red');
    if (scenario !== 'static') {
      const firstChange = video.frames.find(({ color }) => color === 'green');
      expect(firstChange?.atMs).toBeGreaterThan(350);
    }
    if (scenario === 'dropped-stop-frame') {
      await expect(page.locator('body')).toHaveAttribute('data-dropped', 'blue');
    }
    expect(video.last).toBe(scenario === 'static' ? 'red' : 'blue');
    expect(video.elapsedMs).toBeGreaterThan(scenario === 'static' ? 350 : 700);
    expect(Math.abs(video.elapsedMs - metadata.duration)).toBeLessThan(200);
  });
}

test('canvas recorder keeps the direct stream for default WebGL buffers', async ({ page }, info) => {
  await fs.mkdir(info.outputPath('screens'), { recursive: true });
  await page.goto('about:blank');
  await page.setContent('<canvas width="320" height="180"></canvas>');
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas')!;
    const gl = canvas.getContext('webgl');
    if (!gl || gl.getContextAttributes()?.preserveDrawingBuffer !== false) {
      throw new Error('Expected a WebGL context with the default drawing buffer behavior');
    }
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    // Reading the source outside its render task is undefined. Reject such reads
    // so this regression is deterministic even on a browser that returns pixels.
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, source, ...args) {
      if (source === canvas) throw new Error('The recorder must not copy the WebGL canvas');
      return Reflect.apply(drawImage, this, [source, ...args]);
    } as typeof drawImage;
  });
  await configure({ storage: { root: info.outputPath('screens') }, devtools: true, page });
  await page.locator('#__ocr-fab').hover();
  await page.locator('#__ocr-fab-record').click();
  await expect(page.locator('#__ocr-fab')).toHaveClass(/recording/);

  // Each draw happens once in its own render task. The second gives playback
  // a timestamp interval in which to display the first encoded frame.
  for (const blue of [0, 1]) {
    await page.evaluate((blueChannel) => new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        const gl = document.querySelector('canvas')!.getContext('webgl')!;
        gl.clearColor(0, 1 - blueChannel, blueChannel, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        requestAnimationFrame(() => resolve());
      });
    }), blue);
    await page.waitForTimeout(200);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('#__ocr-toast')).toContainText('Saved:');

  const recordings = info.outputPath('recordings');
  const [directory] = await fs.readdir(recordings);
  const video = await decode(page, await fs.readFile(path.join(recordings, directory!, 'recording.webm')));
  expect(video.frames.map(({ color }) => color)).toContain('green');
  expect(video.last).toBe('blue');
});
