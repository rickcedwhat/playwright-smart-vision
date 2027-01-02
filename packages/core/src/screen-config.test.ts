import { test, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { storageElementConfig } from './configure.js';
import { defineTypedScreen } from './typed-screen.js';
import { defineScreen } from './screen-config.js';
import { ElementType } from './types.js';

test('defineScreen keeps saved inline charsets unless the field or part overrides them', () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psv-charset-'));
  try {
    const part = { name: 'state', x: 4, y: 4, width: 80, height: 20 };
    const field = { name: 'address', template: 'address.png' };
    const saved = { only: ['A-Z'] };
    fs.writeFileSync(path.join(baseDir, 'index.json'), JSON.stringify({ elements: [
      { name: field.name, charset: 'text', parts: [{ ...part, charset: saved }] },
    ] }));
    const base = { name: 'form', baseDir };
    const inherited = defineScreen({ ...base, elements: [{ ...field, parts: [part] }] });
    expect(inherited.elementConfigs[0]).toMatchObject({ charset: 'text', parts: [{ charset: saved }] });
    const inline = { only: ['A-Z', '0-9'], exclude: ['O'] };
    const explicit = defineScreen({ ...base, elements: [
      { ...field, charset: inline, parts: [{ ...part, charset: 'auto' }] },
    ] });
    expect(explicit.elementConfigs[0]).toMatchObject({ charset: inline, parts: [{ charset: 'auto' }] });
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('defineScreen preserves manager live-source parts unless explicitly overridden', () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-live-part-'));
  try {
    fs.writeFileSync(path.join(root,'index.json'),JSON.stringify({elements:[{name:'row',x:100,y:100,width:200,height:40,parts:[{name:'selected',x:4,y:4,width:100,height:20,ocrSource:'live'}]}]}));
    const base={name:'form',baseDir:root};
    expect(defineScreen({...base,elements:[{name:'row',template:'row.png',type:ElementType.FIELD}]}).elementConfigs[0]!.parts![0]!.ocrSource).toBe('live');
    for (const source of [undefined,'changes'] as const) {
      const config=defineScreen({...base,elements:[{name:'row',template:'row.png',parts:[{name:'selected',x:0,y:0,width:100,height:20,...(source ? {ocrSource:source} : {})}]}]});
      expect(config.elementConfigs[0]!.parts![0]!.ocrSource).toBe(source ?? 'live');
    }
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test.each(['', '../other.png', 'data.txt', 'D:private.png', 'c:/private.png'])('rejects invalid stored variant path %j', filename => {
  const variants = { gold: { filename } };
  expect(() => storageElementConfig('/screens', { name: 'title', variants })).toThrow(/title.*gold.*filename/);
});

test('resolves shared checkbox references independently of the label and rejects invalid pairs', () => {
  const baseDir = path.join(os.tmpdir(), 'psv-checkboxes');
  const pair = { checked: 'states/tick.png', unchecked: 'states/empty.png' };
  const config = defineScreen({ baseDir, name: 'form', elements: [
    { name: 'email', type: ElementType.CHECKBOX, template: 'email.png', checkboxStates: pair },
  ] });
  expect(config.elementConfigs[0]?.checkboxStates).toEqual({
    checked: path.join(baseDir, 'templates', pair.checked), unchecked: path.join(baseDir, 'templates', pair.unchecked),
  });
  for (const checked of ['', '../tick.png', 'tick.txt']) {
    expect(() => storageElementConfig(baseDir, { name: 'email', checkboxStates: { ...pair, checked } })).toThrow();
  }
});

test('defineScreen resolves interchangeable images without inventing variants', () => {
  const baseDir = path.join(os.tmpdir(), 'psv-appearances');
  const { elementConfigs } = defineScreen({ baseDir, name: 'lab', elements: [
    { name: 'plain', template: 'a.png' },
    { name: 'one', template: ['a.png'] },
    { name: 'both', template: ['a.png', 'other/b.png'] as const },
  ] });
  const first = path.join(baseDir, 'templates', 'a.png');
  expect(elementConfigs.map(el => el.templatePath)).toEqual([
    first, first, [first, path.join(baseDir, 'templates', 'other', 'b.png')],
  ]);
  expect(elementConfigs[2]?.variants).toBeUndefined();
});

test('defineScreen explains invalid template lists and conflicting states', () => {
  const define = (template: string[], variants?: Record<string, { template: string }>) =>
    defineScreen({ name: 'lab', baseDir: '.', elements: [{ name: 'save', template, ...(variants && { variants }) }] });
  expect(() => define([])).toThrow(/save.*non-empty/);
  expect(() => define(['one.png', ' '])).toThrow(/save.*non-empty/);
  expect(() => define(['one.png'], { loading: { template: 'two.png' } })).toThrow(/save.*template and variants/);
});

test('typed screens preserve absolute template paths and resolve relative alternatives', () => {
  const baseDir = path.join(os.tmpdir(), 'psv-typed');
  const files = ['a.png', 'b.png'].map(file => path.join(baseDir, 'templates', file));
  const config = defineTypedScreen({ baseDir, name: 'lab', elements: [
    { name: 'one', templatePath: files },
    { name: 'two', template: ['a.png', 'b.png'] },
  ] });
  expect(config.elementConfigs).toMatchObject([{ templatePath: files }, { templatePath: files }]);
});

test('a named variant resolves one or several images in both configuration helpers', () => {
  const baseDir = path.join(os.tmpdir(), 'psv-states');
  const variants = {
    ready: { template: 'ready.png', enabled: true },
    loading: { template: ['saving.png', 'saving-now.png'] as const, enabled: false },
  };
  const config = { baseDir, name: 'crm', elements: [{ name: 'save', variants }] };
  for (const helper of [defineScreen, defineTypedScreen]) {
    const screen = helper(config);
    const file = (name: string) => path.join(baseDir, 'templates', name);
    expect(screen.elementConfigs[0]?.variants).toEqual({
      ready: { template: file('ready.png'), enabled: true },
      loading: { template: [file('saving.png'), file('saving-now.png')], enabled: false },
    });
    expect(() => helper({ ...config, elements: [{ name: 'save', variants: { loading: { template: [] } } }] }))
      .toThrow(/save.loading.*non-empty/);
  }
});

test('rejects non-boolean flags in runtime and stored variants', () => {
  const enabled = 'false' as unknown as boolean;
  expect(() => defineScreen({ baseDir: '/screens', name: 'crm', elements: [
    { name: 'save', variants: { locked: { template: 'locked.png', enabled } } },
  ] })).toThrow(/save.locked.enabled.*boolean/);
  expect(() => storageElementConfig('/screens', {
    name: 'save', variants: { locked: { filename: 'locked.png', enabled } },
  })).toThrow(/save.locked.enabled.*boolean/);
});

test('defineScreen can reuse the authored value region for a floating input', () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psv-masked-'));
  try {
    const ocrRect = { x: 12, y: 16, width: 90, height: 20 };
    fs.writeFileSync(path.join(baseDir, 'index.json'), JSON.stringify({
      elements: [{ name: 'name', ocrRect, ocrSource: 'live' }],
    }));
    const { elementConfigs } = defineScreen({ name: 'form', baseDir, elements: [{
      name: 'name', type: ElementType.FIELD, template: ['idle.png', 'raised.png'],
      valueMask: { placeholder: 'idle.png' },
    }] });
    expect(elementConfigs[0]).toMatchObject({ ocrRect, ocrSource: 'live', valueMask: { placeholder: 'idle.png' } });
  } finally { fs.rmSync(baseDir, { recursive: true, force: true }); }
});
