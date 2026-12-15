import { PNG } from 'pngjs';
import { expect, it } from 'vitest';
import { openedMenu } from './menu-region.js';

const value = { x: 40, y: 60, width: 40, height: 10 };
function frame(...tops: number[]) {
  const png = new PNG({ width: 120, height: 130 });
  png.data.fill(255);
  for (const top of tops) {
    for (let y = top; y < top + 30; y++) {
      for (const x of [38, 50, 82]) png.data[(y * png.width + x) * 4] = 0;
    }
  }
  return PNG.sync.write(png);
}

it.each([28, 72])('accepts a changed option inside the panel at y=%i only', top => {
  const contains = openedMenu(frame(), frame(top), value)?.contains;
  const option = { x: 46, y: top + 6, width: 14, height: 7 };
  expect(contains?.(option)).toBe(true);
  expect(contains?.({ ...option, x: 60 })).toBe(false);
  expect(contains?.({ ...option, y: 61 })).toBe(false);
  expect(contains?.({ ...option, x: 35 })).toBe(false);
});

it('rejects a missing, detached or ambiguous panel and viewport changes', () => {
  const before = frame();
  for (const after of [before, frame(96), frame(28, 72), PNG.sync.write(new PNG({ width: 121, height: 130 }))]) {
    expect(openedMenu(before, after, value)).toBeUndefined();
  }
});
