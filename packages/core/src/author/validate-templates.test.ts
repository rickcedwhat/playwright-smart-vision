import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { defineScreen } from '../screen-config.js';
import { validateScreenTemplates } from './validate-templates.js';

let baseDir: string;
let root: string;
function image(width = 16) {
  const png = new PNG({ width, height: 16 });
  png.data.fill(255);
  for (let i = 0; i < width * 16; i++) png.data[i * 4] = (i % 16) ** 2;
  return PNG.sync.write(png);
}
beforeEach(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psv-validation-'));
  root = path.join(baseDir, 'templates');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(baseDir, 'blank.png'), image(32));
  fs.writeFileSync(path.join(root, 'save.png'), image());
});
afterEach(() => fs.rmSync(baseDir, { recursive: true, force: true }));
const screen = (elements: Parameters<typeof defineScreen>[0]['elements']) =>
  defineScreen({ name: 'form', baseDir, elements });

it('checks authored paths and sections and reports unused images separately', async () => {
  fs.writeFileSync(path.join(root, 'bad.png'), 'not an image');
  const form = screen([{ name: 'ok', template: ['missing.png', 'bad.png'], section: 'parent.png' }]);
  expect(await validateScreenTemplates(form)).toMatchObject([
    { severity: 'error', file: 'templates/parent.png' },
    { severity: 'error', file: 'templates/missing.png' },
    { severity: 'error', file: 'templates/bad.png' },
    { severity: 'warning', file: 'templates/save.png' },
  ]);
});

it('allows sharing across controls but rejects identical pixels in competing states', async () => {
  fs.writeFileSync(path.join(root, 'other.png'), image());
  const issues = await validateScreenTemplates(screen([
    { name: 'another', template: 'save.png' },
    { name: 'save', variants: { ready: { template: 'save.png' }, busy: { template: 'other.png' } } },
  ]));
  expect(issues).toMatchObject([
    { severity: 'warning' }, { severity: 'error', message: expect.stringMatching(/save.busy.*save.ready/) },
  ]);
});

it('rejects escaping paths and linked directories without scanning their contents', async () => {
  fs.symlinkSync(baseDir, path.join(root, 'loop'), 'junction');
  const issues = await validateScreenTemplates(screen([
    { name: 'save', template: ['save.png', '../blank.png', 'loop/blank.png'] },
  ]));
  expect(issues.map(issue => issue.file)).toEqual(['blank.png', 'templates/loop/blank.png', 'templates/loop']);
  expect(issues.every(issue => issue.severity === 'error')).toBe(true);
});

it('flags stale readiness after an element rename', async () => {
  const form = screen([{ name: 'submit', template: 'save.png' }]);
  for (const ready of ['save', ['save'], { any: ['submit', 'save'] }]) {
    expect(await validateScreenTemplates({ ...form, ready })).toMatchObject([
      { file: 'ready', message: expect.stringContaining('save') },
    ]);
  }
});

it('rejects unsupported PNG headers before decoding', async () => {
  const form = screen([{ name: 'save', template: 'save.png' }]);
  const bytes = image();
  const file = path.join(root, 'save.png');
  fs.writeFileSync(file, Buffer.concat([bytes.subarray(0, 33), bytes.subarray(8)]));
  expect(await validateScreenTemplates(form)).toMatchObject([{ message: expect.stringContaining('Repeated PNG header') }]);
  bytes[28] = 1;
  fs.writeFileSync(file, bytes);
  expect(await validateScreenTemplates(form)).toMatchObject([{ message: expect.stringContaining('interlacing') }]);
});

it('rejects stale theme references, empty themes and unknown landmarks', async () => {
  const form = screen([{ name: 'save', template: 'save.png' }]);
  form.themes = { empty: {}, dark: { save: 'missing' }, light: { old: 'save' }, valid: { save: 'save' } };
  expect((await validateScreenTemplates(form)).map(issue => issue.file)).toEqual(['themes.empty', 'themes.dark', 'themes.light']);
});

it('requires at least one explicit readiness target but accepts the default', async () => {
  const form = screen([{ name: 'save', template: 'save.png' }]);
  expect(await validateScreenTemplates(form)).toEqual([]);
  for (const ready of [[], { any: [] }]) {
    expect(await validateScreenTemplates({ ...form, ready })).toMatchObject([
      { severity: 'error', file: 'ready', message: expect.stringContaining('at least one') },
    ]);
  }
});
