// Reviewer-owned diagnostic. One assertion intentionally fails; no authoring agent.
import { createFixture } from '@rickcedwhat/playwright-smart-vision';
const test = createFixture();
test.use({ storageRoot: './submission/screens' });

async function openMenu(page, vision) {
  await page.goto('/');
  await vision.screen('desktop').element('crmIcon').dblclick();
  await vision.screen('customers').element('newCustomer').click();
  const form = vision.screen('new-customer');
  await form.element('contactMethod').toHaveValue('email');
  await form.element('contactMethod').click();
  return form;
}

test('incorrect guidance accepts phone text while email stays selected', async ({ page, vision }) => {
  const form = await openMenu(page, vision);
  await (await form.getByText('phone')).toBeVisible();
  // Confirm this passing visibility check accepted the deliberately wrong state.
  await form.element('contactMethod').toHaveValue('email');
});

test('bounded selected-value assertion rejects the same wrong state', async ({ page, vision }) => {
  const form = await openMenu(page, vision);
  await (await form.getByText('phone')).toBeVisible();
  await form.element('contactMethod').toHaveValue('phone');
});
