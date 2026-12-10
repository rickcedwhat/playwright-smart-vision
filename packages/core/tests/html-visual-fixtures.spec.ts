import { expect, type Page, type TestInfo } from '@playwright/test';
import { createFixture, ElementType, Strategies, type ScreenConfig } from '../src/index.js';

const test = createFixture();
const fixturePath = '/contact-preferences.html';

// These rectangles author crops from the reference screenshot. At runtime Smart
// Vision locates the templates again, including after the form moves.
async function captureReference(page: Page, info: TestInfo): Promise<ScreenConfig> {
  await page.goto(fixturePath);
  const blankScreenPath = info.outputPath('contact-preferences.png');
  const nameTemplate = info.outputPath('name-label.png');
  const countryTemplate = info.outputPath('country-label.png');
  const saveTemplate = info.outputPath('save.png');

  await page.screenshot({ path: blankScreenPath });
  await page.screenshot({ path: nameTemplate, clip: { x: 72, y: 112, width: 116, height: 26 } });
  await page.screenshot({ path: countryTemplate, clip: { x: 72, y: 208, width: 92, height: 26 } });
  await page.screenshot({ path: saveTemplate, clip: { x: 72, y: 394, width: 132, height: 40 } });

  return {
    name: 'contact-preferences',
    blankScreenPath,
    elementConfigs: [
      {
        name: 'fullName', type: ElementType.FIELD, templatePath: nameTemplate, ocrSource: 'live',
        ocrRect: { x: 8, y: 39, width: 232, height: 25 },
      },
      {
        name: 'country', type: ElementType.DROPDOWN, templatePath: countryTemplate, ocrSource: 'live',
        ocrRect: { x: 8, y: 39, width: 216, height: 25 },
      },
      { name: 'save', type: ElementType.BUTTON, templatePath: saveTemplate },
    ],
  };
}

test('fills and submits a native form through visual targets', async ({ page, vision }, info) => {
  const reference = await captureReference(page, info);
  await page.goto(fixturePath + '#moved');
  const form = vision.screen(reference);
  const fullName = form.element('fullName');

  await fullName.toHaveValue('Taylor');
  await fullName.fill('Ada');
  await fullName.toHaveValue('Ada');
  await form.element('save').click();

  await test.step('Evaluator verifies the submitted name and default country', async () => {
    await expect(page.getByRole('textbox', { name: 'Full name' })).toHaveValue('Ada');
    await expect(page.locator('output')).toHaveText('Saved Ada (MX)');
  });
});

test('selects a custom dropdown option by pixels after the form moves', async ({ page, vision }, info) => {
  const reference = await captureReference(page, info);
  await page.goto(fixturePath + '#moved');
  const form = vision.screen(reference);
  const country = form.element('country');

  await country.toHaveValue('Mexico');
  await country.click();
  await (await form.getByText('Canada')).toBeVisible();
  // Seeing Canada in the open menu must not satisfy the selected-value assertion.
  await expect(country.toHaveValue('Canada', { timeout: 0 })).rejects.toThrow(/Actual: "Mexico"/);
  await country.click();

  // Relative to the matched value region, so the menu search travels with the control.
  const strategy = Strategies.SelectOption.visualMenu({ x: -8, y: 37, width: 260, height: 74 });
  await country.selectOption('Canada', { strategy });
  await country.toHaveValue('Canada');
  await form.element('save').click();

  await test.step('Evaluator verifies the submitted country code', async () => {
    await expect(page.locator('input[name="country"]')).toHaveValue('CA');
    await expect(page.locator('output')).toHaveText('Saved Taylor (CA)');
  });
});
