import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { configure, loadScreen } from '../configure.js';
import { applyScreen, validateScreenAuthoring, type FirstPass } from './apply.js';
import { validateScreenTemplates } from './validate-templates.js';
import { patchElementOptions, patchPartOptions } from './options.js';
import * as catalog from './catalog.js';

let root: string, dir: string;
const pass = (): FirstPass => ({
  screen: { name: 'form' }, ready: { any: ['save'] },
  elements: [
    { name: 'save', type: 'button', boxIds: [1] },
    { name: 'phone', type: 'field', boxIds: [2], parts: [{ name: 'area', boxId: 2 }] },
  ],
});
const read = (file = 'index.json') => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
const snapshot = () => {
  const result: Record<string, string> = {};
  for (const file of ['index.json', 'first-pass.json', 'templates/save.png', 'templates/phone.png']) {
    const p = path.join(dir, file); if (fs.existsSync(p)) result[file] = fs.readFileSync(p).toString('base64');
  }
  if (fs.existsSync(path.join(root, 'generated.ts'))) result.catalog = fs.readFileSync(path.join(root, 'generated.ts'), 'utf8');
  return result;
};
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'psv-roundtrip-'));dir = path.join(root, 'form');fs.mkdirSync(dir);
  const png = new PNG({ width: 200, height: 100 });png.data.fill(255);
  fs.writeFileSync(path.join(dir, 'blank.png'), PNG.sync.write(png));
  fs.writeFileSync(path.join(dir, 'boxes.json'), JSON.stringify({ width: 200, height: 100, boxes: [
    { id: 1, x: 10, y: 10, width: 60, height: 20 }, { id: 2, x: 90, y: 10, width: 80, height: 20 },
  ] }));
  await configure({ storage: { root } });
});
describe('safe authoring round trips', () => {
  it('retains explicit rectangles alongside box-based parts across repeated Apply', () => {
    const input = pass();
    const rect = { x: 4, y: 3, width: 20, height: 12 };
    input.elements[1]!.parts!.push({ name: 'local', rect });
    applyScreen('form', input);
    const original = read().elements[1].parts;
    expect(original.map((p: { name: string }) => p.name)).toEqual(['area', 'local']);
    expect(original[1]).toMatchObject(rect);
    applyScreen('form');
    expect(read().elements[1].parts).toEqual(original);
  });
  it('rejects refinements on unabsorbed sections while allowing plain sections', () => {
    const input = pass();input.sections = [{ name: 'header', boxIds: [1] }];
    expect(validateScreenAuthoring('form', input).valid).toBe(true);
    for (const refinement of [{ variants: { missing: { filename: 'missing.png' } } }, { ocrRect: { x: 0, y: 0, width: 10, height: 10 } }]) {
      input.sections = [{ name: 'header', boxIds: [1], ...refinement }];
      expect(validateScreenAuthoring('form', input).valid).toBe(false);
      expect(() => applyScreen('form', input)).toThrow(/refinements require section member/);
    }
    expect(fs.existsSync(path.join(dir, 'index.json'))).toBe(false);
  });
  it('preserves legacy runtime variants, explicit value regions, parts and readiness without sidecars', () => {
    applyScreen('form', pass());
    const index = read();
    index.elements[0].variants = { disabled: { filename: 'save.png' }, loading: { filename: 'states/loading.png', enabled: false } };
    // Combined legacy definitions normalize to variants-only rather than bypassing state matching.
    fs.mkdirSync(path.join(dir, 'templates/states'));fs.copyFileSync(path.join(dir, 'templates/save.png'), path.join(dir, 'templates/states/loading.png'));
    index.elements[1].ocrRect = { x: 4, y: 2, width: 30, height: 16 };
    index.elements[1].parts[0].x = 5;
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index));
    patchElementOptions('form', 'phone', { read: 'clipboard', charset: 'digits', swaps: { O: ['0'] }, overflow: 'right' });
    patchPartOptions('form', 'phone', 'area', { read: 'clipboard', charset: 'digits' });
    const bytes = fs.readFileSync(path.join(dir, 'templates/states/loading.png'));
    const first = applyScreen('form');expect(first.warnings).toHaveLength(1);
    applyScreen('form');
    const result = read();expect(result.ready).toEqual({ any: ['save'] });
    expect(result.elements[0].filename).toBeUndefined();expect(result.elements[0].variants.loading.filename).toBe('states/loading.png');
    expect(fs.readFileSync(path.join(dir, 'templates/states/loading.png'))).toEqual(bytes);
    expect(result.elements[1]).toMatchObject({ read: 'clipboard', charset: 'digits', swaps: { O: ['0'] }, overflow: 'right', ocrRect: index.elements[1].ocrRect });
    expect(result.elements[1].parts[0]).toMatchObject({ x: 5, read: 'clipboard', charset: 'digits' });
    expect(loadScreen('form').elementConfigs[0]?.variants?.loading?.enabled).toBe(false);
  });
  it('rejects duplicate RGB states in validation and Apply, even if their files or alpha differ', async () => {
    const input = pass();
    const box = input.elements[0]!;
    box.type = 'checkbox';
    applyScreen('form', input);
    const index = read();
    const { width, height } = index.elements[0].ocrRect;
    const png = new PNG({ width, height });
    png.data.fill(255);
    fs.writeFileSync(path.join(dir, 'templates/tick.png'), PNG.sync.write(png));
    png.data[3] = 128;
    fs.writeFileSync(path.join(dir, 'templates/copy.png'), PNG.sync.write(png));

    for (const unchecked of ['tick.png', 'copy.png']) {
      box.checkboxStates = { checked: 'tick.png', unchecked };
      index.elements[0].checkboxStates = box.checkboxStates;
      fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index));
      const errors = (await validateScreenTemplates(loadScreen('form'))).filter(issue => issue.severity === 'error');
      expect(errors).toMatchObject([{ file: 'templates/' + unchecked, duplicateOf: 'templates/tick.png' }]);
      expect(() => applyScreen('form', input)).toThrow(/unchecked.*duplicates.*checked/);
    }
  });
  it('preserves a stored checkbox pair until explicitly cleared and rejects broken replacements atomically', () => {
    const input = pass();
    const box = input.elements[0]!;
    box.type = 'checkbox';
    applyScreen('form', input);
    const index = read();
    const { width, height } = index.elements[0].ocrRect;
    const pair = { checked: 'tick.png', unchecked: 'empty.png' };
    const png = new PNG({ width, height });
    for (const [value, file] of [[120, pair.checked], [255, pair.unchecked]] as const) {
      png.data.fill(value);
      fs.writeFileSync(path.join(dir, 'templates', file), PNG.sync.write(png));
    }
    index.elements[0].checkboxStates = pair;
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index));
    applyScreen('form');
    applyScreen('form');
    expect(read().elements[0].checkboxStates).toEqual(pair);
    const before = snapshot();
    const generated = index.elements[0].ocrRect;
    for (const axis of ['x', 'y']) {
      box.ocrRect = { ...generated, [axis]: generated[axis] + 0.5 };
      expect(validateScreenAuthoring('form', input).valid).toBe(false);
      expect(() => applyScreen('form', input)).toThrow(/integer/);
      expect(snapshot()).toEqual(before);
    }
    delete box.ocrRect;
    for (const checked of ['../bad.png', 'missing.png', 'save.png']) {
      box.checkboxStates = { ...pair, checked };
      expect(() => applyScreen('form', input)).toThrow();
      expect(snapshot()).toEqual(before);
    }
    box.checkboxStates = null;
    applyScreen('form', input);
    expect(read().elements[0].checkboxStates).toBeUndefined();
  });
  it('supports canonical refinements and explicit clearing', () => {
    const input = pass();input.elements[0]!.variants = { disabled: { filename: 'save.png' } };
    input.elements[1]!.ocrRect = { x: 2, y: 2, width: 20, height: 15 };
    input.elements[1]!.parts![0]!.rect = { x: 3, y: 3, width: 20, height: 14 };
    applyScreen('form', input);applyScreen('form');
    expect(read().elements[1].parts[0].x).toBe(3);
    input.elements[0]!.variants = null;input.elements[1]!.ocrRect = null;input.elements[1]!.parts![0]!.rect = null;input.ready = null;
    applyScreen('form', input);
    expect(read().elements[0].filename).toBe('save.png');expect(read().elements[0].variants).toBeUndefined();expect(read().ready).toBeUndefined();
    expect(read().elements[1].ocrRect.width).toBeGreaterThan(20);
  });
  it('validates without writing supplied first-pass or replacing runtime assets', () => {
    applyScreen('form', pass());const before = snapshot();
    const changed = pass();changed.elements[0]!.name = 'accept';changed.ready = 'accept';
    expect(validateScreenAuthoring('form', changed)).toMatchObject({ valid: true, elements: ['accept', 'phone'] });
    expect(snapshot()).toEqual(before);expect(fs.readdirSync(dir).some(name => name.startsWith('.apply-'))).toBe(false);
  });
  it.each([
    ['missing box IDs', (p: FirstPass) => { delete (p.elements[0] as Partial<FirstPass['elements'][number]>).boxIds; }],
    ['unknown box', (p: FirstPass) => { p.elements[0]!.boxIds = [999]; }],
    ['duplicate filename', (p: FirstPass) => { p.elements[1]!.name = 'save'; }],
    ['unknown ready', (p: FirstPass) => { p.ready = 'missing'; }],
    ['unsafe variant path', (p: FirstPass) => { p.elements[0]!.variants = { bad: { filename: '../outside.png' } }; }],
    ['missing variant', (p: FirstPass) => { p.elements[0]!.variants = { bad: { filename: 'missing.png' } }; }],
    ['bad part box', (p: FirstPass) => { p.elements[1]!.parts![0]!.boxId = 999; }],
    ['bad read option', (p: FirstPass) => { (p.elements[0] as unknown as { read: string }).read = 'magic'; }],
    ['bad value region', (p: FirstPass) => { p.elements[1]!.ocrRect = { x: 0, y: 0, width: 500, height: 20 }; }],
  ])('rejects %s without changing previous assets or first-pass', (_name, change) => {
    applyScreen('form', pass());const before = snapshot();const invalid = pass();change(invalid);
    expect(validateScreenAuthoring('form', invalid).valid).toBe(false);expect(() => applyScreen('form', invalid)).toThrow();expect(snapshot()).toEqual(before);
  });
  it.each(['element', 'section', 'inherited'])('rejects a blank %s variant name before committing', source => {
    const input = pass();
    applyScreen('form', input);
    const variants = { '   ': { filename: 'save.png' } };
    if (source === 'section') {
      input.sections = [{ name: 'controls', boxIds: [1], variants }];
      input.elements[0]!.section = 'controls';
      input.ready = 'controls';
    } else if (source === 'inherited') {
      const index = read();
      index.elements[0].variants = variants;
      fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index));
    } else {
      input.elements[0]!.variants = variants;
    }
    const before = snapshot();
    expect(() => applyScreen('form', input)).toThrow(/invalid variant/);
    expect(snapshot()).toEqual(before);
  });
  it('requires review on structural changes but allows whole-window translation', () => {
    const input = pass();input.elements[0]!.variants = { disabled: { filename: 'save.png' } };applyScreen('form', input);
    const boxes = read('boxes.json');boxes.boxes[0].x += 5;fs.writeFileSync(path.join(dir, 'boxes.json'), JSON.stringify(boxes));
    expect(() => applyScreen('form')).not.toThrow();
    const before = snapshot();boxes.boxes[0].width += 5;fs.writeFileSync(path.join(dir, 'boxes.json'), JSON.stringify(boxes));
    expect(() => applyScreen('form')).toThrow(/Layout changed/);expect(snapshot()).toEqual(before);
    expect(() => applyScreen('form', undefined, { confirmLayoutChange: true })).not.toThrow();
  });
  it('does not freeze generated value geometry when no override exists', () => {
    applyScreen('form', pass());const boxes = read('boxes.json');boxes.boxes[1].width += 10;fs.writeFileSync(path.join(dir, 'boxes.json'), JSON.stringify(boxes));
    const previousWidth = read().elements[1].ocrRect.width;applyScreen('form');expect(read().elements[1].ocrRect.width).toBeGreaterThan(previousWidth);
  });
  it('round-trips named and inline charsets through option editing and Apply', () => {
    const input = pass();input.elements[1]!.charset = { only: ['A-Z', '0-9'], exclude: ['I', 'O'] };
    applyScreen('form', input);applyScreen('form');expect(read().elements[1].charset).toEqual(input.elements[1]!.charset);
    patchPartOptions('form', 'phone', 'area', { charset: { only: ['0-9'] } });applyScreen('form');
    expect(read().elements[1].parts[0].charset).toEqual({ only: ['0-9'] });
  });
  it('commits supplied catalog defaults inside the screen transaction', () => {
    applyScreen('form', pass(), { catalogDefaults: { read: 'clipboard' } });
    expect(fs.readFileSync(path.join(root, 'generated.ts'), 'utf8')).toContain('clipboard');
  });
  it('rolls back templates, index, first-pass and catalog on a commit failure', () => {
    applyScreen('form', pass());
    const indexPath = path.join(root, 'form', 'index.json');
    const firstPassPath = path.join(root, 'form', 'first-pass.json');
    fs.utimesSync(indexPath, 1700000000, 1700000000);
    fs.utimesSync(firstPassPath, 1700000001, 1700000001);
    const before = snapshot();
    const spy = vi.spyOn(catalog, 'writeScreenCatalog').mockImplementationOnce(() => { throw new Error('catalog write failed'); });
    const changed = pass();
    changed.elements[0]!.name = 'accept';
    changed.ready = 'accept';
    try {
      expect(() => applyScreen('form', changed)).toThrow('catalog write failed');
      expect(snapshot()).toEqual(before);
      expect(fs.statSync(indexPath).mtimeMs).toBe(1700000000000);
      expect(fs.statSync(firstPassPath).mtimeMs).toBe(1700000001000);
    } finally {
      spy.mockRestore();
    }
  });
  it('rejects generated section/element filename collisions', () => {
    const input = pass();input.sections = [{ name: 'header', boxIds: [1] }];input.elements[0]!.name = 'sectionHeader';input.ready = 'sectionHeader';
    expect(() => applyScreen('form', input)).toThrow(/filename collision/);expect(fs.existsSync(path.join(dir, 'index.json'))).toBe(false);
  });
  it('rejects colliding synthetic section parent names without losing members', () => {
    const input: FirstPass = { sections: [{ name: 'contactSection', boxIds: [1] }, { name: 'contact', boxIds: [2] }], elements: [
      { name: 'left', section: 'contactSection', boxIds: [1] }, { name: 'right', section: 'contact', boxIds: [2] },
    ] };
    expect(validateScreenAuthoring('form', input).valid).toBe(false);
    expect(() => applyScreen('form', input)).toThrow(/same parent name/);
  });
  it('preserves absorbed member options and explicitly positioned read regions', () => {
    const input: FirstPass = { sections: [{ name: 'contactSection', boxIds: [1, 2] }], elements: [
      { name: 'method', section: 'contactSection', boxIds: [1], read: 'clipboard', charset: 'digits', swaps: { O: ['0'] }, overflow: 'right', ocrRect: { x: 4, y: 3, width: 20, height: 12 } },
      { name: 'value', section: 'contactSection', boxIds: [2] },
    ] };
    applyScreen('form', input);applyScreen('form');
    const parent = read().elements[0];
    expect(parent.parts[0]).toMatchObject({ name: 'method', read: 'clipboard', charset: 'digits', swaps: { O: ['0'] }, overflow: 'right', x: 4, y: 3, width: 20, height: 12 });
    input.elements[0]!.variants = { bad: { filename: 'x.png' } };
    expect(() => applyScreen('form', input)).toThrow(/variants belong on the section parent/);
  });
  it('rejects variants that would be overwritten by later generated targets', () => {
    const input = pass();input.elements[0]!.variants = { bad: { filename: 'Phone.png' } };
    expect(() => applyScreen('form', input)).toThrow(/collides/);
  });
});

  it('persists live OCR source and a detached value region through Apply, patch and load', () => {
    const input = pass();
    input.elements[0]!.type = 'dropdown';
    input.elements[0]!.ocrSource = 'live';
    input.elements[0]!.ocrRect = {x:80,y:30,width:50,height:15};
    applyScreen('form',input);
    applyScreen('form');
    expect(read().elements[0]).toMatchObject({ocrSource:'live',ocrRect:{x:80,y:30,width:50,height:15}});
    expect(loadScreen('form').elementConfigs[0]!.ocrSource).toBe('live');
    patchElementOptions('form','save',{ocrSource:'changes'});
    applyScreen('form');
    expect(read().elements[0].ocrSource).toBe('changes');
    patchElementOptions('form','save',{ocrSource:null});
    applyScreen('form');
    expect(read().elements[0].ocrSource).toBeUndefined();
    expect(read('first-pass.json').elements[0].ocrSource).toBeUndefined();
  });
