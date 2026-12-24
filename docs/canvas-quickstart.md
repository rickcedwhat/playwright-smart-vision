# Canvas Quick Start

Use Smart Vision to open the canvas CRM, enter a last name on the customer
form, and read it back with OCR. You will reuse the demo's saved navigation
templates and author the customer form yourself.

**Before you start**, have a Smart Vision checkout for the demo and
navigation screens, Node.js 22 and npm. Install the public **@next**
prerelease in a separate test project. Stable 0.5.0 uses the older
`screen` fixture and cannot run this `vision.screen()` example.
Template Manager is optional and uses a tarball built from the checkout.

## 1. Start the demo and install the test dependencies

From a checkout of this repository, start the demo and leave it running:

```sh
PORT=49319 node packages/demo-app/server.mjs
```

In another terminal, set `PSV_DEMO` to the absolute path of that checkout.
Create a new project outside the checkout, then run:

```sh
npm init -y
npm install -D --save-exact @playwright/test@1.65.2 @rickcedwhat/playwright-smart-vision@next
npx playwright install chromium
mkdir -p screens
cp -R "$PSV_DEMO/packages/demo-tests/screens/desktop" "$PSV_DEMO/packages/demo-tests/screens/crm-system" screens/
```

Use a Smart Vision build with the `vision.screen()` fixture. The `next`
tag provides the latest prerelease. The first OCR run may download language
data.

## 2. Capture the empty customer form

Create `quickstart.spec.mjs` with this setup. It opens the customer form
before each test. Keep it in place for both capture and verification.

```js
import { createFixture, Strategies } from '@rickcedwhat/playwright-smart-vision';

const test = createFixture();
test.use({
  viewport: { width: 1200, height: 800 },
  deviceScaleFactor: 1,
  storageRoot: './screens',
  actionStrategies: { fill: Strategies.Fill.clearAndType() },
});

test.beforeEach(async ({ page, vision }) => {
  await page.goto('http://127.0.0.1:49319');
  const desktop = vision.screen('desktop');
  await desktop.waitFor();
  await desktop.element('crmIcon').click();

  const crm = vision.screen('crm-system');
  await crm.waitFor();
  await crm.element('newCustomer').click();
});
```

Append this **one-time setup** to the file. A pass here means you captured
the blank screen. Step 4 replaces this block with the actual assertion.

```js
test('capture the empty customer form', async ({ page }) => {
  await page.screenshot({ path: 'screens/customer-form/blank.png' });
});
```

```sh
npx playwright test quickstart.spec.mjs
```

Open `screens/customer-form/blank.png` to confirm the empty Customer
Information form is visible.

## 3. Detect and name the Last Name field

Create `detect.mjs`:

```js
import { configure } from '@rickcedwhat/playwright-smart-vision/configure';
import { detectScreen } from '@rickcedwhat/playwright-smart-vision/author';

await configure({ storage: { root: './screens' } });
const { boxesPath, annotatedPath } = await detectScreen('customer-form');
console.log(boxesPath, annotatedPath);
```

Run `node detect.mjs`. Open `screens/customer-form/boxes-annotated.png`
and use `boxes.json` to confirm the IDs for the empty **Last Name** field
and its label. The label helps distinguish this field from similar empty
fields. The read region covers the value inside the field.

Create `apply.mjs`:

```js
import { configure } from '@rickcedwhat/playwright-smart-vision/configure';
import { applyScreen } from '@rickcedwhat/playwright-smart-vision/author';

const [fieldArg, referenceArg, mode, ...extra] = process.argv.slice(2);
const boxId = Number(fieldArg);
const referenceId = Number(referenceArg);
if (![boxId, referenceId].every(id => Number.isInteger(id) && id > 0)
    || (mode !== undefined && mode !== '--caption-box') || extra.length) {
  throw new Error('Usage: node apply.mjs <field box ID> <label ID or caption box ID> [--caption-box]');
}
const caption = mode === '--caption-box';

await configure({ storage: { root: './screens' } });
applyScreen('customer-form', {
  screen: { name: 'customer-form' },
  elements: [{
    name: 'lastName',
    type: 'field',
    boxIds: caption ? [boxId, referenceId] : [boxId],
    ...(caption ? {} : { labelIds: [referenceId] }),
  }],
});
```

On the verified capture the field box is `5` and the label is `3`. Use the
IDs from your capture if they differ.

```sh
node apply.mjs 5 3
```

If Detect misses the label, add a tight box around the visible caption
with Template Manager's **Draw**, or append a measured
`{ id, x, y, width, height }` entry with a new ID to `boxes.json`'s
`boxes` array. Keep the caption box under 85% of the field box’s height so the generated
OCR region stays inside the field. If the field box is also
missing, add it the same way. For example, if your new caption box is
`23`, apply with:

```sh
node apply.mjs 5 23 --caption-box
```

Review the saved `first-pass.json`, the runtime `index.json`, and the
generated PNG under `screens/customer-form/templates/`. Keep the blank
capture, detection output, and authored definition with the templates so
someone else can review and regenerate them.

## 4. Run the test and inspect a failure

In `quickstart.spec.mjs`, keep the setup through `test.beforeEach` and
**replace** the capture test with the following test. This version never
rewrites the reference image. Use this version in CI.

```js
test('reads a name entered in the canvas customer form', async ({ page, vision }) => {
  const form = vision.screen('customer-form');
  await form.waitFor();
  const lastName = form.element('lastName');
  await lastName.fill('Ada');
  // Move the canvas caret out of the field before running OCR.
  await page.keyboard.press('Tab');
  await lastName.toHaveValue('Ada');
});
```

```sh
npx playwright test quickstart.spec.mjs --trace on
```

The test should pass after typing `Ada` and reading the visible field value.
To see the diagnostic path, change only `toHaveValue('Ada')` to
`toHaveValue('Grace', { timeout: 1000 })` and run it again. Open the trace
from that run:

```sh
npx playwright show-trace test-results/*/trace.zip
```

Select the failed `toHaveValue` step. The error shows expected `Grace`
and actual `Ada`. The filmstrip shows the form as it appeared during the
test. Restore the original assertion after inspecting the trace.

## Optional visual authoring with Template Manager

See the [Template Manager guide](template-manager.md) for reviewing templates and debugging reads.

Use the [standalone startup commands](existing-project-quickstart.md#3-open-template-manager-on-the-same-folder)
from your test project. Set `PSV_CHECKOUT` to the same checkout as
`PSV_DEMO`. This builds a tools tarball pinned to the exact core version
installed in step 1 and opens the same `./screens` folder.

Open the URL printed by the command. Open `customer-form`, choose **Detect
boxes**, and assign the **Last Name** box and label to a field named
`lastName`. Choose **Apply screen changes** to generate the runtime index
and template, then continue to step 4.

## Next exercise

[Try Appearance Lab](appearance-quickstart.md) in a separate project
built from a checkout containing that guide. See a passing state check
and a failing theme check without changing this walkthrough's dependencies.
