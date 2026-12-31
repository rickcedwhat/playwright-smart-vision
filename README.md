# @rickcedwhat/playwright-smart-vision

Test canvas controls and remote desktops displayed in a browser with Playwright. Smart Vision finds controls in screenshots and reads their text with OCR.

[Documentation](https://rickcedwhat.github.io/playwright-smart-vision/) · [Try the playground](https://rickcedwhat.github.io/playwright-smart-vision/?playground) · [Watch a real test](https://rickcedwhat.github.io/playwright-smart-vision/customer.html)

## Overview

If Playwright can locate a button by role or label, use that locator. If it only sees the canvas, Smart Vision can match a saved image of the button and click it wherever it appears. [See when Smart Vision fits](https://rickcedwhat.github.io/playwright-smart-vision/guide.html).

OpenCV matches images and Tesseract.js reads text locally. The first OCR run may download language data. No AI service is required to run the tests.

## Features

✅ **Visual element location** - Find buttons, fields, and UI elements via template matching  
✅ **OCR text extraction** - Read field values, labels, and messages  
✅ **Intelligent interactions** - Click, fill, and verify without DOM access  
✅ **Playwright-native API** - Familiar `.toHaveText()`, `.fill()`, `.click()` patterns  
✅ **Template Manager** - Visual authoring tool for creating screen configs  

## Quick Start

[Run the canvas Quick Start](https://rickcedwhat.github.io/playwright-smart-vision/canvas.html) in a fresh npm project.
It uses the included CRM demo to capture an empty form, turn one detected field
into a named template, and verify text entered on the canvas. The walkthrough
also shows how to inspect a deliberate assertion failure in a Playwright trace.

Already have an app and Playwright project? Follow the
[existing-project Quick Start](https://rickcedwhat.github.io/playwright-smart-vision/existing.html) to install
Smart Vision and review an agent’s first test in Template Manager.

For agent-led authoring, provide screenshots or a recording and point the
agent to `skills/psv-authoring/SKILL.md` and `skills/psv-test-writing/SKILL.md`
inside the installed `@rickcedwhat/playwright-smart-vision` package. The agent
can author and run the same visual workflow using Smart Vision.

## Storage-Based Workflow

With `createFixture()`, load saved screens with `vision.screen(name)`.
If you have older tests that destructure `{ screen }`, change them to
`{ vision }` and update the calls. Existing screen assets carry over.

For projects with many screens, use the storage-based workflow:

```ts
import { createFixture } from '@rickcedwhat/playwright-smart-vision';

const testWithScreen = createFixture();
testWithScreen.use({ storageRoot: './screens' });

testWithScreen('verify customer form', async ({ page, vision }) => {
  await page.goto('http://localhost:3456');
  
  // Loads ./screens/customer-form/index.json + templates
  const form = vision.screen('customer-form');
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

### Check a saved screen across several screenshots

After Apply, check whether each target can be located and its read regions
still fit when the window moves or a panel opens.

```ts
import { validateScreen } from '@rickcedwhat/playwright-smart-vision/author';

const result = await validateScreen({
  storageRoot: './screens',
  screen: 'inventory',
  screenshots: ['moved.png', 'covered.png'],
});
console.log(result.status, result.issues, result.captures);
```

Inspect `review` results for missing or ambiguous targets. An optional control
may be hidden on purpose. An `invalid` result flags broken assets, configuration
or geometry. See the [core guide](packages/core/README.md#validate-a-stored-screen)
for visual reports and timing.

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
const inventory = vision.screen('inventory');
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

// Wait for the saved screen before interacting with its elements.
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
| `.setScale(ratio)` | Tell a bound screen the new absolute size relative to the original templates |
| `.toHaveTheme(name)` | Check all required theme landmarks on one frame |

### Element Assertions

| Method | Description |
|--------|-------------|
| `.toHaveValue(text)` | Field value matches the expected text using its configured reader |
| `.toHaveText(text)` | Whole element text matches after whitespace normalization |
| `.toContainText(text)` | Extracted text includes the given substring |
| `.toBeChecked()` | Checkbox reads as checked |
| `.toBeUnchecked()` | Checkbox reads as unchecked |
| `.toBeVisible()` | Element template found on screen |
| `.toBeEmpty()` | Field contains no text |
| `.toHaveVariant(nameOrList)` | Confirmed state matches one of the requested names |
| `.toHaveAppearance(name)` | The selected image matches in RGB at the located element |
| `.toHaveColors(colors, options)` | Each requested RGB color occurs in the matched crop |
| `.toBeEnabled()` | Matched variant declares `enabled: true` |
| `.toBeDisabled()` | Matched variant declares `enabled: false` |

**v0 breaking change.** On named elements and parts, `toHaveText('Settings saved')`
now rejects `Settings saved?` and `Settings saved twice`. For an intentional
partial OCR match, use `toContainText('Settings saved')`.

String expectations compare the whole OCR or clipboard read after trimming
both strings, collapsing whitespace runs to a space and removing zero-width
spaces and soft hyphens. Case and punctuation matter. You can opt into
`caseInsensitive` or glyph `swaps`. For exact wording, remove
`overflow` from the assertion and any applicable part, element or OCR strategy.
Inherited clipping rules can also allow extra characters. A regex sees the original
read and uses its own flags. Use `toHaveValue()` for field values.

```ts
await form.element('stateLabel').toHaveText('state', { caseInsensitive: true });
await form.element('state').toHaveValue('ca', { caseInsensitive: true });
```

### Which assertion would catch the bug?

If *Save* stays on screen after a click, `toBeVisible()` still passes.
Use `await save.toHaveVariant('loading')` when either *Saving…* or
*Saving now…* means progress. If switching designs must change the
rendering, use `await save.toHaveAppearance('modern')`. For a status dot,
`await badge.toHaveColors(['#008b69'], { minPixels: 50 })` checks for green
anywhere in the crop. Pick a tight template and measure the expected count
with `await badge.getColors()`.

[Try the same test against four broken screens](https://rickcedwhat.github.io/playwright-smart-vision/lab.html)
to see which check fails first.

### When the screen changes

For a uniform resize to 125%, start with `vision.screen('preview', { scale: 1.25 })`.
If the app zooms mid-test, call `preview.setScale(1.25)` after the zoom.
This tells PSV how to resize the original templates. It does not zoom the app.
Keep your named elements and repeat text lookups. Use `preview.setScale(1)`
to return to the authored size. A layout change or redrawn font can still
require different reference images.

For an occasional interruption, register a handler before the affected
action inside a test created with `createFixture()`. Here the saved
`notice` screen uses the interruption itself as its detection target.

```ts
import { addScreenHandler } from '@rickcedwhat/playwright-smart-vision';

// Inside the test, after opening Settings
addScreenHandler('notice', async notice => {
  await notice.element('dismiss').click();
  await notice.element('question').toHaveAppearance('question.png');
  await notice.element('yes').click();
}, { times: 1 });

await settings.element('continue').click();
```

PSV checks for the notice during live captures. After handling it, PSV
gets a fresh view before continuing. The fixture removes even an unused
handler at test end. If the notice is what you need to verify, assert it
directly instead of registering a dismissal handler.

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
import { configure } from '@rickcedwhat/playwright-smart-vision/configure';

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

[Try Appearance Lab](https://rickcedwhat.github.io/playwright-smart-vision/lab.html) or
[choose a check and migrate an existing screen](packages/core/skills/psv-test-writing/references/appearances.md).
A progress indicator can have two approved labels. Check the state in a
workflow, then check the precise rendering in a design-specific test.


Give each visual state a name. Set `enabled` when that state tells you whether the control can be used.

```ts
// An element in defineScreen({ elements: [...] })
{
  name: 'saveButton',
  type: ElementType.BUTTON,
  variants: {
    ready: { template: 'save.png', enabled: true },
    loading: { template: ['saving.png', 'saving-now.png'], enabled: false },
    locked: { template: 'locked.png', enabled: false },
    pending: { template: 'pending.png' },
  }
}

// In a test
const save = form.element('saveButton')
await save.toBeEnabled()
await save.click()
await save.toHaveVariant('loading')
```

Use `await form.toHaveTheme('dark')` to check a configured set of appearances together on one screenshot.

Use `toBeDisabled()` when either loading or locked is acceptable. Use
`toHaveVariant('loading')` when you need to prove that saving started.
`save.info().enabled` reflects the most recent match. A missing flag, weak
match or ambiguous result leaves availability unknown. Neither assertion
passes in that case, including their `.not` forms.

**Migration** — The names `enabled` and `disabled` no longer imply a flag.
Add the boolean beside `template` (or `filename` in a saved screen), or
use `toHaveVariant('disabled')` to check the exact name. The flag records
your interpretation of the pixels. It leaves checkbox values and plain
`click()` independent. With [shared checkbox state images](packages/core/README.md#share-checkbox-state-images),
`check()` and `uncheck()` refuse to toggle a confirmed disabled control.

For several acceptable **states**, use a list of exact names. This checks the
same frame against the whole list, with one retry budget. A negated assertion
requires a confirmed state outside the list. Missing or ambiguous evidence
fails either assertion, even with a single name.

```ts
await save.toHaveVariant(['loading', 'locked'], { timeout: 2000 })
await save.not.toHaveVariant(['loading', 'locked'])
```

When two images mean the same state, keep them under one name as in
`loading` above. Use `save.variant()` for the last state and
`await save.getVariant()` for a fresh live observation.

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

See the [Template Manager guide](https://rickcedwhat.github.io/playwright-smart-vision/templates.html) for importing captures, reviewing templates, and diagnosing failed reads.

From a checkout with dependencies installed, try the [recorded customer form](https://rickcedwhat.github.io/playwright-smart-vision/customer.html) in a new folder.

```bash
pnpm build
node packages/tools/cli.mjs example ./sample-screens
node packages/tools/cli.mjs --dir ./sample-screens --port 0
```

Repeat only the last command to reopen the copy. Use `pnpm tm` for the development hub.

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

### Optional OCR field reader

Tesseract is the default. To use a different recognizer for saved fields and
their parts, pass an `OcrReader` from your project. Tests keep the same assertions.

```ts
import { createFixture } from '@rickcedwhat/playwright-smart-vision';
import { rapid } from './rapid.js'; // your adapter

const test = createFixture();
test.use({ ocrReader: rapid, storageRoot: './screens' });

test('stock', async ({ vision }) => {
  // After opening Inventory
  await vision.screen('inventory').element('units').toHaveValue('24 units');
});
```

For standalone use, pass `strategies: { ocr: { reader: rapid } }` to `init`
and call `await release()` when finished. Pass `reader: rapid` directly to
`validateRead` for offline authoring. Fixture options are local to each test.

- Supply a name, supported languages (default request is `eng`) and a synchronous
  `create()` returning a session with `read({ image, language, charset, signal })`
  and optional `dispose()`. Sessions start on demand and are disposed at test
  teardown, release, or the end of each validation.
- PSV checks for blank ink and supplies a grayscale PNG of the live region or
  isolated changes. Return the raw string. PSV handles normalization, option
  selection and assertion swaps. Only use trusted readers because they receive
  field pixels and raw text can appear in failure output.
- Explicit allowlists require `supportsCharset: true` and must be honored.
  Tesseract's automatic character hints stay internal. Unsupported constraints,
  errors and timeouts fail the read and close the session. No fallback runs.
  Set `timeoutMs` to change the 5-second limit per read or disposal. Honor
  cancellation and keep CPU work off the JS event loop. The timer cannot
  interrupt blocking synchronous work.
- Selecting a field reader alone leaves all text locations on the built-in engine.
  Clipboard reads and visual checkbox checks keep their existing behavior.

### Read a changing value beside a landmark

In Inventory, the quantity appears in a details panel. Use the edges of
matched templates to narrow the search when similar text appears elsewhere.

```ts
const stock = inventory.below('detailsHeading').rightOf('detailsHeading').above('availability');
const quantity = await stock.getByText(/^\d+ units$/, { strict: true });
await quantity.toHaveText(/^24 units$/);
```

The lookup accepts any quantity, so a change to *0 units* reaches the
assertion. Saving *24 units* as a template would tie the search to stale
data. For an input, use its configured reader and `toHaveValue()`.

### Optional OCR text locator

A field reader recognizes a known crop. A locator finds words across a full
screenshot. Choose either or both independently. The default is Tesseract.

```ts
import { createFixture } from '@rickcedwhat/playwright-smart-vision';
import { rapidLocator } from './rapid.js'; // your adapter

const test = createFixture();
test.use({ ocrLocator: rapidLocator, storageRoot: './screens' });

test('open Label Tape', async ({ vision }) => {
  // After opening Inventory
  const inventory = vision.screen('inventory');
  const rows = inventory.below('skuHeader').leftOf('detailsHeading');
  await (await rows.getByText('LT240', { strict: true })).click();
  await inventory.toContainText('24 units');
});
```

With standalone `init`, use `strategies: { ocr: { locator: rapidLocator } }`
and call `release()` afterwards. Select the locator again when switching pages
with `init`. This changes live screen and landmark-scoped
`getByText`, `getAllByText`, `toContainText` and their follow-up actions.
Tables, Detect and saved field reads keep their own paths.

- An `OcrLocator` declares `name`, `languages`, `granularity: 'word'` and a
  synchronous `create()`. The lazy session implements
  `locate({ image, language, signal })` and optional `dispose()`. Only use
  trusted adapters. Even scoped lookups send the **whole screenshot PNG**.
- Return a `WordBox[]` in reading order, one word per box, with original
  screenshot-pixel bounds and recognition confidence from 0 to 100.
  Undo any model scaling in the adapter. PSV handles device scale on click.
  Line-only detections and object scores cannot substitute for word data.
  PSV averages word scores for phrases. Scores vary by engine.
- A landmark requires the entire word box to fit. Different amounts of
  padding can change which words qualify. Strict lookup checks detected
  matches again before clicking. It cannot count words that OCR missed.
  Non-strict custom locator assertions and clicks follow the match covering
  the original center. Repeat the lookup if the control moves.
- Return `[]` for no words. Unsupported languages, invalid boxes and provider
  errors fail explicitly. There is no automatic fallback. A failed or timed-out
  active session closes. Queue time counts toward the lookup budget.
  `timeoutMs` defaults to 5 seconds per call or disposal. Cancellation is
  cooperative, so keep blocking work off the JS event loop.

### Custom Strategies

Configure action recipes through the normal Playwright fixture:

```ts
import { createFixture, Strategies } from '@rickcedwhat/playwright-smart-vision';

const test = createFixture();
test.use({
  storageRoot: './screens',
  actionStrategies: { fill: Strategies.Fill.clearAndType() },
});

test('edits a customer', async ({ page, vision }) => {
  await page.goto('/');
  const form = vision.screen('customer-form');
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
const form = vision.screen('customer-form', {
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

### Inspecting a screenshot before authoring

Use the object form of `detectScreen` from the installed package to inspect
a local PNG in memory. No saved screen or optional model is required.

```ts
import { writeFile } from 'node:fs/promises';
import { detectScreen } from '@rickcedwhat/playwright-smart-vision/author';

const report = await detectScreen({ screenshot: './inventory.png' });
const hits = report.observations.filter(row =>
  row.detected === 'LT240' || row.words.some(word => word.text === 'LT240')
);
for (const hit of hits) {
  console.log(hit.id, hit.status, hit.bounds);
  await writeFile(`./review-${hit.id}.png`, report.crop(hit.id));
}
```

For an existing storage root, configure it as below and pass
`{ screen: 'inventory', capture: 'gold' }`. Omit `capture` for the default.
Both object forms recompute geometry from the PNG without modifying saved
assets. The string form `detectScreen('inventory')` still writes Detect files.

- The SHA-256 identifies the source PNG. IDs belong to this report. `b` and
  `l` refer to fresh Detect boxes and labels, `w` to extra words. Check saved
  IDs before Apply, especially after hand edits. Use `identifyScreen` or
  `probeElement` to check saved templates.
- `detected` is Detect's text. `words` comes from a full-resolution pass.
  `conflict` keeps competing readings, `uncertain` flags a reported confidence
  below 70/100, and `missing` means neither pass supplied text. A box can
  surround a static caption. Check its crop before assigning a role.
- The last built-in result is reused for identical PNG bytes and language.
  An explicit `locator` replaces only the full-frame word pass, bypasses
  caching and receives the entire image. Live settings never select it
  automatically. Use a trusted local adapter. The first Tesseract run may
  download language data. Keep screenshots and OCR text private.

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

const login = vision.screen(screens.login);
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
- Verify screen folder name matches the name in `vision.screen('name')`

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

Contributions welcome! Run the canvas Quick Start to try the authoring and test workflow.

Current focus areas:
- Improving OCR accuracy
- Adding more element types
- Better Template Manager UX
- Documentation and examples

### Review a change

Use Node 22+ and run `pnpm install --frozen-lockfile` at the workspace root.
Run [Fallow](https://fallow.tools/docs/cli/audit/) against the PR’s target
branch. For a PR targeting `main`, use these commands.

```sh
git fetch origin main
pnpm fallow:audit --base origin/main
pnpm fallow:brief --base origin/main
pnpm fallow:decisions --base origin/main
```

The audit checks new findings and weakened guardrails. Use `--staged` instead
of `--base origin/main` for just the index. The brief highlights where to review,
and `fallow:decisions` lists questions to discuss. Pass the base explicitly
on a pushed branch so its own upstream cannot hide the diff.

The **Fallow changed code (advisory)** job uses the PR’s base and head SHAs
to find their common ancestor. Its summary separates new and inherited findings.
During calibration, a local gate failure (exit 1) becomes a CI warning.
Broken audits still fail the job. Existing test checks are unchanged.

For a visual walkthrough, install the optional [Stage CLI and chapter skill](https://github.com/stageinc/stage-cli#install)
once and authenticate `gh`. In a checkout of the repository, ask your agent
`Open a Stage review for PR #353 without changing branches or posting comments.`
You can also use `/stage-chapters --pr <number-or-url>`. The agent groups
the diff using this repository’s `.stageinstructions` and opens a local viewer.
GitHub actions in the viewer can change the PR, so use them deliberately.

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
import { configure } from '@rickcedwhat/playwright-smart-vision/configure';

await configure({ templateManager: 'http://localhost:2020' });
```

Failed assertions on named screen elements include the URL for that screen and
element. Assertions on parts open the parent element. The workspace must be
running against the same screen library. For a workspace behind a path prefix,
pass its full URL. Omit the option to leave links out.
