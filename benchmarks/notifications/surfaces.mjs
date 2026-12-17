// Replay the same two Chromium captures on different surfaces. The test
// driver knows the layout. The frame observer below only knows about canvases.
export async function installReplay({ before, saved, mode, shared = false }) {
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
    // Preserve the animated strip when the application and charts share a canvas.
    else if (shared) {
      const h = idle.height - 52;
      active.getContext('2d').drawImage(show ? visible : idle, 0, 52, idle.width, h, 0, 52, idle.width, h);
    } else active.getContext('2d').drawImage(show ? visible : idle, 0, 0);
    window.paints.push({ visible: show, time: performance.now() });
  }
  window.calibrate = paint;
  paint(false);
  document.onclick = () => {
    if (mode === 'missing') return;
    if (['replaced', 'delayed', 'emptySwap'].includes(mode)) {
      const replacement = canvas();
      replacement.style.cssText = active.style.cssText;
      active.replaceWith(replacement);
      active = replacement;
      if (mode !== 'replaced') {
        paint(false);
        if (mode === 'delayed') setTimeout(() => {
          paint(true);
          setTimeout(() => paint(false), window.duration);
        }, 60);
        return;
      }
    }
    paint(true);
    setTimeout(() => paint(false), window.duration);
  };
}

// By default subscribe once per search. Don't write to a canvas to start the stream:
// an entirely idle canvas may stay silent until after the first screenshot.
export function watchSurfaces({ firstOnly, follow, quietMs = 0 }) {
  const sources = new Map();
  let observer, started = 0, stopped = 0, ended = true, changes = 0, callbacks = 0;
  const playbackErrors = [];
  let deliveringSources = 0, suppressed = 0;
  let pending, disposed = false, wake;
  const signal = reason => {
    pending ??= reason;
    wake?.(pending);
  };
  const stop = source => {
    if (source.stopped) return;
    source.stopped = true;
    stopped++;
    if (source.callback !== undefined) source.video.cancelVideoFrameCallback(source.callback);
    source.stream.getTracks().forEach(track => track.stop());
    ended &&= source.stream.getTracks().every(track => track.readyState === 'ended');
    source.video.srcObject = null;
  };
  window.disposeSignal = () => {
    disposed = true;
    observer?.disconnect();
    wake?.('disposed');
    sources.forEach(stop);
    delete window.waitForFrame;
    delete window.disposeSignal;
    return {
      ended: ended && started === stopped, started, stopped, changes, callbacks,
      playbackErrors, deliveringSources, suppressed,
    };
  };
  window.waitForFrame = ms => new Promise(resolve => {
    const timer = setTimeout(() => wake('fallback'), ms);
    wake = reason => {
      clearTimeout(timer);
      pending = undefined;
      wake = undefined;
      resolve(reason);
    };
    if (pending) wake(pending);
  });
  function subscribe(canvas) {
    const video = document.createElement('video');
    if (!video.requestVideoFrameCallback || !canvas.captureStream) return;
    let stream;
    try {
      stream = canvas.captureStream();
    } catch (error) {
      if (error.name === 'SecurityError' || error.name === 'NotSupportedError') return;
      throw error;
    }
    const source = { stream, video, lastFrame: -Infinity, replacement: changes > 0 };
    sources.set(canvas, source);
    started++;
    video.srcObject = stream;
    video.muted = true;
    const next = () => {
      if (disposed || source.stopped) return;
      callbacks++;
      if (!source.delivered) {
        source.delivered = true;
        deliveringSources++;
      }
      // Only the first frame after a quiet period can wake the screenshot
      // loop. Every callback resets this source's clock, including ignored ones.
      const time = performance.now();
      if (quietMs && time - source.lastFrame < quietMs) suppressed++;
      else signal(source.replacement ? 'replacement-frame' : 'frame');
      source.lastFrame = time;
      source.callback = video.requestVideoFrameCallback(next);
    };
    source.callback = video.requestVideoFrameCallback(next);
    video.play().catch(error => {
      // Detaching an idle canvas can abort playback before its first frame.
      if (source.stopped && error.name === 'AbortError') return;
      playbackErrors.push(error.message);
      stop(source);
    });
  }
  function sync() {
    const canvases = new Set(document.querySelectorAll('canvas'));
    for (const [canvas, source] of sources) {
      if (!canvases.has(canvas)) {
        stop(source);
        sources.delete(canvas);
      }
    }
    for (const canvas of canvases) {
      if (!sources.has(canvas)) subscribe(canvas);
      if (firstOnly) break;
    }
  }
  sync();
  if (follow) {
    const hasCanvas = node => node.nodeType === 1 && (node.matches('canvas') || node.querySelector('canvas'));
    observer = new MutationObserver(records => {
      if (!records.some(r => [...r.addedNodes, ...r.removedNodes].some(hasCanvas))) return;
      changes++;
      sync();
      // The replacement may already be painted and never send another frame.
      signal('canvas-change');
    });
    observer.observe(document, { childList: true, subtree: true });
  }
  return sources.size;
}
