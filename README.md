# @rickcedwhat/playwright-smart-vision

Computer-vision and OCR-based element assertions for Playwright — local, fast, no GPT Vision required.

## Overview

`playwright-smart-vision` lets you write Playwright tests against applications where DOM access is unavailable or unreliable:

- 🖥️ **Desktop applications** (Electron, native apps via RDP/VNC)
- 🌐 **Remote sessions** (Citrix, RDP, VNC, browser-in-browser)
- 📱 **Embedded WebViews** where standard locators fail
- 🎨 **Canvas-rendered UIs** (games, drawing apps, custom widgets)
- 🏢 **Legacy applications** without modern web APIs

Uses **OpenCV** for template matching and **Tesseract.js** for OCR — all running locally with no external API calls or cloud dependencies.

## Features

✅ **Visual element location** - Find buttons, fields, and UI elements via template matching  
✅ **OCR text extraction** - Read field values, labels, and messages  
✅ **Intelligent interactions** - Click, fill, and verify without DOM access  
✅ **Playwright-native API** - Familiar `.toHaveText()`, `.fill()`, `.click()` patterns  
✅ **Local-first** - No GPT Vision, no cloud APIs, runs completely offline  
✅ **Template Manager** - Visual authoring tool for creating screen configs  

## Installation

```sh
npm install -D @playwright/test @rickcedwhat/playwright-smart-vision
npx playwright install chromium
```

The first OCR run may download the selected language data. A consumer with
Playwright and Smart Vision already installed can start at the Quick Start.

## Quick Start

### 1. Capture and review a screen

Open the app and save a reference screenshot of the state your test starts
from. For a new form, capture it before entering test data. Save the PNG as
`screens/customer-form/blank.png`, or use **Capture / import** in Template
Manager and name it `customer-form`.

The standalone Template Manager is optional. Its `smart-vision` command comes
from the separate `@rickcedwhat/playwright-smart-vision-tools` package. While
the tools package is unpublished, use a matched pair of core and tools
tarballs. From your test project, run:

```sh
npm install -D /path/to/core.tgz /path/to/tools.tgz
npm exec -- smart-vision --dir ./screens
```

Open the URL printed by the command. To build the tarballs from a Smart Vision
checkout, run `pnpm install`, `pnpm build`, then `pnpm pack` in
`packages/core` and `packages/tools`. Pack both from the same checkout so the
tools package's core dependency matches. Use the filenames printed by
`pnpm pack` in the install command. From the checkout, `pnpm tm` also opens
the development workspace. With just the core package, use the script in
step 2.

### 2. Detect, name, and apply the targets

Click **Detect boxes** in Template Manager, or run a one-off script from
your project root:

```js
// detect.mjs
import { configure } from '@rickcedwhat/playwright-smart-vision/configure';
import { detectScreen } from '@rickcedwhat/playwright-smart-vision/author';

await configure({ storage: { root: './screens' } });
const { boxesPath, annotatedPath } = await detectScreen('customer-form');
console.log(boxesPath, annotatedPath);
```

Run `node detect.mjs` and inspect the annotated PNG. Detect proposes boxes
and OCR labels. If a label or title is missing or incomplete, use **Draw**
or `writeBoxes()` to add a measured rectangle from the screenshot. For a
text field, use a stable label or border as the anchor and keep the changing
value in its read region. Give the targets semantic names in
`first-pass.json`, then apply the definition. If a coding agent writes the
definition on disk, use **Reload** to inspect it and **Apply screen changes**
in the standalone workspace, or run `applyScreen('customer-form')`.

For an agent, point it at the installed
`skills/psv-authoring/SKILL.md` and `skills/psv-test-writing/SKILL.md` under
`node_modules/@rickcedwhat/playwright-smart-vision/`. Keep the reference PNG,
`boxes.json`, `first-pass.json`, and generated templates together so a
reviewer can inspect or regenerate the screen.

### 3. Write and run one visual test

This example expects a screen named `customer-form` with targets named
`firstName` and `save`. Point the URL and names at your own app and library.
Use a post-action assertion that matches what your app actually shows.

```ts
import { createFixture, Strategies } from '@rickcedwhat/playwright-smart-vision';

const test = createFixture();
test.use({
  storageRoot: './screens',
  actionStrategies: { fill: Strategies.Fill.clearAndType() },
});

test('saves the entered customer name', async ({ page, screen }) => {
  await page.goto('http://localhost:3000');
  const form = screen('customer-form');
  await form.waitFor();

  const firstName = form.element('firstName');
  const save = form.element('save');
  await firstName.fill('Ada');
  await firstName.toHaveValue('Ada');
  await save.toBeEnabled();
  await save.click();
  // This app shows a disabled Save button when the edit has been saved.
  await save.toBeDisabled();
  await firstName.toHaveValue('Ada');
});
```

The Save assertions assume you authored the observed enabled and disabled
appearances. Check only the states you captured. A retained value on an open
form proves what is visible there; testing persistence requires reopening the
record and asserting the value again.

Run `npx playwright test --trace on`. To try the debugging path, temporarily
use an expected value you know is wrong and open the failed trace. Review
the actual value and screenshot before revising a template or expectation.
For a saved field, `validateRead()` can show the exact crop and OCR input.

## Storage-Based Workflow

For projects with many screens, use the storage-based workflow:

```ts
import { createFixture } from '@rickcedwhat/playwright-smart-vision';

const testWithScreen = createFixture();
testWithScreen.use({ storageRoot: './screens' });

testWithScreen('verify customer form', async ({ page, screen }) => {
  await page.goto('http://localhost:3456');
  
  // Loads ./screens/customer-form/index.json + templates
  const form = screen('customer-form');
  await form.waitFor();
  
  await form.element('firstName').toHaveText('John');
  await form.element('email').toHaveText('john.smith@example.com');
});
```

### Storage Structure

```
screens/
├── customer-form/
│   ├── index.json          # Element definitions
│   ├── blank.png           # Full screen template
│   └── templates/
│       ├── firstName.png
│       ├── lastName.png
│       └── email.png
├── login/
│   ├── index.json
│   ├── blank.png
│   └── templates/
│       ├── username.png
│       └── password.png
└── generated.ts            # Optional: typed catalog (see below)
```

### Inspect a saved screen library

```ts
import { inspectLibrary } from '@rickcedwhat/playwright-smart-vision/author';

const library = await inspectLibrary({ storageRoot: './screens' });
console.log(library.screens);
```

Each screen lists its named elements, saved types, parts, and template
appearances. Source files and image previews are paths relative to
`storageRoot`. Screens with only a saved capture can have an empty element list.
Check `issues` for unreadable definitions and missing or unsafe asset paths.
Use `identifyScreen` or `probeElement` to compare against a fresh screenshot.

### Compare a saved screen with a fresh capture

```ts
import { compareScreen } from '@rickcedwhat/playwright-smart-vision/author';

const comparison = await compareScreen({
  storageRoot: './screens',
  screen: 'inventory',
  screenshot: './inventory-current.png',
});
console.log(comparison.targets);
```

Use the saved template paths, candidate scores and `reviewBounds` to review
what changed. A supported translation comes from multiple distinct,
unambiguous matches. Ambiguous or unmatched targets can still have review
crops at the expected location. An inset variant whose origin cannot be
located in the saved reference still shows its match, with movement marked
unknown. A miss can reflect an appearance change,
occlusion, or a different scale. The comparison leaves assets untouched
and does not read or assert application values.

### Inspect a saved field’s OCR read

```ts
import { validateRead } from '@rickcedwhat/playwright-smart-vision/author';

const stock = await validateRead({
  storageRoot: './screens',
  screen: 'item-details',
  element: 'units',
  screenshot: './inventory-details.png',
  expected: '24 units',
});
if (stock.status === 'read' || stock.status === 'empty') {
  console.log(stock.value, stock.comparison);
  // Each read supplies PNG buffers for the exact screenshot crop and the OCR input.
  console.log(stock.reads.map(({ rawText, normalizedText, value }) => ({ rawText, normalizedText, value })));
}
```

Optional `part` selects an authored subfield. The comparison uses saved OCR swap and overflow settings with the active
OCR strategy as a fallback. `requiredSwaps` shows when the expectation
matched only with swaps, which leave the returned value intact. Empty ink
can skip recognition, in which case `rawText` and `normalizedText` are null.
Live-anchor misses report `unavailable`. Clipboard and visual-state reads
report `unsupported`. This diagnostic uses a single PNG and the authored
settings plus the active OCR strategy, without page interactions, retries, or test-level overrides.

### Read a canvas table by its headers

```ts
const inventory = screen('inventory');
const table = inventory.table({
  columns: { SKU: 'skuHeader', Item: 'itemHeader' },
  rightBoundary: 'detailsHeading',
});

const item = table.getRow({ SKU: 'LT240' }).getCell('Item');
expect(await item.innerText()).toBe('Label Tape');

const visible = await table.snapshot();
console.log(visible.rows, visible.warnings);
```

The column names are query keys. Their values refer to saved screen
templates that match the left edge of each header. The matched
`rightBoundary` supplies the right edge of the last column. Add a named
`bottomBoundary` when the table has a visible footer or other content
beneath it. Without one, the body extends to the bottom of the screenshot.
Use tight, distinctive header templates and leave room for the widest
cell in each column.

Every read locates the landmarks and recognizes the visible body from the
same capture. Exact, case-sensitive filters must identify one visible row.
`getCell(...).read()` returns the recognized text, cell bounds in screenshot
pixels, and OCR confidence. If OCR finds no text or words cross a column
boundary, the confidence is null and `innerText()` reports an unreadable
cell. Check snapshot warnings for details. This first strategy groups single-line rows from OCR word positions.
Cell actions, scrolling, and multi-line rows are outside this slice.

For another detection backend, implement `TableStrategy.snapshot()` and
pass it to `createTable` from `@rickcedwhat/playwright-smart-vision/table`.
The table query engine only depends on the snapshot interface.

## Non-Fixture Usage (init/screen API)

For non-Playwright-Test runners or projects that can't use fixtures:

```ts
import { init, screen, release } from '@rickcedwhat/playwright-smart-vision';

// Initialize once
await init({
  page,
  storage: { root: './screens' },
  devtools: true,  // Optional: show overlay
});

// Use screens synchronously
const login = await screen('login');
await login.element('username').fill('admin');
await login.element('password').fill('secret');
await login.element('signIn').click();

// Cleanup when done
await release();
```

## API Reference

### Screen Result

| Method | Description |
|--------|-------------|
| `.waitFor()` | Wait for screen to appear (matches blank template) |
| `.element(name)` | Get a specific element for interaction/assertion |
| `.refresh()` | Force a new screenshot capture |

### Element Assertions

| Method | Description |
|--------|-------------|
| `.toHaveValue(text)` | Field contains exact text (after OCR) |
| `.toHaveText(text)` | Element contains text (fuzzy match by default) |
| `.toBeChecked()` | Checkbox is checked (via template match) |
| `.toBeUnchecked()` | Checkbox is not checked |
| `.toBeVisible()` | Element template found on screen |
| `.toBeEmpty()` | Field contains no text |
| `.toBeEnabled()` | Button matches enabled variant template |
| `.toBeDisabled()` | Button matches disabled variant template |

Pass `{ caseInsensitive: true }` to `toHaveText` or `toHaveValue` to ignore
case when comparing strings. By default, `toHaveText` checks for a substring
and `toHaveValue` checks for an exact value. For a regular expression passed
to `toHaveText`, use the `i` flag.

```ts
await form.element('stateLabel').toHaveText('state', { caseInsensitive: true });
await form.element('state').toHaveValue('ca', { caseInsensitive: true });
```

### Element Actions

| Method | Description |
|--------|-------------|
| `.fill(text)` | Click field and type text |
| `.click()` | Click element center point |
| `.hover()` | Move mouse to element |
| `.dblclick()` | Double-click element |

### Multi-part Fields

For fields split into multiple inputs (phone numbers, dates):

```ts
const phone = form.element('phone');
await phone.part('area').fill('555');
await phone.part('prefix').fill('123');
await phone.part('line').fill('4567');
```

### Configuration

```ts
await configure({
  storage: { root: './screens' },
  devtools: true,                    // Show visual overlay
  unhoverBeforeCapture: true,        // Move mouse before screenshots (default: true)
  unhoverPoint: { x: 10, y: 10 },   // Custom unhover location
});
```

## Element Types

```ts
enum ElementType {
  FIELD,      // Text input, textarea
  BUTTON,     // Clickable button
  CHECKBOX,   // Checkbox or toggle
  DROPDOWN,   // Select/dropdown
  MESSAGE,    // Read-only text, labels
}
```

## OCR Configuration

### Charsets

Constrain OCR to specific character sets for better accuracy:

```ts
{
  name: 'customerNumber',
  template: 'cust-num.png',
  type: ElementType.FIELD,
  charset: 'CUST0123456789',  // Only uppercase CUST and digits
}
```

**Built-in charsets:**
- `digits`: `0123456789`
- `email`: Alphanumeric + `@._-+`
- `vin`: Vehicle Identification Number characters

### OCR Corrections (swaps)

Fix common OCR mistakes:

```ts
{
  name: 'status',
  template: 'status.png',
  type: ElementType.MESSAGE,
  swaps: {
    'Active': ['Act1ve', 'Actlve'],      // Map OCR errors to correct value
    'Inactive': ['lnactive', '!nactive'],
  }
}
```

### Overflow Handling

For fields where text may be truncated:

```ts
{
  name: 'address',
  template: 'address.png',
  type: ElementType.FIELD,
  overflow: 'end',  // Match start of text even if end is cut off
}
```

## Button Variants

Define multiple states for buttons:

```ts
{
  name: 'saveButton',
  type: ElementType.BUTTON,
  variants: {
    enabled: { template: 'save-enabled.png' },
    disabled: { template: 'save-disabled.png' },
  }
}

// Test specific states
await form.element('saveButton').toBeEnabled();
await form.element('saveButton').toBeDisabled();
```

## Demo Application

The repo includes a paired demo: the canvas app (`packages/demo-app`) and the consumer test project (`packages/demo-tests`) that holds TM screens and Playwright tests.

```bash
# Start the canvas desktop
pnpm demo

# App runs at http://localhost:3456

# Author screens / run vision tests (from demo-tests)
pnpm tm
pnpm --filter @playwright-smart-vision/demo-tests test:e2e
```

This demo renders a complete customer form on HTML5 canvas, perfect for testing OCR and visual automation without needing an actual desktop application.

## Development Tools

### Template Manager

Visual authoring tool for creating screen configs:

```bash
npm run tm  # http://localhost:3455
```

### Serve Test Fixtures

Run the test HTML fixtures:

```bash
npm run dev:fixtures  # http://localhost:3457
```

### Debugging

Enable visual overlay to see what's being matched:

```ts
testWithScreen.use({ ocrOverlay: true });
```

Set `OCR_DEBUG=1` to see detailed OCR output in console.

## Advanced Features

### Custom Strategies

Configure action recipes through the normal Playwright fixture:

```ts
import { createFixture, Strategies } from '@rickcedwhat/playwright-smart-vision';

const test = createFixture();
test.use({
  storageRoot: './screens',
  actionStrategies: { fill: Strategies.Fill.clearAndType() },
});

test('edits a customer', async ({ page, screen }) => {
  await page.goto('/');
  const form = screen('customer-form');
  await form.element('firstName').fill('Ada');
  await form.element('firstName').toHaveValue('Ada');

  // This canvas supports Backspace, but not select-all. The month allows two characters.
  await form.element('birthdate').part('month').fill('04', {
    strategy: Strategies.Fill.backspaceAndType({ maxLength: 2 }),
  });
  await form.element('birthdate').part('month').toHaveValue('04');
});
```

Choose a recipe for the target application's input behavior:

- `selectAllType()` (default): select-all, Backspace, then `insertText`; useful for native inputs/paste-capable environments.
- `clearAndType()`: select-all, Backspace, then keyboard events. Requires the app to implement select-all; successful empty-field entry does not prove replacement works.
- `backspaceAndType({ maxLength })`: focus, End, a known bounded number of Backspaces, then keyboard events. Useful for append/Backspace canvases with known field lengths. Requires compatible focus/End/Backspace behavior.
- `tripleClickType()`, `charByChar()`, `typeOnly()` and `insertText()` remain available for explicitly chosen environment-specific behavior.

Always assert the resulting value. Strategies perform input; they do not establish that an application accepted it, and PSV does not silently cascade through fallback recipes.

Action precedence is **per-call `strategy` → screen `actions` → fixture `actionStrategies` → initialized-page actions → legacy defaults → built-ins**. A screen override is partial: omitted or `undefined` action entries inherit the configured recipe. Pass an explicit built-in recipe to select a different behavior.

```ts
const form = screen('customer-form', {
  actions: { click: Strategies.Click.offset({ x: 0.25, y: 0.5 }) },
});
```

Fixture options apply per test. Screen bindings retain their overrides; `init({ page, strategies: { actions } })` associates actions with that page, so initializing a second page does not change an earlier page's actions. Global OCR/storage/capture configuration is outside this action-scoping guarantee; `release()` remains shared runtime teardown.

For non-fixture integrations, existing presets and `init()` remain supported. A fixture can reuse the action portion of a preset with `actionStrategies: presets.webview.strategies.actions`; that does not apply the preset's OCR settings.

Custom recipes implement the exported `FillStrategy` object interface:

```ts
import type { FillStrategy } from '@rickcedwhat/playwright-smart-vision';

const customFill: FillStrategy = {
  async fill(page, rect, text) {
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.keyboard.type(text);
  },
};
// This example only appends; provide the target application's clearing behavior.
```

### Validating and reapplying authored screens

Capture a reference screenshot, then use `detectScreen()` or `writeBoxes()` (manual Draw)
to supply boxes/labels. First-pass definitions assign their IDs; runtime rectangles alone
are not a substitute for this authoring input.

```ts
import { configure } from '@rickcedwhat/playwright-smart-vision/configure';
import { applyScreen, validateScreenAuthoring } from '@rickcedwhat/playwright-smart-vision/author';

await configure({ storage: { root: './screens' } });
const validation = validateScreenAuthoring('customer-form');
if (!validation.valid) throw new Error(validation.errors.join('\n'));
const applied = applyScreen('customer-form');
console.log(applied.warnings);
```

Validation builds temporary output without changing the working authoring/runtime files.
Apply validates and stages templates before replacing them; ordinary commit/catalog failures
restore the previous screen. It is not a cross-process lock or a power-loss recovery mechanism.

First-pass authoring supports `ready` (element name, names, or `{ any: [...] }`),
`variants` (state names to `{ filename }` relative to `templates/`), and `ocrRect`
(relative to the template anchor). A part can declare `rect` relative to its parent crop.
Reference rectangles must remain inside the screenshot. Put variants for section-derived
parents on the section; nested part variants are not supported.

Explicit first-pass refinements take precedence. Omitted refinements retain existing
runtime edits on unchanged layouts; generated read regions continue to regenerate rather
than becoming frozen overrides. Use `null` to clear inherited variants/read-region overrides
or readiness. Read/charset/swaps/overflow and part options remain attached to their targets.
Generated `authoring` metadata records geometry baselines; do not hand-edit it.

If geometry changes while refinements or states are retained, Apply stops for review.
After checking or updating the affected regions and state images, a caller can explicitly
use `applyScreen(name, firstPass, { confirmLayoutChange: true })`. This acknowledges review;
it does not prove the new UI is expected or the images match. A whole-window translation
with the same relative layout does not require this confirmation. Legacy indexes without
provenance initially use their recorded crop size to detect layout changes; validate the
migration against representative captures.

Variant assets are preserved instead of deleted. A variant-enabled result is written
without a default `filename`, so runtime classification actually considers its variants.
Legacy combined definitions are normalized with a warning; plain runtime loading of an old
combined definition still follows its existing default-template precedence.

Template Manager exposes `GET /template-manager/api/validate?name=...`. It keeps the last
applied screen inspectable when authoring is invalid and displays the validation problem.
First-pass uploads validate/apply together rather than overwriting good source before a failure.

### Generated Catalog

Generate a typed TypeScript catalog of all screens:

```ts
// After authoring screens with TM, generate catalog:
import { writeScreenCatalog } from '@rickcedwhat/playwright-smart-vision/author';

writeScreenCatalog('./screens/generated.ts');

// Use typed screens:
import { screens } from './screens/generated.js';

const login = screen(screens.login);
await login.element('username').fill('admin');  // Fully typed!
```

## See canvas pixels in Playwright traces

On Playwright Test 1.63 or newer, record action screenshots alongside the DOM
and ARIA snapshots. The demo tests use these options. In your own project,
you can retain the extra snapshots only for failures.

```ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  use: {
    trace: {
      mode: 'retain-on-failure',
      snapshots: { dom: true, aria: true, screen: true },
    },
  },
});
```

In Trace Viewer, open **Settings → Display Aria**, then select an action.
The **Before**, **Action**, and **After** views can show the rendered
screenshots when Playwright captured them. This shows canvas pixels without
depending on the DOM snapshot's **Display canvas content** option. You can
switch back to the regular DOM preview in the same trace. Extra screenshots
increase trace size. On earlier Playwright versions, use the trace filmstrip
for rendered frames or try **Display canvas content** for the DOM preview.

See the [Playwright 1.63 release notes](https://playwright.dev/docs/release-notes#version-163).

## Troubleshooting

### Template not found

- Ensure `storage.root` is configured correctly
- Check that template PNGs exist in the right directory
- Verify screen folder name matches the name in `screen('name')`

### OCR reading wrong text

- Use `charset` to constrain character set
- Add `swaps` to fix common misreadings
- Ensure template image is clear and high-contrast
- Check that text isn't being cropped (use `overflow`)

### Template matching fails

- Capture template at same resolution as test screenshots
- Avoid templates that include dynamic content
- Use section templates for context when element appearance varies
- Consider using `variants` for different states

### Mouse hover breaks matching

- Default `unhoverBeforeCapture: true` should handle this
- If top-left corner has hover effects, set custom `unhoverPoint`

## Architecture

```
┌─────────────────┐
│  Playwright     │
│   Test          │
└────────┬────────┘
         │
         ▼
┌─────────────────┐      ┌──────────────┐
│  ScreenResult   │─────▶│  Template    │
│                 │      │  Matching    │
└────────┬────────┘      │  (OpenCV)    │
         │               └──────────────┘
         ▼
┌─────────────────┐      ┌──────────────┐
│ FieldExtractor  │─────▶│     OCR      │
│                 │      │ (Tesseract)  │
└─────────────────┘      └──────────────┘
```

## Contributing

Contributions welcome! This library is being generalized from internal QA Wolf tools.

Current focus areas:
- Improving OCR accuracy
- Adding more element types
- Better Template Manager UX
- Documentation and examples

## License

MIT

## Related Projects

Part of the [@rickcedwhat/playwright-smart-*](https://github.com/rickcedwhat) suite for advanced Playwright testing scenarios.

### Assert a canvas dropdown's selected value

Locating a control, reading its value, and choosing an option are separate jobs.
For a dropdown whose reference already contains a default selection, use
`ocrSource: 'live'` in its canonical `first-pass.json` element. This reads the
**whole current value region**, rather than only ink that changed against
`blank.png`. The existing default, `ocrSource: 'changes'`, remains useful for
empty-reference text fields.

```json
{
  "name": "contactMethod",
  "type": "dropdown",
  "boxIds": [17],
  "ocrSource": "live",
  "ocrRect": { "x": 160, "y": 458, "width": 81, "height": 17 }
}
```

These example numbers are illustrative: derive your box ID and rectangle from
**your own capture and boxes**. Here box 17 is a stable, unique form-title anchor,
and `ocrRect` points to the selected text relative to that anchor. The value
rectangle may lie outside the template crop, provided it stays inside the
screenshot. A stable label can also serve as the anchor. Keep borders, arrows,
labels and the option list outside the value rectangle. Apply preserves this
configuration; Template Manager's **Read text → OCR image → Current value
region** setting exposes it and previews the value region from the reference.

```js
await form.element('contactMethod').click();
await menu.element('phoneOption').click(); // A named visual menu option.
await form.element('contactMethod').toHaveValue('phone');
```

Live-value assertions take a fresh screenshot even when a different screen
object or direct page input changed the control. They return raw OCR text:
`options` does not snap partial/unknown text to a guessed choice in this mode.
Empty, missing-anchor and out-of-bounds regions cannot establish a selected
nonempty value. The extractor retains the prepared OCR crop in
`ElementResult.traceImage` for diagnostic attachments; it is not automatically
attached by the default benchmark configuration.

Check the assertion with a negative control: deliberately select `email` and
confirm that the expected `phone` assertion fails. A page-wide `getByText('phone')`
can find a label or menu option elsewhere and does not establish selection.
Whole-control variants dominated by unchanged background can likewise be a poor
way to distinguish small selected text.

`selectOption(value)` currently implements click → type → Enter. It suits some
keyboard-driven controls; mouse-only menus still need explicit visual option
clicks followed by the selected-value assertion above. Automatic retries across
different selection mechanisms are not provided. Future keyboard, visual-menu
and app-specific strategies should be explicit and verify their result.

For other stateful controls, capture the appearances required by the recorded
behavior. For example, author one Save element with disabled, enabled and loading
variants, then assert disabled → edit → enabled → click → loading → disabled.
Do not replace behavior assertions with image-presence checks just to obtain a
passing run.

Hidden-state waits update locator observations without publishing a partial value
comparison. `count()` and `allElements()` describe the last complete extraction
(initially empty); call `refresh()` when you need a new complete value snapshot.
A missing live anchor is unreadable rather than an empty value. Animated presence
detection and live OCR are separate modes and cannot be combined; clipboard
reads ignore the OCR image-source setting.


## Installed-version guidance for coding agents

The core npm package includes focused `skills/psv-test-writing`, `skills/psv-authoring` and `skills/psv-debugging` guides. Read the relevant installed `SKILL.md` directly, or opt into TanStack Intent discovery; PSV runtime tests require neither Intent nor model credentials. A project must configure its chosen agent to discover/load the files. See [the evaluation and consumer setup](docs/agent-guidance-evaluation.md) for tested behavior, release stamping and limits.

## Open a failed assertion in Template Manager

Set `templateManager` to your workspace URL when configuring Smart Vision.

```ts
await configure({ templateManager: 'http://localhost:2020' });
```

Failed assertions on named screen elements include the URL for that screen and
element. Assertions on parts open the parent element. The workspace must be
running against the same screen library. For a workspace behind a path prefix,
pass its full URL. Omit the option to leave links out.
