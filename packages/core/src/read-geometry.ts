import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { ValueReadConfigurationError, type Rect } from './types.js';
import { currentTestInfo } from './ocr-step.js';

export interface ReadGeometry {
  element: string;
  part?: string;
  anchor: Rect;
  relative: Rect;
  requested: Rect;
  screenshot: { width: number; height: number };
}

function describe({ x, y, width, height }: Rect) {
  return `(${x}, ${y}) ${width}×${height}`;
}

function problem({ relative, requested: { x, y, width, height }, screenshot }: ReadGeometry) {
  if (![relative.x, relative.y, relative.width, relative.height, x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    return 'has invalid geometry. Use finite offsets and dimensions that round to at least one pixel';
  }
  const edges = [
    ['left', -x], ['top', -y], ['right', x + width - screenshot.width],
    ['bottom', y + height - screenshot.height],
  ] as const;
  return 'extends outside the screenshot by ' + edges.filter(([, n]) => n > 0)
    .map(([side, n]) => `${n}px on the ${side}`).join(' and ');
}

/** A permanent live OCR configuration error. All coordinates are screenshot pixels. */
export class ReadGeometryError extends ValueReadConfigurationError {
  constructor(readonly geometry: ReadGeometry, readonly screen?: string) {
    const { element, part, anchor, relative, requested, screenshot } = geometry;
    const target = [screen, element, part].filter(name => name !== undefined).map(name => JSON.stringify(name)).join('.');
    super(`${target} live OCR value region ${problem(geometry)}.\n` +
      `Matched field ${describe(anchor)}, relative region ${describe(relative)}, requested ${describe(requested)} on ${screenshot.width}×${screenshot.height}.\n` +
      `Check the matched template and capture the full field. If the region is still wrong, adjust ${part === undefined ? 'ocrRect' : 'the part bounds'} relative to the field and retry validateRead().`);
    this.name = 'ReadGeometryError';
  }

  /** Mark the field in blue and the visible portion of the requested region in red. */
  preview(screenshot: Buffer): Buffer {
    const png = PNG.sync.read(screenshot);
    if (png.width !== this.geometry.screenshot.width || png.height !== this.geometry.screenshot.height) {
      throw new Error('Use the same screenshot that produced the read geometry error.');
    }
    const draw = (rect: Rect, color: number) => {
      const { x, y, width, height } = rect;
      if (![x, y, width, height].every(Number.isInteger) || width <= 0 || height <= 0) return;
      const left = Math.max(0, x), right = Math.min(png.width, x + width);
      const top = Math.max(0, y), bottom = Math.min(png.height, y + height);
      for (let row = top; row < bottom; row++) {
        for (let col = left; col < right; col++) {
          if (row < top + 2 || row >= bottom - 2 || col < left + 2 || col >= right - 2) {
            png.data.writeUInt32BE(color, (row * png.width + col) * 4);
          }
        }
      }
    };
    draw(this.geometry.anchor, 0x0077ffff);
    draw(this.geometry.requested, 0xff382bff);
    return PNG.sync.write(png);
  }
}

export async function attachReadGeometry(error: ReadGeometryError, shot: string) {
  try {
    const info = await currentTestInfo();
    if (!info) return;
    const title = [error.screen, error.geometry.element, error.geometry.part].filter(Boolean).join('.');
    await info.attach(title + ' — read geometry', {
      body: JSON.stringify({ screen: error.screen, ...error.geometry, reason: error.message }, null, 2),
      contentType: 'application/json',
    });
    await info.attach(title + ' — field (blue), visible read region (red)', {
      body: error.preview(await readFile(shot)), contentType: 'image/png',
    });
  } catch { /* Attachment failures must never mask the original configuration error. */ }
}
