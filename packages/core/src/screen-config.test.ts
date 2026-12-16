import { test, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { storageElementConfig } from './configure.js';
import { defineTypedScreen } from './typed-screen.js';
import { defineScreen } from './screen-config.js';
import { ElementType } from './types.js';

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
