# Is Smart Vision a good fit?

Open your app in Playwright Inspector and pick the Save button. If Inspector selects the button, start with `getByRole('button', { name: 'Save changes' })`. If it selects the **entire canvas** no matter where you click, Smart Vision can find the button in a screenshot.

That includes a desktop streamed into a browser. Playwright controls the browser tab, so you still need a browser-accessible session. In a mixed app, keep using ordinary locators for the surrounding page.

## What the homepage test checks

The [interactive example](https://rickcedwhat.github.io/playwright-smart-vision/) draws a customer form. A locked Save button should stay disabled until both fields are filled. Clicking it should produce a visible confirmation.

```ts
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
```

Watch the [same customer form run under Playwright](customer-walkthrough.md) and see how a loose crop hid a failed save.

This excerpt assumes the form is open and the project already defines the `customer` screen. The homepage simulates the steps in your browser. The [canvas quickstart](canvas-quickstart.md) runs a real Playwright test against a separate CRM demo and reads a field back with OCR.

**What does “enabled” mean here?** A canvas has no disabled attribute for this button. You save images of its locked and ready states and set `enabled` to false or true on those variants. The assertion checks the state it recognizes. The click and confirmation test the behavior. To check persistence, [reopen the form and verify both records](two-customers.md).

## Try to break it

In the [playground](https://rickcedwhat.github.io/playwright-smart-vision/?playground), move the window and compare Smart Vision with a fixed click. Then select **Skip “Saving…” state** and run Smart Vision again. The last frame still says Saved. The test fails because this example explicitly requires a progress indicator. Only assert that intermediate state if your product promises it.

For a real run with deliberate defects, follow [Appearance Lab](appearance-quickstart.md).

## What will the team maintain?

- **A screen definition and small images.** Capture a stable label or outline. Keep changing values out of the match and check them separately. Review proposed crops in [Template Manager](template-manager.md).
- **A decision when the design changes.** Moving the same pixels usually needs no edit. If two labels are valid, keep both appearances for the same state. If a redesign replaces the old one, retire the old image. If a change is unexpected, investigate before accepting it.
- **A reproducible environment.** Check browser scale, fonts and theme in CI. If two Save buttons look alike, verify which record changed. A button that says Saved can still belong to the wrong form. Verify the result of an action and [inspect a failed lookup](../packages/core/README.md#debug-a-failed-lookup) before lowering a threshold.
- **A policy for screenshots.** Use synthetic data. Check templates, traces and screenshots before sharing. [Review notes keep their own PNGs](template-manager.md#where-feedback-lives) even after you delete a template. Matching runs locally. An optional coding agent may send whatever you share to its provider.

## Where to start

Use the [sample CRM](canvas-quickstart.md) to learn the workflow, or [add one flow to your project](existing-project-quickstart.md). For a first trial, choose a task with a visible outcome. Deliberately break that outcome once so you know what your test will catch.
