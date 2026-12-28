import type { ScreenConfig } from './screen-config.js';
import type { Rect } from './types.js';

export const scaleRevision = Symbol('scale revision');

type Size = Pick<Rect, 'width' | 'height'>;
type Resize = (original: Buffer, scale: number, file: string, size?: Size) => Buffer;

// Enumerable so extraction's shallow copies retain the binding. Neither the
// user's config nor the extractor shared between screens owns this cache.
const assets = Symbol('scaled reference images');
const authoredMask = Symbol('original value region');

export function scaledAssets(config: object) {
  return (config as { [assets]?: ScaledAssets })[assets];
}

export class ScaledAssets {
  private readonly cache = new Map<string, { original: Buffer; resized: Buffer }>();

  constructor(readonly scale: number, private readonly resize: Resize) {}

  // INTER_LINEAR samples source (dst + 0.5) * srcSize / dstSize - 0.5.
  // Exclude every destination pixel with either neighbor inside the value.
  // Use actual PNG sizes because rounding can change each axis differently.
  matchingMask(config: object, file: string, width: number, height: number): Rect {
    const box = (config as { [authoredMask]?: Rect })[authoredMask];
    const original = this.cache.get(file)?.original;
    if (!box || !original) throw new Error('Missing authored mask or reference for ' + file);
    function span(start: number, length: number, source: number, target: number) {
      // A detached checkbox may touch the template edge without overlapping.
      // Interpolation never samples outside the source image.
      if (start >= source || start + length <= 0) return [0, 0] as const;
      const left = Math.max(0, Math.floor((start - 0.5) * target / source + 0.5));
      const right = Math.min(target, Math.ceil((start + length + 0.5) * target / source - 0.5));
      return [left, right - left] as const;
    }
    const [x, w] = span(box.x, box.width, original.readUInt32BE(16), width);
    const [y, h] = span(box.y, box.height, original.readUInt32BE(20), height);
    return { x, y, width: w, height: h };
  }

  // A shared PNG can need two different sizes at the same scale. Read the
  // authored dimensions before resizing so invalid files cannot be stretched
  // to fit, then use the same rounded edges as the live crop.
  checkboxImage(config: object, file: string, original: Buffer, size: Size): Buffer {
    const box = (config as { [authoredMask]?: Rect })[authoredMask];
    if (!box || original.readUInt32BE(16) !== box.width || original.readUInt32BE(20) !== box.height) {
      throw new Error('Checkbox image must match the original authored value region.');
    }
    return this.image(file, original, size);
  }

  image(file: string, original: Buffer, size?: Size): Buffer {
    const key = size ? `${file}\0${size.width}x${size.height}` : file;
    const previous = this.cache.get(key);
    if (previous?.original.equals(original)) return previous.resized;
    const resized = this.resize(original, this.scale, file, size);
    this.cache.set(key, { original, resized });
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
      ...((config.valueMask || config.checkboxStates) && config.ocrRect && { [authoredMask]: config.ocrRect }),
      ...(config.ocrRect && { ocrRect: region(config.ocrRect, !!config.valueMask) }),
      ...(config.parts && { parts: config.parts.map(part => region(part)) }),
    })),
  };
  return scaled;
}
