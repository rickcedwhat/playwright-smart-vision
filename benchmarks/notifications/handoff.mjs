// Fixture plumbing only. The scheduler never sees the frames or the paint clock.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { watchSurfaces } from './surfaces.mjs';

export const replayModes = ['webgl', 'video', 'tainted'];

export async function saveInputs(output, frames, observations) {
  for (const [index, { bytes }] of frames.entries()) {
    const name = createHash('sha256').update(bytes).digest('hex') + '.png';
    await fs.writeFile(path.join(output, name), bytes);
    observations[index].image = name;
  }
}

export async function replay(page, output, mode) {
  // Different origins without external network traffic. The tainted bitmap
  // must be rejected by captureStream, but still appear in page screenshots.
  await page.route('http://fixture.test/', route => route.fulfill({
    contentType: 'text/html', body: '<body style="margin:0"><canvas width="1200" height="800"></canvas>',
  }));
  const origin = mode === 'tainted' ? 'http://images.test' : 'http://fixture.test';
  for (const name of ['before', 'saved']) {
    await page.route(origin + '/' + name, route => route.fulfill({
      path: path.join(output, name + '.png'), contentType: 'image/png',
    }));
  }
  await page.goto('http://fixture.test/');
  await page.evaluate(async ({ mode, origin }) => {
    const canvas = document.querySelector('canvas');
    const { width, height } = canvas;
    const gl = mode === 'webgl' && canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false });
    if (mode === 'webgl' && !gl) throw Error('WebGL2 unavailable');
    const ctx = gl ? null : canvas.getContext('2d');
    const frames = [];
    for (const name of ['before', 'saved']) {
      const image = new Image();
      image.src = origin + '/' + name;
      await image.decode();
      if (mode === 'video') {
        // Decode each reference through a real MediaStream video. This isolates
        // the receiving canvas from transport latency and network variability.
        const source = document.createElement('canvas');
        Object.assign(source, { width, height });
        const video = document.createElement('video');
        video.muted = true;
        video.srcObject = source.captureStream();
        const ready = video.play();
        source.getContext('2d').drawImage(image, 0, 0);
        let timer;
        try {
          await Promise.race([ready, new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('No video frame')), 3000);
          })]);
        } finally { clearTimeout(timer); }
        frames.push(video);
      } else frames.push(image);
    }
    if (gl) {
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, gl.createFramebuffer());
    }
    function paint(visible) {
      const frame = frames[Number(visible)];
      if (gl) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
        gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D,
          gl.getParameter(gl.TEXTURE_BINDING_2D), 0);
        gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL replay failed');
      } else ctx.drawImage(frame, 0, 0);
      window.paints.push({ visible, time: performance.now() });
    }
    window.calibrate = paint;
    window.onclick = () => {
      paint(true);
      setTimeout(() => paint(false), window.duration);
    };
    paint(false);
    if (mode === 'tainted') {
      try { canvas.toDataURL(); throw Error('Expected an origin-unclean canvas'); }
      catch (error) { if (error.name !== 'SecurityError') throw error; }
    }
    if (mode === 'video') window.addEventListener('pagehide', () => {
      for (const video of frames) video.srcObject.getTracks().forEach(track => track.stop());
    }, { once: true });
  }, { mode, origin });
}

// A background page in a headless engine can still be visible. Record the
// browser's state rather than granting coverage for simply opening a tab.
export async function lifecycle(browser) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.route('http://fixture.test/**', route => route.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' }));
    await page.goto('http://fixture.test/first');
    const subscriptions = await page.evaluate(watchSurfaces, { follow: true });
    await page.evaluate(() => {
      window.addEventListener('pagehide', () => {
        sessionStorage.setItem('cleanup', JSON.stringify(window.disposeSignal()));
      }, { once: true });
    });
    const other = await context.newPage();
    await other.bringToFront();
    const background = await page.evaluate(() => document.visibilityState);
    await page.goto('http://fixture.test/second');
    const cleanup = await page.evaluate(() => JSON.parse(sessionStorage.getItem('cleanup')));
    assert(cleanup?.ended && cleanup.stopped === subscriptions);
    const fresh = await page.evaluate(() => !window.waitForFrame && !window.disposeSignal);
    assert(fresh);
    return { background, subscriptions, cleanup, fresh };
  } finally { await context.close(); }
}
