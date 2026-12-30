// Supervisor diagnostic only. Run in the frozen CRM consumer with a copy of
// the second author's screens. This is not the author's test or a full replay.
import { createFixture, Strategies } from '@rickcedwhat/playwright-smart-vision';

const test = createFixture();
test.use({
  storageRoot: './submission/screens',
  actionStrategies: {
    fill: Strategies.Fill.clearAndType(),
    selectOption: Strategies.SelectOption.visualMenu(),
  },
});

test.beforeEach(async ({ page, vision }) => {
  await page.goto('/');
  await vision.screen('desktop').element('crmSystem').dblclick();
  await vision.screen('customer-list').waitFor();
});

test('Ada checks Active, selects phone and saves', async ({ vision }) => {
  await vision.screen('customer-list').element('newCustomer').click();
  const form = vision.screen('customer-form');
  await form.waitFor();
  const save = form.element('save');
  await save.toBeDisabled();
  await form.element('firstName').fill('Ada');
  await form.element('lastName').fill('Lovelace');
  await form.element('email').fill('ada@example.test');
  const phone = form.element('phone');
  await phone.part('area').fill('555');
  await phone.part('prefix').fill('010');
  await phone.part('line').fill('1234');

  const active = form.element('activeCustomer');
  await active.toBeUnchecked();
  await active.check();
  await active.toBeChecked();
  const contact = form.element('contactMethod');
  await contact.toHaveValue('email');
  await contact.selectOption('phone');
  await contact.toHaveValue('phone');
  await save.toBeEnabled();
  await save.click();
  await save.toHaveVariant('loading');
  await save.toBeDisabled();
});

test('Open John by VIN and verify both checkboxes and contact preference', async ({ vision }) => {
  const list = vision.screen('customer-list');
  await list.element('searchVin').fill('1HGBH');
  const result = await list.below('vinHeader').getByText('1HGBH41JXMN109186', { strict: true });
  await result.click();
  const form = vision.screen('customer-form');
  await form.waitFor();
  await form.element('firstName').toHaveValue('John');
  await form.element('lastName').toHaveValue('Smith');
  await form.element('activeCustomer').toBeChecked();
  await form.element('doNotCall').toBeUnchecked();
  await form.element('contactMethod').toHaveValue('email');
});
