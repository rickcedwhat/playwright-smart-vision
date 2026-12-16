import type { ScreenConfig } from './screen-config.js';
import type { Rect } from './types.js';

export const scaleRevision = Symbol('scale revision');

type Resize = (original: Buffer, scale: number, file: string) => Buffer;

// Enumerable so extraction's shallow copies retain the binding. Neither the
// user's config nor the extractor shared between screens owns this cache.
const assets = Symbol('scaled reference images');

export function scaledAssets(config: object) {
  return (config as { [assets]?: ScaledAssets })[assets];
}

export class ScaledAssets {
  private readonly cache = new Map<string, { original: Buffer; resized: Buffer }>();

  constructor(readonly scale: number, private readonly resize: Resize) {}

  image(file: string, original: Buffer): Buffer {
    const previous = this.cache.get(file);
    if (previous?.original.equals(original)) return previous.resized;
    const resized = this.resize(original, this.scale, file);
    this.cache.set(file, { original, resized });
    return resized;
  }
}

export function scaleScreen(screen: ScreenConfig, resize: Resize, scale = 1): ScreenConfig {
  if (scale === 1) return screen;
  if (!Number.isFinite(scale) || scale <= 0) throw new RangeError('Screen scale must be a positive finite number.');
  const references = new ScaledAssets(scale, resize);
  const edge = (value: number) => Math.round(value * scale);
  function region<T extends Rect>(box: T, masked = false): T {
    if (masked && (![box.x, box.y, box.width, box.height].every(Number.isInteger) || box.x < 0 || box.y < 0)) {
      throw new RangeError('valueMask requires a non-negative integer ocrRect before scaling.');
    }
    const x = edge(box.x), y = edge(box.y);
    const width = edge(box.x + box.width) - x, height = edge(box.y + box.height) - y;
    if (![x, y, width, height].every(Number.isSafeInteger) || width <= 0 || height <= 0) {
      throw new RangeError(`Screen "${screen.name}" has an invalid value region at scale ${scale}.`);
    }
    return { ...box, x, y, width, height };
  }
  const scaled = {
    ...screen, [assets]: references,
    elementConfigs: screen.elementConfigs.map(config => ({
      ...config, [assets]: references,
      ...(config.ocrRect && { ocrRect: region(config.ocrRect, !!config.valueMask) }),
      ...(config.parts && { parts: config.parts.map(part => region(part)) }),
    })),
  };
  return scaled;
}
