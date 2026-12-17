import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { appearanceFrame, checkAppearance, type AppearanceFrame } from './appearance-check.js';
import { ScreenElement, type LiveScreen } from './element.js';

let dir: string;
function pixels(delta: number) {
  const image = new PNG({ width: 2, height: 2 });
  image.data.fill(255);
  image.data[0] = 25;
  image.data[6] = 10 + delta;
  return PNG.sync.write(image);
}
function frame(delta: number): AppearanceFrame {
  const matched = { file: path.join(dir, 'mark.png'), confidence: 1 };
  return { image: pixels(delta), result: {
    name: 'mark', value: '', isEmpty: true, location: { x: 0, y: 0, width: 2, height: 2 },
    appearance: { matched, candidates: [matched] },
  } };
}
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psv-rgb-'));
  fs.writeFileSync(path.join(dir, 'mark.png'), pixels(0));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it('tolerates eight channel levels and catches a one-pixel defect above that', () => {
  expect(checkAppearance(frame(8), 'mark.png')).toEqual({});
  const mismatch = checkAppearance(frame(9), 'mark.png');
  expect(mismatch.error).toContain('1 of 4 pixels');
  expect(PNG.sync.read(mismatch.actual!).data[6]).toBe(19);
  expect(PNG.sync.read(mismatch.expected!).data[6]).toBe(10);
});

it('rejects ambiguous targets, duplicate basenames and out-of-frame bounds', () => {
  const shot = frame(0);
  shot.result.location.x = -1;
  expect(checkAppearance(shot, 'mark.png').error).toContain('outside');
  delete shot.result.appearance!.matched;
  expect(checkAppearance(shot, 'mark.png').error).toContain('No confirmed');
  shot.result.appearance!.candidates.push({ file: 'other/mark.png' });
  expect(() => checkAppearance(shot, 'mark.png')).toThrow(/unique template filename/);
});

it('takes a new observation per attempt and stops at the first confirmed crop', async () => {
  const capture = vi.fn().mockResolvedValueOnce(frame(10)).mockResolvedValue(frame(0));
  const live = { [appearanceFrame]: capture, elementResult() { return undefined; }, markDirty() {}, async hideOverlay() {}, async paintOverlay() {} } as unknown as LiveScreen;
  const target = new ScreenElement(frame(0).result, undefined, live);
  await expect(target.toHaveAppearance('../mark.png')).rejects.toThrow(/filename/);
  expect(capture).not.toHaveBeenCalled();
  await target.toHaveAppearance('mark.png', { timeout: 1500 });
  expect(capture).toHaveBeenCalledTimes(2);
});

it('uses a unique appearance suffix and lets a full filename disambiguate', () => {
  const shot = frame(0);
  const first = path.join(dir, 'loading.modern.png');
  fs.writeFileSync(first, pixels(0));
  shot.result.appearance!.matched!.file = first;
  expect(checkAppearance(shot, 'modern')).toEqual({});
  shot.result.appearance!.candidates.push({ file: 'ready.modern.png' });
  expect(() => checkAppearance(shot, 'modern')).toThrow(/unique/);
  expect(checkAppearance(shot, 'loading.modern.png')).toEqual({});
});

function colorTarget(capture: () => Promise<AppearanceFrame>) {
  const live = { [appearanceFrame]: capture, elementResult() { return undefined; }, markDirty() {} } as unknown as LiveScreen;
  return new ScreenElement(frame(0).result, undefined, live);
}

it('ranks exact colors only inside the live match, breaking ties by RGB', async () => {
  const shot = frame(0);
  const target = colorTarget(async () => shot);
  expect(await target.getColors()).toEqual([
    { hex: '#ffffff', pixels: 2 },
    { hex: '#19ffff', pixels: 1 },
    { hex: '#ffff0a', pixels: 1 },
  ]);
  shot.result.location.y = 1;
  shot.result.location.height = 1;
  expect(await target.getColors()).toEqual([{ hex: '#ffffff', pixels: 2 }]);
  await expect(target.toHaveColors(['#ffffff', '#19ffff'], { timeout: 0 })).rejects.toThrow('#19ffff found 0/1');
});

it('counts each requested color on the same frame with explicit per-channel tolerance', async () => {
  const target = colorTarget(async () => frame(0));
  await target.toHaveColors(['#19FFFF', '#FFFF0B'], { tolerance: 1, timeout: 0 });
  await expect(target.toHaveColors(['#ffff0b'], { timeout: 0 })).rejects.toThrow('found 0/1');
  await expect(target.toHaveColors(['#ffffff'], { minPixels: 3, timeout: 0 })).rejects.toThrow('found 2/3');
  await target.toHaveColors(['#ffffff'], { minPixels: 2, timeout: 0 });
});

it('rejects invalid color checks before any captures', async () => {
  const capture = vi.fn(async () => frame(0));
  const target = colorTarget(capture);
  for (const query of [[], ['green'], ['#fff'], ['#ffffff', 'invalid']]) {
    await expect(target.toHaveColors(query)).rejects.toThrow(/#RRGGBB/);
  }
  await expect(target.toHaveColors(['#ffffff'], { minPixels: 0 })).rejects.toThrow(/minPixels/);
  await expect(target.toHaveColors(['#ffffff'], { tolerance: 256 })).rejects.toThrow(/tolerance/);
  expect(capture).not.toHaveBeenCalled();
});

it('retries fresh color evidence and refuses stale pixels after the match disappears', async () => {
  const missing = frame(0);
  delete missing.result.appearance!.matched;
  const capture = vi.fn().mockResolvedValueOnce(frame(10)).mockResolvedValueOnce(frame(0)).mockResolvedValue(missing);
  const target = colorTarget(capture);
  await target.toHaveColors(['#ffff0a'], { timeout: 1500 });
  expect(capture).toHaveBeenCalledTimes(2);
  await expect(target.getColors({ timeout: 0 })).rejects.toThrow('No confirmed appearance');
  await expect(target.toHaveColors(['#ffffff'], { timeout: 0 })).rejects.toThrow('No confirmed appearance');
});
