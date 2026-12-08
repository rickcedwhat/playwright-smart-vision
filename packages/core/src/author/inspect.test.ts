import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { inspectLibrary } from './inspect.js';

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'psv-inspect-'));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

async function write(name: string, content = '') {
  const file = path.join(root, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

it('lists applied elements, variants and previews alongside capture-only screens', async () => {
  await write('inventory/index.json', JSON.stringify({ elements: [{
    name: 'save', type: 'button', filename: 'save.png', section: 'section.png',
    variants: { disabled: { filename: 'save-disabled.png' } },
    parts: [{ name: 'label' }],
  }] }));
  for (const asset of ['blank.png', 'first-pass.json', 'boxes.json', 'templates/save.png', 'templates/save-disabled.png', 'templates/section.png']) {
    await write('inventory/' + asset);
  }
  await write('draft/blank.png');
  await write('unrelated/notes.txt');
  expect(await inspectLibrary({ storageRoot: root })).toEqual({ screens: [
    { name: 'draft', preview: 'draft/blank.png', elements: [], issues: [] },
    {
      name: 'inventory',
      index: 'inventory/index.json',
      firstPass: 'inventory/first-pass.json',
      boxes: 'inventory/boxes.json',
      preview: 'inventory/blank.png',
      elements: [{
        name: 'save',
        type: 'button',
        parts: [{ name: 'label' }],
        sectionPreview: 'inventory/templates/section.png',
        appearances: [
          { preview: 'inventory/templates/save.png' },
          { variant: 'disabled', preview: 'inventory/templates/save-disabled.png' },
        ],
      }],
      issues: [],
    },
  ] });
});

it('reports invalid metadata and unavailable previews without following outside paths', async () => {
  await write('broken/index.json', '{bad json}');
  await write('broken/blank.png');
  await write('another/blank.png');
  await write('inventory/blank.png');
  await write('inventory/index.json', JSON.stringify({ elements: [null, {
    name: 'save', filename: '../not-there.png', parts: { name: 'label' },
    variants: { escaped: { filename: 'outside.png' }, missing: { filename: 'missing.png' } },
  }] }));
  await fs.mkdir(path.join(root, 'inventory/templates'));
  await fs.symlink(path.join(root, 'another/blank.png'), path.join(root, 'inventory/templates/outside.png'));

  const { screens } = await inspectLibrary({ storageRoot: root });
  expect(screens.find(screen => screen.name === 'broken')?.issues).toEqual([
    { asset: 'index.json', message: 'Invalid JSON' },
  ]);
  const inventory = screens.find(screen => screen.name === 'inventory');
  expect(inventory?.elements[0]?.appearances).toEqual([{}, { variant: 'escaped' }, { variant: 'missing' }]);
  expect(inventory?.issues).toEqual([
    { asset: 'index.json elements[0]', message: 'Expected a named element' },
    { asset: 'index.json elements[1] (save)', message: 'Expected an array of parts' },
    { asset: 'index.json elements[1] (save) default template: ../not-there.png', message: 'Asset escapes its screen directory' },
    { asset: 'index.json elements[1] (save) escaped: outside.png', message: 'Asset escapes its screen directory' },
    { asset: 'index.json elements[1] (save) missing: missing.png', message: 'ENOENT' },
  ]);
});
