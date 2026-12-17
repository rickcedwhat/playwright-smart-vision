import { expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { getGlobalConfig } from '../src/configure.js';
import { addScreenHandler, createFixture } from '../src/index.js';

const message = readFileSync(new URL('./fixtures/crm-active-checkbox/checked.png', import.meta.url));
const test = createFixture().extend({
  storageRoot: async ({}, use, info) => {
    const dir = info.outputPath('screens', 'notice');
    mkdirSync(dir + '/templates', { recursive: true });
    writeFileSync(dir + '/blank.png', message);
    writeFileSync(dir + '/templates/message.png', message);
    writeFileSync(dir + '/index.json', JSON.stringify({
      elements: [{ name: 'message', type: 'label', filename: 'message.png' }],
    }));
    await use(info.outputPath('screens'));
  },
});

// Intentionally share a worker. Only the registry and callbacks could carry
// state between these pages. No test needs to unregister its own handlers.
test.describe.configure({ mode: 'serial' });
let previous: ReturnType<typeof getGlobalConfig>['storage'];
test.beforeAll(() => { previous = getGlobalConfig().storage; });
test.afterAll(() => { expect(getGlobalConfig().storage).toBe(previous); });

const calls: string[] = [];
const register = (name: string, times?: number) => addScreenHandler('notice.message', async () => {
  calls.push(name);
}, { noWaitAfter: true, ...(times === undefined ? {} : { times }) });
const show = '<body style="margin:0"><img src="data:image/png;base64,' + message.toString('base64') + '">';

test.describe('early exit', () => {
  test.beforeEach(() => { register('unused', 1); });
  test('exits without requesting vision or seeing a notice', async () => {
    expect(calls).toEqual([]);
  });
});

test('one-shot, repeating and manually removed registrations are independent', async ({ page, vision }) => {
  register('once', 1);
  register('repeat');
  const remove = register('removed');
  remove();
  await page.setContent(show);
  const notice = vision.screen('notice');
  await notice.refresh();
  await notice.refresh();
  expect(calls).toEqual(['once', 'repeat', 'repeat']);
  register('never fired', 1);
});

test('a new page cannot fire the preceding test’s handlers', async ({ page, vision }) => {
  calls.length = 0;
  register('current', 1);
  await page.setContent(show);
  await vision.screen('notice').refresh();
  expect(calls).toEqual(['current']);
});
