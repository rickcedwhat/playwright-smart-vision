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
  const live = { [appearanceFrame]: capture, markDirty() {}, async hideOverlay() {}, async paintOverlay() {} } as unknown as LiveScreen;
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
