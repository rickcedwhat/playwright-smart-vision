import { fileURLToPath } from 'node:url';
import { createFixture, Strategies } from '@rickcedwhat/playwright-smart-vision';
const test = createFixture();
test.use({
  viewport: { width: 600, height: 376 },
  deviceScaleFactor: 1,
  storageRoot: fileURLToPath(new URL('../../tools/example/', import.meta.url)),
  actionStrategies: { fill: Strategies.Fill.clearAndType() },
});
test.beforeEach(async ({ page }) => {
  const form = new URL('./form.html', import.meta.url);
  if (process.env.SAVE_FAILURE === '1') form.search = 'failure';
  await page.goto(form.href);
});
test('add customer', async ({ vision }) => {
  const crm = vision.screen('customer');
  const save = crm.element('save');
  const email = 'maya@example.com';
  await save.toBeDisabled();
  await crm.element('name').fill('Maya Chen');
  await save.toBeDisabled();
  await crm.element('email').fill(email);
  await save.toBeEnabled();
  await save.click();
  await save.toHaveVariant('saved');
});
