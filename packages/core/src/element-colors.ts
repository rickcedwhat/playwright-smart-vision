import { matchedCrop, type AppearanceFrame } from './appearance-check.js';
import { appearanceSummary } from './template-evidence.js';

export interface ElementColor {
  hex: string;
  pixels: number;
}

export interface HaveColorsOptions {
  /** Minimum number of pixels for each requested color. Defaults to one. */
  minPixels?: number;
  /** Maximum absolute difference per RGB channel, 0–255. Defaults to exact. */
  tolerance?: number;
  timeout?: number;
}

export function readColors(frame: AppearanceFrame) {
  const { result } = frame;
  if (!result.appearance?.matched || result.variantRejection || result.valueState === 'unavailable') {
    return { error: result.variantRejection ?? result.unavailableReason ??
      (appearanceSummary(result) || 'No confirmed template match.') };
  }
  const crop = matchedCrop(frame);
  if (!crop) return { error: 'Matched bounds are outside the screenshot.' };
  const histogram = new Map<number, number>();
  const { data } = crop;
  for (let i = 0; i < data.length; i += 4) {
    const rgb = data.readUIntBE(i, 3);
    histogram.set(rgb, (histogram.get(rgb) ?? 0) + 1);
  }
  const colors = [...histogram].sort(([a, n], [b, m]) => m - n || a - b)
    .map(([rgb, pixels]) => ({ hex: '#' + rgb.toString(16).padStart(6, '0'), pixels }));
  return { colors, crop };
}

export function colorCheck(expected: readonly string[], { minPixels = 1, tolerance = 0 }: HaveColorsOptions) {
  if (!Array.isArray(expected) || !expected.length ||
      !Array.from(expected).every(hex => typeof hex === 'string' && /^#[\da-f]{6}$/i.test(hex))) {
    throw new TypeError('Provide one or more #RRGGBB colors.');
  }
  if (!Number.isSafeInteger(minPixels) || minPixels < 1) throw new TypeError('minPixels must be a positive integer.');
  if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 255) {
    throw new TypeError('tolerance must be an integer from 0 to 255.');
  }
  const targets = [...new Set(expected.map(hex => hex.toLowerCase()))];
  return (colors: ElementColor[]) => {
    const missing: string[] = [];
    for (const hex of targets) {
      const target = Number.parseInt(hex.slice(1), 16);
      let count = 0;
      for (const color of colors) {
        const actual = Number.parseInt(color.hex.slice(1), 16);
        if ([0, 8, 16].every(shift => Math.abs(((target >> shift) & 255) - ((actual >> shift) & 255)) <= tolerance)) {
          count += color.pixels;
        }
      }
      if (count < minPixels) missing.push(`${hex} found ${count}/${minPixels} pixels`);
    }
    if (missing.length) {
      const top = colors.slice(0, 5).map(({ hex, pixels }) => `${hex} (${pixels})`);
      return `${missing.join(', ')} with RGB tolerance ${tolerance}. Most common colors: ${top.join(', ')}.`;
    }
  };
}
