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

// The saved value can cover just the text, leaving the arrow and empty
// space outside it. A newly painted border still spans the whole menu.
function wideMenu(top: number, left: number, right: number, joined = true) {
  const png = PNG.sync.read(frame());
  const paint = (x: number, y: number) => { png.data[(y * png.width + x) * 4] = 0; };
  for (let y = top; y < top + 30; y++) {
    paint(left, y);
    paint(right, y);
    if (joined && (y === top || y === top + 29)) {
      for (let x = left; x <= right; x++) paint(x, y);
    }
  }
  paint(50, top + 12);
  return PNG.sync.write(png);
}

it.each([28, 72])('follows a connected menu border beyond a narrow text region at y=%i', top => {
  for (const [left, right] of [[38, 110], [10, 82]] as const) {
    const menu = openedMenu(frame(), wideMenu(top, left, right), value);
    expect(menu?.bounds).toEqual({ x: left, y: top, width: right - left + 1, height: 30 });
    expect(menu?.contains({ x: 46, y: top + 8, width: 14, height: 7 })).toBe(true);
    expect(menu?.contains({ x: right - 2, y: top + 8, width: 14, height: 7 })).toBe(false);
  }
});

it('does not expand to detached changes or accept a panel cut off by the viewport', () => {
  expect(openedMenu(frame(), wideMenu(72, 38, 110, false), value)).toBeUndefined();
  expect(openedMenu(frame(), wideMenu(72, 38, 119), value)).toBeUndefined();
  expect(openedMenu(frame(), wideMenu(72, 0, 82), value)).toBeUndefined();
});

it('uses the full border when a shorter changed strip precedes it and the shadow extends farther', () => {
  const png = PNG.sync.read(wideMenu(72, 38, 108));
  for (let x = 40; x <= 103; x++) png.data[(71 * png.width + x) * 4] = 0;
  for (let y = 73; y < 100; y++) png.data[(y * png.width + 111) * 4] = 0;
  const menu = openedMenu(frame(), PNG.sync.write(png), value);
  expect(menu?.bounds).toEqual({ x: 38, y: 72, width: 71, height: 30 });
  expect(menu?.contains({ x: 109, y: 80, width: 3, height: 7 })).toBe(false);
});

it('does not join a focus underline to detached text beside a narrower menu', () => {
  const png = PNG.sync.read(frame(72));
  for (let x = 38; x <= 110; x++) png.data[(70 * png.width + x) * 4] = 0;
  for (let x = 90; x <= 108; x++) png.data[(83 * png.width + x) * 4] = 0;
  const menu = openedMenu(frame(), PNG.sync.write(png), value);
  expect(menu?.contains({ x: 90, y: 80, width: 18, height: 6 }) ?? false).toBe(false);
});

it('does not use the shadow margin to connect a short strip to disconnected sides', () => {
  const png = PNG.sync.read(wideMenu(72, 38, 107, false));
  for (let x = 40; x <= 103; x++) png.data[(71 * png.width + x) * 4] = 0;
  expect(openedMenu(frame(), PNG.sync.write(png), value)).toBeUndefined();
});

it('keeps the full width of a filled panel under a narrower attached strip', () => {
  const png = PNG.sync.read(frame());
  for (let y = 71; y < 102; y++) {
    const right = y === 71 ? 103 : 110;
    for (let x = 38; x <= right; x++) png.data[(y * png.width + x) * 4] = 0;
  }
  const menu = openedMenu(frame(), PNG.sync.write(png), value);
  expect(menu?.bounds).toEqual({ x: 38, y: 72, width: 73, height: 30 });
  expect(menu?.contains({ x: 93, y: 81, width: 16, height: 7 })).toBe(true);
});
