import { Strategies } from '@rickcedwhat/playwright-smart-vision';
import { test, expect } from './fixture.js';

async function openNewCustomer(page, vision) {
  await page.goto('/');
  const desktop = vision.screen('desktop');
  await desktop.waitFor();
  await desktop.element('crmIcon').click();
  const crm = vision.screen('crm-system');
  await crm.waitFor();
  await crm.element('newCustomer').click();
  const form = vision.screen('customer-information');
  await form.waitFor();
  return form;
}

test('navigates desktop → CRM → customer form', async ({ page, vision }) => {
  const form = await openNewCustomer(page, vision);
  await expect(page.locator('canvas#desktopCanvas')).toBeVisible();
  await form.element('save').toBeDisabled();
});

test('fills customer-information fields with Element.fill', async ({ page, vision }) => {
  const form = await openNewCustomer(page, vision);

  await form.element('firstName').fill('John');
  await form.element('lastName').fill('Smith');
  await form.element('phone').part('area').fill('555');
  await form.element('phone').part('prefix').fill('123');
  await form.element('phone').part('line').fill('4567');

  await form.element('firstName').toHaveValue('John');
  await form.element('lastName').toHaveValue('Smith');
  await form.element('phone').part('area').toHaveValue('555');
});

test('selects a contact method from the newly opened menu', async ({ page, vision }) => {
  const form = await openNewCustomer(page, vision);
  const contact = form.element('contactMethod');
  await contact.toHaveValue('email');
  await contact.selectOption('phone');
});

test('save getVariant is disabled and not enabled', async ({ page, vision }) => {
  const form = await openNewCustomer(page, vision);
  const save = form.element('save');

  expect(await save.getVariant()).toBe('disabled');
  await save.not.toHaveVariant('enabled');
  await save.not.toHaveVariant('loading');
});

test('save button cycles disabled → enabled → loading → disabled', async ({ page, vision }) => {
  const form = await openNewCustomer(page, vision);

  await form.element('save').toHaveVariant('disabled');

  await form.element('firstName').fill('Ada');
  await form.element('lastName').fill('Lovelace');

  await form.element('save').toHaveVariant('enabled');
  await form.element('save').click();
  await form.element('save').toHaveVariant('loading', { timeout: 2_000 });
  await form.element('save').toHaveVariant('disabled', { timeout: 4_000 });
});

test('searches for customer by VIN and loads data', async ({ page, vision }) => {
  await page.goto('/');

  const desktop = vision.screen('desktop');
  await desktop.waitFor();
  await desktop.element('crmIcon').click();

  const crm = vision.screen('crm-system');
  await crm.waitFor();

  // Confirm filtering and open the exact VIN below the Customers heading.
  const otherCustomer = await crm.getByText('Jane Doe', { strict: true });
  await crm.element('searchCustomers').fill('1HGBH');
  await otherCustomer.toBeHidden();
  const result = await crm.below('customers').getByText('1HGBH41JXMN109186', { strict: true });
  await result.click();

  // Customer form should open with data loaded
  const form = vision.screen('customer-information');
  await form.waitFor();

  // Verify customer data was loaded correctly via OCR
  await form.element('firstName').toHaveValue('John');
  await form.element('lastName').toHaveValue('Smith');
  await form.element('email').toHaveValue('john@example.com');
  await form.element('phone').part('area').toHaveValue('555');
  await form.element('phone').part('prefix').toHaveValue('123');
  await form.element('phone').part('line').toHaveValue('4567');
  await form.element('vin').toHaveValue('1HGBH41JXMN109186');
});


test('replaces a prefilled birth month with an explicit bounded keyboard strategy', async ({ page, vision }) => {
  const form = await openNewCustomer(page, vision);
  const month = form.element('birthdate').part('month');
  await month.fill('03');
  await month.toHaveValue('03');
  await month.fill('04', { strategy: Strategies.Fill.backspaceAndType({ maxLength: 2 }) });
  await month.toHaveValue('04');
});
