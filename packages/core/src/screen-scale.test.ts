import { test, expect } from 'vitest';
import { scaleScreen, scaledAssets } from './screen-scale.js';

const resize = (bytes: Buffer) => Buffer.from(bytes);

const screen = {
  name: 'profile', blankScreenPath: 'blank.png',
  elementConfigs: [{
    name: 'address', templatePath: 'address.png',
    parts: [
      { name: 'city', x: -10, y: 4, width: 12, height: 20 },
      { name: 'state', x: 2, y: 4, width: 2, height: 20 },
    ],
  }],
};

test('scale is local and adjacent parts share a rounded boundary', () => {
  expect(scaleScreen(screen, resize)).toBe(screen);
  expect(scaleScreen(screen, resize, 1)).toBe(screen);
  const scaled = scaleScreen(screen, resize, 1.25);
  expect(scaled.elementConfigs[0]!.parts).toEqual([
    { name: 'city', x: -12, y: 5, width: 15, height: 25 },
    { name: 'state', x: 3, y: 5, width: 2, height: 25 },
  ]);
  expect(screen.elementConfigs[0]!.parts[1]!.x).toBe(2);
  expect(scaledAssets(screen)).toBeUndefined();
  expect(scaledAssets({ ...scaled.elementConfigs[0] })).toBe(scaledAssets(scaled));
  for (const scale of [NaN, Infinity, 0, -1, 0.01]) {
    expect(() => scaleScreen(screen, resize, scale)).toThrow(RangeError);
  }
});

test('a binding reuses resized pixels until the original changes', () => {
  const input = Buffer.from('first');
  const cache = scaledAssets(scaleScreen(screen, resize, 1.25))!;
  const result = cache.image('asset.png', input);
  expect(cache.image('asset.png', Buffer.from(input))).toBe(result);
  expect(cache.image('asset.png', Buffer.from('updated')).toString()).toBe('updated');
});

test('rounding cannot turn an invalid authored mask into a valid value region', () => {
  for (const x of [-0.1, 0.25]) {
    const element = { name: 'customer', valueMask: true as const, ocrRect: { x, y: 0, width: 20, height: 8 } };
    expect(() => scaleScreen({ ...screen, elementConfigs: [element] }, resize, 1.25)).toThrow(/before scaling/);
  }
});
