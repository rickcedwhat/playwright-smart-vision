import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineScreen } from '../screen-config.js';
import { discoverTemplates } from './discover.js';

let baseDir: string;
let root: string;

beforeEach(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psv-discover-'));
  root = path.join(baseDir, 'templates');
  fs.mkdirSync(root);
});
afterEach(() => fs.rmSync(baseDir, { recursive: true, force: true }));

// Content validation is separate. Discovery only reads directory entries.
function add(...files: string[]) {
  for (const file of files) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file);
  }
}

it('groups one screen deterministically and feeds defineScreen without writing anything', () => {
  add('title.wide.png', 'title.png', 'save/ready.png', 'save/loading.new.png',
    'save/loading.classic.png', 'first-name.PNG', 'README.md', '.hidden.png', '.history/old.png');
  fs.writeFileSync(path.join(baseDir, 'blank.png'), 'reference');
  const before = fs.readdirSync(baseDir, { recursive: true });
  const elements = discoverTemplates(baseDir);
  expect(elements).toEqual([
    { name: 'first-name', template: 'first-name.PNG' },
    { name: 'save', variants: {
      loading: { template: ['save/loading.classic.png', 'save/loading.new.png'] },
      ready: { template: 'save/ready.png' },
    } },
    { name: 'title', template: ['title.png', 'title.wide.png'] },
  ]);
  expect(discoverTemplates(baseDir)).toEqual(elements);
  const screen = defineScreen({ name: 'crm', baseDir, elements });
  expect(screen.elementConfigs[1]?.variants?.loading?.template).toEqual([
    path.join(root, 'save/loading.classic.png'), path.join(root, 'save/loading.new.png'),
  ]);
  expect(fs.readdirSync(baseDir, { recursive: true })).toEqual(before);
  expect(fs.readFileSync(path.join(root, 'title.png'), 'utf8')).toBe('title.png');
});

it.each(['index.json', 'first-pass.json'])('does not infer states from Apply output beside %s', file => {
  fs.writeFileSync(path.join(baseDir, file), '{}');
  add('save/ready.png');
  expect(() => discoverTemplates(baseDir)).toThrow(/inspectLibrary/);
});

it.each([
  [['save.png', 'save/loading.png'], /save.png.*save\//],
  [['save.dark.png', 'Save/loading.png'], /save.dark.png.*Save\//],
  [['Save.new.png', 'save.png'], /case conflict/],
  [['save/ready.png', 'save/Ready.old.png'], /case conflict/],
  [['save/dark/loading.png'], /Nested.*save\/dark/],
  [['save/README.md'], /No variant PNG/],
  [['save/constructor.png'], /Invalid.*constructor/],
  [['title..png'], /Invalid.*title\.\.png/],
  [['title.a.b.png'], /Expected.*title.a.b/],
  [['NUL.png'], /Invalid.*NUL/],
  [['README.md'], /No template PNG/],
] as const)('rejects ambiguous or unsupported layout %j', (files, message) => {
  add(...files);
  expect(() => discoverTemplates(baseDir)).toThrow(message);
});

it('rejects file, folder and templates root symlinks', () => {
  add('save/ready.png');
  fs.symlinkSync('missing.png', path.join(root, 'save/other.png'));
  expect(() => discoverTemplates(baseDir)).toThrow(/symlinks.*other.png/);
  fs.unlinkSync(path.join(root, 'save/other.png'));
  fs.symlinkSync('save', path.join(root, 'other'), 'dir');
  expect(() => discoverTemplates(baseDir)).toThrow(/symlinks.*other/);
  fs.renameSync(root, path.join(baseDir, 'original'));
  fs.symlinkSync('original', root, 'dir');
  expect(() => discoverTemplates(baseDir)).toThrow(/symlinks.*templates/);
});
