// Replay the same two Chromium captures on different surfaces. The test
// driver knows the layout. The frame observer below only knows about canvases.
export async function installReplay({ before, saved, mode }) {
  const load = async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    return image;
  };
  const [idle, visible] = await Promise.all([load(before), load(saved)]);
  const canvas = () => {
    const element = document.createElement('canvas');
    element.width = idle.width;
    element.height = idle.height;
    return element;
  };
  const base = canvas();
  const target = mode === 'overlay' ? visible : mode === 'second' ? canvas() : base;
  document.body.replaceChildren(base);
  if (target !== base) document.body.append(target);
  for (const element of document.body.children) element.style.cssText = 'position:fixed;inset:0';
  base.getContext('2d').drawImage(idle, 0, 0);
  if (mode === 'unsupported') base.captureStream = undefined;
  if (mode === 'blocked') base.captureStream = () => { throw new DOMException('Blocked', 'SecurityError'); };

  let active = target;
  window.paints = [];
  window.duration = 100;
  function paint(show) {
    if (mode === 'overlay') active.hidden = !show;
    else active.getContext('2d').drawImage(show ? visible : idle, 0, 0);
    window.paints.push({ visible: show, time: performance.now() });
  }
  window.calibrate = paint;
  paint(false);
  document.onclick = () => {
    if (mode === 'missing') return;
    if (mode === 'replaced') {
      const replacement = canvas();
      replacement.style.cssText = active.style.cssText;
      active.replaceWith(replacement);
      active = replacement;
    }
    paint(true);
    setTimeout(() => paint(false), window.duration);
  };
}

// Subscribe once per search. Don't write to a canvas to start the stream:
// an entirely idle canvas may stay silent until after the first screenshot.
export function watchSurfaces(firstOnly) {
  const sources = [];
  const playbackErrors = [];
  let pending = false, disposed = false, wake;
  const stop = source => {
    if (source.callback !== undefined) source.video.cancelVideoFrameCallback(source.callback);
    source.stream.getTracks().forEach(track => track.stop());
    source.video.srcObject = null;
  };
  window.disposeSignal = () => {
    disposed = true;
    wake?.('disposed');
    sources.forEach(stop);
    delete window.waitForFrame;
    delete window.disposeSignal;
    return {
      ended: sources.every(s => s.stream.getTracks().every(t => t.readyState === 'ended')),
      playbackErrors,
    };
  };
  window.waitForFrame = ms => new Promise(resolve => {
    const timer = setTimeout(() => wake('fallback'), ms);
    wake = reason => {
      clearTimeout(timer);
      pending = false;
      wake = undefined;
      resolve(reason);
    };
    if (pending) wake('frame');
  });
  const canvases = Array.from(document.querySelectorAll('canvas'));
  for (const canvas of firstOnly ? canvases.slice(0, 1) : canvases) {
    const video = document.createElement('video');
    if (!video.requestVideoFrameCallback || !canvas.captureStream) continue;
    let stream;
    try {
      stream = canvas.captureStream();
    } catch (error) {
      if (error.name === 'SecurityError' || error.name === 'NotSupportedError') continue;
      throw error;
    }
    const source = { stream, video };
    sources.push(source);
    video.srcObject = stream;
    video.muted = true;
    const next = () => {
      if (disposed) return;
      pending = true;
      wake?.('frame');
      source.callback = video.requestVideoFrameCallback(next);
    };
    source.callback = video.requestVideoFrameCallback(next);
    video.play().catch(error => {
      if (disposed) return; // Stopping an idle stream can abort pending playback.
      playbackErrors.push(error.message);
      stop(source);
    });
  }
  return sources.length;
}
