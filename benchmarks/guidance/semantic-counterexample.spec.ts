// Reviewer-owned diagnostic. One assertion intentionally fails; no authoring agent.
import { createFixture } from '@rickcedwhat/playwright-smart-vision';
const test = createFixture();
test.use({ storageRoot: './submission/screens' });

async function openMenu(page, screen) {
  await page.goto('/');
  await screen('desktop').element('crmIcon').dblclick();
  await screen('customers').element('newCustomer').click();
  const form = screen('new-customer');
  await form.element('contactMethod').toHaveValue('email');
  await form.element('contactMethod').click();
  return form;
}

test('incorrect guidance accepts phone text while email stays selected', async ({ page, screen }) => {
  const form = await openMenu(page, screen);
  await (await form.getByText('phone')).toBeVisible();
  // Confirm this passing visibility check accepted the deliberately wrong state.
  await form.element('contactMethod').toHaveValue('email');
});

test('bounded selected-value assertion rejects the same wrong state', async ({ page, screen }) => {
  const form = await openMenu(page, screen);
  await (await form.getByText('phone')).toBeVisible();
  await form.element('contactMethod').toHaveValue('phone');
});
