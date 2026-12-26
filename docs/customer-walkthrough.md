# Testing the Save button

The [homepage](https://rickcedwhat.github.io/playwright-smart-vision/) simulates a test. Here’s the same canvas form running under **Playwright**. Watch the lock stay on after the name goes in. Save unlocks once both fields have text.

[![The Playwright run ends with Maya Chen, maya@example.com and a green Saved button.](customer-media/confirmation.png)](customer-media/run.mp4)

*6 seconds · Recorded in Chromium with actions slowed for readability. The fixture handles real mouse and keyboard events. It has no database.*

## Pick three targets

To follow along with the finished screen, [open an editable copy](template-manager.md#try-the-customer-form-in-a-new-folder).

To build your own, start with an **empty** form. In [Template Manager](template-manager.md), import the screenshot as `customer`, then choose **Detect boxes**. Here’s what Detect found on this capture.

![Five red boxes surround the window title, the sun, two inputs and Save.](customer-media/detected.png)

Five boxes, including the sun. Only three matter for this test. The two input outlines look identical, so include each label in its template. Leave the customer's data out.

**What to ask an agent**

> Use the customer capture. Name the fields `name` and `email` and include their labels. Keep one `save` button. Capture it locked, ready and saved. Show me the crops before accepting them.

## Review the agent’s work

For this run, the agent paired each field with its detected label and captured the three Save states separately. Open **Elements** and select each name. The gold outline shows its template. Check the red click point and the images in the inspector.

[![Template Manager showing Save selected, its click point and three appearance images.](customer-media/inspector.png)](customer-media/inspect.mp4)

*16 seconds · Template Manager recording. Switch from Screenshot to Boxes, then Elements. Compare the two labeled fields and the three Save images. Use fullscreen for a closer look.*

Here, box 5 is the button. Use the ID from your own capture. The [screen definition](../packages/tools/example/customer/first-pass.json) gives the images meaning. The lock means disabled. The blue button accepts a click. The green confirmation ends this flow.

```json
{
  "name": "save",
  "type": "button",
  "boxIds": [5],
  "variants": {
    "disabled": { "filename": "save/disabled.png", "enabled": false },
    "ready": { "filename": "save/ready.png", "enabled": true },
    "saved": { "filename": "save/saved.png", "enabled": false }
  }
}
```

## Check the transition

The [test](../packages/demo-tests/customer-walkthrough/customer.spec.mjs) uses the same element throughout. The second disabled check catches a button that unlocks too soon.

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

## Would it catch a failed save?

**Our first run missed the failure.** We made the form display “Save failed” after the click. Playwright still reported a pass. This is the screenshot from that run.

![Both fields are filled but the red button says Save failed.](customer-media/failed.png)

The first set of button images included a thin white margin. We cropped all three again to the edges of the button and reran the same test. Compare the white border around the first reference with the tighter second one.

| First crop · 144 × 43 | Revised crop · 139 × 38 |
| --- | --- |
| ![Saved with surrounding white margin](customer-media/wide-saved.png) | ![Saved cropped at the button edge](../packages/tools/example/customer/templates/save/saved.png) |
| Missed the failure | Caught the failure |

The working form still passed. On the broken form, the revised `saved` image scored **0.544**, below the **0.8** threshold. Here’s the first line of the error.

```text
Element "save" does not have variant "saved". Actual: "none".
```

There’s no template for the error, so `none` means no known state matched. Keep this failure visible. Adding the red button as another way to match `saved` would hide the bug.

**Repeat this check after a redesign.** Ask the agent to show the revised images against both a successful and a failed save. A passing test alone would have missed this mistake.

What if the button says Saved but the change went to the wrong record? [Compare four runs with two customers](two-customers.md).

## Run it locally

From a checkout of the repository with Node 22 and pnpm installed, use the included [canvas fixture](../packages/demo-tests/customer-walkthrough/form.html) and reviewed templates. This example uses the workspace build. We recorded it on macOS. Font differences on another system may require recapturing the images.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @playwright-smart-vision/demo-tests exec playwright install chromium
cd packages/demo-tests
pnpm exec playwright test -c customer-walkthrough customer.spec.mjs
```

Run the negative control separately. Expect the final `saved` assertion to fail. An earlier failure means the test never reached the check.

```sh
SAVE_FAILURE=1 pnpm exec playwright test -c customer-walkthrough customer.spec.mjs
```

To review the same images without editing the test fixtures, stay in this
directory and run the following once. Select **customer** at the printed URL.

```sh
node ../tools/cli.mjs example ./sample-screens
node ../tools/cli.mjs --dir ./sample-screens --port 0
```
