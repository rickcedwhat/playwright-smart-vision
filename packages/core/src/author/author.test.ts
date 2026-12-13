import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configure, loadScreen } from '../configure.js';
import { applyScreen } from './apply.js';
import { writeScreenCatalog, readScreenCatalog } from './catalog.js';

const fixtureBlank = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../tests/screens/html-login/blank.png',
);

describe('author apply + catalog', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-author-'));
  const name = 'html-login';
  const dir = path.join(root, name);

  beforeAll(async () => {
    await configure({ storage: { root } });
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(fixtureBlank, path.join(dir, 'blank.png'));
    fs.writeFileSync(path.join(dir, 'boxes.json'), `${JSON.stringify({
      width: 1280,
      height: 800,
      boxes: [
        { id: 1, x: 590, y: 147, width: 204, height: 22 },
        { id: 2, x: 590, y: 174, width: 204, height: 22 },
        { id: 3, x: 500, y: 147, width: 80, height: 22 },
        { id: 4, x: 500, y: 150, width: 40, height: 12 },
      ],
      labels: [
        { id: 1, x: 500, y: 149, width: 80, height: 16, text: 'Username:' },
      ],
    }, null, 2)}\n`);
  });

  it('applyScreen crops templates and writes index.json loadScreen can read', () => {
    const result = applyScreen(name, {
      screen: { name, width: 1280, height: 800 },
      notes: ['vitest'],
      unknowns: [],
      sections: [],
      elements: [
        { name: 'username', type: 'field', boxIds: [1] },
        { name: 'password', type: 'field', boxIds: [2] },
      ],
    });
    expect(result.elements.map((e) => e.name)).toEqual(['username', 'password']);
    expect(result.elements[0]).toMatchObject({ x: 590, y: 147, width: 204, height: 22 });
    expect(result.elements[0]!.x + result.elements[0]!.width).toBe(590 + 204);
    expect(fs.existsSync(path.join(result.dir, 'index.json'))).toBe(true);
    for (const el of result.elements) {
      expect(fs.existsSync(path.join(result.dir, 'templates', el.filename!))).toBe(true);
    }
    const screen = loadScreen(name);
    expect(screen.elementConfigs.map((e) => e.name)).toEqual(['username', 'password']);
  });

  it('applyScreen splits a merged box into named parts without extra boxIds', () => {
    const result = applyScreen(name, {
      screen: { name },
      elements: [
        {
          name: 'delivered',
          type: 'field',
          boxIds: [1],
          parts: [{ name: 'month' }, { name: 'day' }, { name: 'year' }],
        },
      ],
    });
    const delivered = result.elements.find((el) => el.name === 'delivered');
    expect(delivered?.parts?.map((p) => p.name)).toEqual(['month', 'day', 'year']);
    expect(delivered?.parts?.[0]?.width).toBeGreaterThan(0);
    expect(delivered?.parts?.[2]?.x).toBeGreaterThan(delivered!.parts![0]!.x);
  });

  it('applyScreen ocrRect uses part cells, not extra caption boxIds', () => {
    const result = applyScreen(name, {
      screen: { name },
      elements: [
        {
          name: 'phone',
          type: 'field',
          boxIds: [3, 1, 2],
          parts: [
            { name: 'area', boxId: 1 },
            { name: 'prefix', boxId: 2 },
          ],
        },
      ],
    });
    const phone = result.elements.find((el) => el.name === 'phone');
    const area = phone?.parts?.find((p) => p.name === 'area');
    const prefix = phone?.parts?.find((p) => p.name === 'prefix');
    expect(area && prefix).toBeTruthy();
    expect(phone!.ocrRect!.x).toBeGreaterThanOrEqual(area!.x - 2);
    expect(phone!.ocrRect!.x).toBeLessThan(area!.x + 4);
    expect(phone!.ocrRect!.width).toBeLessThan(phone!.width);
  });

  it('applyScreen ocrRect ignores a short caption boxId on a field without parts', () => {
    const result = applyScreen(name, {
      screen: { name },
      elements: [
        { name: 'vin', type: 'field', boxIds: [4, 1] },
      ],
    });
    const vin = result.elements.find((el) => el.name === 'vin');
    expect(vin?.ocrRect?.width).toBeLessThan(vin!.width);
    expect(vin!.ocrRect!.x).toBeGreaterThan(20);
  });

  it('applyScreen keeps button crops on the detected box', () => {
    const result = applyScreen(name, {
      screen: { name },
      elements: [
        { name: 'username', type: 'field', boxIds: [1] },
        { name: 'ok', type: 'button', boxIds: [2] },
      ],
    });
    const ok = result.elements.find((el) => el.name === 'ok');
    expect(ok).toMatchObject({ x: 590, y: 174, width: 204, height: 22 });
    const username = result.elements.find((el) => el.name === 'username');
    expect(username).toMatchObject({ x: 590, y: 147, width: 204, height: 22 });
  });

  it('applyScreen absorbs section members into a synthetic parent element with parts', () => {
    const result = applyScreen(name, {
      screen: { name },
      sections: [{ name: 'pairSection', boxIds: [1, 2] }],
      elements: [
        { name: 'wide', type: 'dropdown', section: 'pairSection', boxIds: [1] },
        { name: 'narrow', type: 'field', section: 'pairSection', boxIds: [2] },
      ],
    });
    // Absorbed members do not appear as top-level elements.
    expect(result.elements.find((el) => el.name === 'wide')).toBeUndefined();
    expect(result.elements.find((el) => el.name === 'narrow')).toBeUndefined();
    // A synthetic parent element is created from the section name minus the 'Section' suffix.
    const pair = result.elements.find((el) => el.name === 'pair')!;
    expect(pair).toBeDefined();
    expect(pair.type).toBe('other');
    expect(pair.parts).toHaveLength(2);
    expect(pair.parts![0]).toMatchObject({ name: 'wide' });
    expect(pair.parts![1]).toMatchObject({ name: 'narrow' });
    // Synthetic elements of type 'other' do not get an ocrRect (no single field to OCR).
    expect(pair.ocrRect).toBeUndefined();
    // Absorbed sections are not emitted into index.sections.
    const index = JSON.parse(fs.readFileSync(result.indexPath, 'utf8')) as { sections: unknown[] };
    expect(index.sections).toHaveLength(0);
  });

  it('applyScreen unions assigned labelIds into the crop', () => {
    const result = applyScreen(name, {
      screen: { name },
      elements: [
        { name: 'username', type: 'field', boxIds: [1], labelIds: [1] },
      ],
    });
    const username = result.elements[0]!;
    expect(username.x).toBeLessThan(500);
    expect(username.x + username.width).toBeGreaterThan(590 + 204);
    expect(username.labelIds).toEqual([1]);
  });

  it('applyScreen grows left only when includeLabel is true and labelIds are empty', () => {
    const result = applyScreen(name, {
      screen: { name },
      elements: [
        { name: 'username', type: 'field', boxIds: [1], includeLabel: true },
      ],
    });
    expect(result.elements[0]!.x).toBeLessThan(590);
    expect(result.elements[0]!.x + result.elements[0]!.width).toBeGreaterThan(590 + 204);
  });

  it('applyScreen writes swaps/read and preserves them across re-apply', () => {
    applyScreen(name, {
      screen: { name },
      elements: [
        {
          name: 'username',
          type: 'field',
          boxIds: [1],
          charset: 'alnum',
          read: 'clipboard',
          swaps: { '@': ['Q'] },
          overflow: 'end',
        },
        { name: 'password', type: 'field', boxIds: [2] },
      ],
    });
    const first = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
    expect(first.elements[0]).toMatchObject({
      name: 'username',
      charset: 'alnum',
      read: 'clipboard',
      swaps: { '@': ['Q'] },
      overflow: 'end',
    });

    // Re-apply without options on first-pass — prior index options must stick.
    applyScreen(name, {
      screen: { name },
      elements: [
        { name: 'username', type: 'field', boxIds: [1] },
        { name: 'password', type: 'field', boxIds: [2] },
      ],
    });
    const second = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
    expect(second.elements[0]).toMatchObject({
      charset: 'alnum',
      read: 'clipboard',
      swaps: { '@': ['Q'] },
      overflow: 'end',
    });
    const loaded = loadScreen(name).elementConfigs.find((el) => el.name === 'username');
    expect(loaded?.read).toBe('clipboard');
    expect(loaded?.swaps).toEqual({ '@': ['Q'] });
  });

  it('patchElementOptions updates first-pass and index without wiping crops', async () => {
    const { patchElementOptions } = await import('./options.js');
    applyScreen(name, {
      screen: { name },
      elements: [
        { name: 'username', type: 'field', boxIds: [1] },
        { name: 'password', type: 'field', boxIds: [2] },
      ],
    });
    const before = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
    const result = patchElementOptions(name, 'username', {
      charset: 'email',
      read: 'clipboard',
      swaps: { '@': ['C', 'Q'] },
    });
    expect(result.index).toMatchObject({ charset: 'email', read: 'clipboard' });
    const after = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
    expect(after.elements[0].filename).toBe(before.elements[0].filename);
    expect(after.elements[0].x).toBe(before.elements[0].x);
    const fp = JSON.parse(fs.readFileSync(path.join(dir, 'first-pass.json'), 'utf8'));
    expect(fp.elements[0]).toMatchObject({
      name: 'username',
      charset: 'email',
      read: 'clipboard',
      swaps: { '@': ['C', 'Q'] },
    });
  });

  it('writeScreenCatalog emits typed screen/element names', () => {
    applyScreen(name, {
      screen: { name },
      elements: [
        { name: 'username', type: 'field', boxIds: [1] },
        { name: 'password', type: 'field', boxIds: [2] },
      ],
    });
    const dest = path.join(root, 'screens.generated.ts');
    const src = writeScreenCatalog(dest);
    expect(src).toContain('"html-login"');
    expect(src).toContain('"username"');
    expect(src).toContain('htmlLogin');
    expect(src).toContain('as const');
    expect(src).toContain('satisfies InitStrategies');
    expect(src).toContain('export const strategies');
    expect(src).toContain('export const screens');
    expect(src).toContain('export type ScreenName');
    expect(src).toContain('keyof typeof screens extends never');
    expect(src).toContain('export type ElementName');
    expect(src).toContain('export type PartName');
    expect(src).toContain('export type PartType');
    expect(src).toContain('type: "field"');
    expect(src).not.toContain('export type Screens');
    expect(fs.readFileSync(dest, 'utf8')).toBe(src);
    expect(fs.readFileSync(path.join(root, 'generated.ts'), 'utf8')).toContain('"html-login"');
    expect(readScreenCatalog()['html-login']).toEqual(['username', 'password']);
  });

  it('writeScreenCatalog embeds charsets in strategies when provided', () => {
    applyScreen(name, {
      screen: { name },
      elements: [{ name: 'username', type: 'field', boxIds: [1] }],
    });
    const charsets = { vin: { only: ['A-Z', '0-9'], swaps: { O: ['0'], I: ['1'] } } };
    const src = writeScreenCatalog(undefined, charsets, { charset: 'oldPreset', defaultCharset: 'vin', read: 'ocr' });
    const generated = src.match(/export const strategies = ([\s\S]*?) satisfies InitStrategies;/)?.[1];
    expect(JSON.parse(generated!)).toEqual({ ocr: { defaultCharset: 'vin', read: 'ocr', charsets } });
    expect(src).toContain('satisfies InitStrategies');
    expect(src).not.toContain('strategies = {}');
  });

  it('rejects path traversal in screen names', () => {
    expect(() => applyScreen('..')).toThrow(/invalid screen name/);
    expect(() => applyScreen('../elsewhere')).toThrow(/invalid screen name/);
  });
});
