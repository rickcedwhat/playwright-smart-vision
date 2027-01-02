# Playwright Smart Vision

Visual matching and OCR assertions for Playwright canvas/remote-desktop testing.

[Documentation](https://rickcedwhat.github.io/playwright-smart-vision/) · [Try the playground](https://rickcedwhat.github.io/playwright-smart-vision/?playground) · [Watch a real test](https://rickcedwhat.github.io/playwright-smart-vision/customer.html)

## Quick Start

[Run the canvas CRM walkthrough](https://rickcedwhat.github.io/playwright-smart-vision/canvas.html)
to author a template and run your first visual test in a clean npm project.

[Add Smart Vision to an existing project](https://rickcedwhat.github.io/playwright-smart-vision/existing.html)
to use it with your own app and review the first test in Template Manager.

## Discover templates in a hand-authored screen

When you already have PNGs, `discoverTemplates(baseDir)` returns an array
you can inspect and pass to `defineScreen`. It reads directory entries only.
Keep `blank.png` beside `templates/` for the runtime.

```text
form/
  blank.png
  templates/
    title.png
    title.compact.png
    save/
      ready.png
      loading.classic.png
      loading.modern.png
```

```ts
import { defineScreen, ElementType } from '@rickcedwhat/playwright-smart-vision'
import { discoverTemplates } from '@rickcedwhat/playwright-smart-vision/author'

const baseDir = './form'
const elements = discoverTemplates(baseDir)
const form = defineScreen({
  name: 'form', baseDir, ready: 'title',
  elements: elements.map(el => el.name === 'save' ? { ...el, type: ElementType.BUTTON } : el),
})
```

Here `title` accepts two images. The folder creates one `save` element
with two states, `ready` and `loading`. The suffix after a dot names an
appearance of the same element or state. A single file stays a string.
The unsuffixed file comes first, then named images in filename order.
Elements sort by name. Set `ready` explicitly when the first element
isn't a reliable indication that the screen has loaded.

- Names keep their spelling. Start each part with an ASCII letter and use
  letters, digits, hyphens or underscores. Avoid Windows device names and
  inherited object keys such as `constructor`.
- Use one folder level. Mixing `save.png` with `save/`, conflicting case,
  symlinks and empty groups cause errors. Hidden entries and non-PNG files
  are ignored. Discovery does not decode images, infer control types,
  assign enabled flags or write configuration.
- Keep hand-authored sources separate from Apply output. Screens with
  `index.json` or `first-pass.json` are refused. Use `inspectLibrary` to
  review those screens. Discovery ignores `manager.json`, though
  `defineScreen` can still load its optional field settings.

### Validate a local screen definition

Run this from a test or script where you already import your screen.

```ts
import { validateScreenTemplates } from '@rickcedwhat/playwright-smart-vision/author'

const issues = await validateScreenTemplates(form, { visual: true })
for (const issue of issues) console.warn(issue.severity, issue.file, issue.message)
if (issues.some(issue => issue.severity === 'error')) throw new Error('Check form templates')
```

The helper checks the reference screenshot, declared paths under `templates/`,
duplicate images within an element, and element names used for readiness.
Unused PNGs and images shared across elements produce warnings. Omit
`visual` to skip matching against the reference. A state absent from that
screenshot is valid. Use a running app to verify that each state matches.
The validator accepts local non-interlaced PNGs up to 64 MiB and 32 million
pixels each. It leaves the screen and files unchanged.

## Validate a stored screen

Use `validateScreen` after Apply or when maintaining a Template Manager
screen. It reads the saved `index.json`, reference and templates, then checks
each target once per representative PNG using the default placement rules.
Use `validateScreenTemplates` for hand-written definitions.

```ts
import { validateScreen } from '@rickcedwhat/playwright-smart-vision/author';

const result = await validateScreen({
  storageRoot: './screens',
  screen: 'inventory',
  screenshots: ['moved.png', 'covered.png'],
});
console.log(result.status, result.issues, result.captures);
```

- `ok` means every target matched and the configured regions fit.
- `review` flags warnings, ambiguous placements or missing targets. Check
  whether the control should be visible in that particular capture.
- `invalid` flags errors such as missing files or a read region falling off
  the image. Check `issues`, capture errors and individual target errors.
  An inaccessible screen or malformed index can reject the call.

For example, the SKU header may still match when the first row below it
falls outside the screenshot. Inspect `target.regions` for the requested
bounds and `fits`. A composite includes both its parent `ocrRect`, when
configured, and each part. Parts compared with saved pixels also report
`referenceFits` against the default or alternate capture. Live-only parts
need no reference match. Use `validateRead` to check the actual text separately.
Placement checks do no OCR, perform no actions and write no files.

Set `includeReport: true` to get `result.reportHtml`. Save it locally with
`writeFile` or attach it as HTML to a test. It embeds the entire screenshots,
so treat it as sensitive. Set `timings: true` for per-target `elapsedMs`
including placement and region checks. These local measurements exclude
frame loading, retries and OCR. Both options are off by default.

## Accept interchangeable images

A hand-written `defineScreen` element can use a single filename or several
images that mean the same thing. Put the files in the screen’s `templates/`
directory.

```ts
const form = defineScreen({
  name: 'customer',
  baseDir,
  elements: [{
    name: 'saving',
    type: ElementType.BUTTON,
    template: ['saving.png', 'saving-now.png'],
  }],
});

await vision.screen(form).element('saving').toBeVisible();
```

Each attempt scores the images on one screenshot. The strongest match
supplies the bounds. Equal scores prefer the first image. Each image adds
matching work within the same retry budget. Plain visual alternatives
identify a control without reading a value or setting a variant. Use a
field with a shared value region for OCR. Keep distinct states like Ready
and Disabled in `variants`. A custom matcher still takes one template.
Apply-managed indexes still use one base filename. Template Manager also
supports generated screens with multiple appearances.

## Match a uniformly scaled screen

If a remote desktop displays a 180-pixel button at 225 screenshot pixels,
reuse the original PNGs. Set the ratio once on the screen you bind.

```ts
const preview = vision.screen('preview', { scale: 1.25 });
await preview.element('save').toHaveVariant('loading');
await preview.below('title').getByText('Connected');
```

`scale` defaults to 1. Use a positive finite ratio of live to authored
screenshot pixels. PSV resizes reference images in memory and scales relative
OCR regions and parts. Each binding caches its own resized images and checks
for changed source bytes. The original files, browser zoom and live screenshot
stay unchanged.

The fixture's `vision.screen()` returns the binding immediately. With the
standalone catalog helper `const screen = createScreen(screens)`, use
`const preview = await screen('preview')` after `init()`. Only
`screen('preview', { wait: false })` skips the initial wait and returns
the binding synchronously.

If the app zooms partway through the test, update the existing screen after
the zoom finishes. `setScale()` takes an absolute ratio and returns immediately.

```ts
const save = preview.element('save');
await save.toHaveVariant('loading');

// The application returns from 125% to its original size.
preview.setScale(1);
await save.toHaveVariant('ready');
```

Named elements, parts and scopes such as `preview.below('title')` follow the
new scale. Repeat `getByText()` for a fresh OCR result before clicking it.
Changing scale clears cached observations. The next action or assertion
captures a new frame. Call `await preview.refresh()` before reading cached
values synchronously. Finish actions before changing scale. A lookup interrupted
by a scale change can fail and already dispatched input cannot be undone.

Use this for a known uniform resize. Device pixel ratio is already handled
when translating a matched point to a mouse click. Don't multiply it in again
if you measured screenshot pixels. A resized reference is limited to
16,777,216 pixels. A layout change, a font redrawn at another size or an
unscaled overlay may need separate appearances. Check strict RGB assertions
carefully because interpolation can change colors. On our 125% replay,
`toHaveVariant('loading')` passed while `toHaveAppearance('save.png')`
flagged 598 pixels on the unchanged button. For pixel-level checks, prefer
a reference captured at the actual size with the same renderer and `scale: 1`.
Scaled lookup failures
show the resized reference and skip library suggestions and crop downloads
to avoid mixing pixel sizes.

## Give a state more than one image

[Compare state, appearance and theme checks](skills/psv-test-writing/references/appearances.md)
in the packaged guide. Find it under `skills/psv-test-writing/references/appearances.md`
in your installed package. It includes a full Playwright test and migration checklist.


Use a named variant when the test cares which state the element is in.
In a hand-written screen, group alternate loading labels under one name.

```ts
const form = defineScreen({
  name: 'customer', baseDir,
  elements: [{
    name: 'save', type: ElementType.BUTTON,
    variants: {
      ready: { template: 'save.png', enabled: true },
      loading: { template: ['loading.classic.png', 'loading.modern.png'], enabled: false },
      disabled: { template: 'save-disabled.png', enabled: false },
    },
  }],
});

await vision.screen(form).element('save').toHaveVariant('loading');
```

Use `toBeDisabled()` when either loading or disabled is acceptable.
The matched variant supplies `info().enabled`. The flag describes expected
availability independently of checkbox values. Plain `click()` ignores the flag.

**Migration** — A name like `disabled` no longer supplies a flag. Declare
`enabled: false` or `enabled: true` beside `template` (or `filename` in
a stored screen). Without a declared flag on a confirmed state, both
availability assertions and their negations fail. For an exact name use
`toHaveVariant('disabled')`.

### Share checkbox state images

When several boxes have the same style, save one pair of PNGs under
`templates/states/`. Crop just the value region, excluding the label and
focus outline. Give each control its own stable caption in Detect. Apply
uses its box and label IDs to derive a region that moves with the caption.

```ts
const checkboxStates = { checked: 'states/tick.png', unchecked: 'states/empty.png' }
applyScreen('preferences', {
  elements: [
    { name: 'email', type: 'checkbox', boxIds: [1], labelIds: [3], checkboxStates },
    { name: 'sms', type: 'checkbox', boxIds: [2], labelIds: [4], checkboxStates },
  ],
})

const preferences = vision.screen('preferences')
await preferences.element('email').check()
await preferences.element('sms').toBeUnchecked()
```

Use your detected IDs. Each reference must match the generated value
region's size. Within a single control, each state needs distinct RGB
pixels. Apply and template validation reject copies that differ only in
transparency. Apply retains the mapping and shared files on subsequent
runs. Use `checkboxStates: null` in first-pass authoring to clear a
mapping. Omitting the strategy on a new checkbox keeps the existing pixel
classifier. The same filenames work in `defineScreen` with an authored
value region. Raw `ElementConfig` uses resolved file paths.

- Plain templates ignore the portion of the changing box that overlaps
  the anchor. A separate caption stays fully visible to the matcher.
  Explicit variants still match whole appearances, such as a focus or
  hover style. Variant names never imply a value.
- An optional `indeterminate` PNG adds a third value readable through
  `value()` after refresh. A confirmed indeterminate state passes both
  `.not.toBeChecked()` and `.not.toBeUnchecked()`. An unreadable or missing
  state fails both assertions.
- Template Manager can move controls separately to the same screen when
  their shared checkbox PNGs have identical filenames and file contents.
- `check()` and `uncheck()` read before acting. They skip an already correct
  state and verify a change after one click. Verification requires a
  unique match on each retry. If another matching caption appears, the
  action fails without clicking again. They refuse to toggle an
  unreadable or indeterminate value, a rejected variant, or an appearance
  explicitly marked `enabled: false`.
- Lower RGB root mean square error is better. The winner must score at
  most 6, beat the next score by at least 2, and have at most one third
  of its error. A failed check reports the scores and bounds. Playwright
  attaches the observed crop and references unless `placementCrops` is
  disabled. Inspect `element.info().checkbox` for the last comparison.
- Use references from the same theme. Known screen scales resize the
  references and omit border pixels blended by upsampling. Reflow, new
  rendering styles and unmodeled states can resemble a known state.
  Capture distinct references and test your actual controls.

### Accept several distinct states

Use a list when **different states** satisfy the same checkpoint. Both
assertions below use one screenshot per attempt and one timeout per call.

```ts
const save = vision.screen(form).element('save')
await save.toHaveVariant(['loading', 'disabled'], { timeout: 2000 })
await save.not.toHaveVariant(['loading', 'disabled']) // requires a known state outside this list
```

Keep one name with multiple images for wording changes like Saving and
Saving now. A list of names cannot resolve ambiguous evidence. Both forms
require a confirmed state, including a negated assertion on a single name.
Use `toBeHidden()` for absence. Lists must contain at least one nonblank
name. Matching uses exact names. A zero timeout takes one observation.
An in-flight capture can finish after the deadline.

`variant()` returns the last observation. On a live element, `getVariant()`
takes a new observation. After an assertion, inspect `info().appearance`
for the matched file and competing candidates without another screenshot.

The strongest image represents each state on each attempt. For visual
states the best score must reach 0.80. A different state scoring at least
0.80 and within 0.05 of the winner makes the result ambiguous unless only
the winning state matches the crop pixel by pixel (up to eight levels of
grayscale variation). This distinguishes similar enabled and disabled buttons.
Visibility
still uses 0.70. Weak or ambiguous evidence cannot satisfy either a positive
or a negated variant assertion. Check `info().variantRejection` for details.

This stricter rule also applies to existing single-image states. Add an
approved image for a legitimate alternate rendering. Match scores use
grayscale, so a hue change alone can go undetected. Apply-managed indexes
still use one filename per state.

### Catch a brief state

If progress can disappear between screenshots, check it immediately after
the click. Skip a separate visibility wait.

```ts
await save.click()
await save.toHaveVariant('loading', { timeout: 1000, pollInterval: 40 })
```

The first check starts immediately. After a miss, Smart Vision pauses up to
40 ms before starting another capture. The default pause is 150 ms. Capture,
matching and pauses all count toward the same timeout. Attempts run one at
a time. A 40 ms pause does **not** guarantee a screenshot every 40 ms.

Both `toHaveVariant` and `not.toHaveVariant` accept this option for a single
call. Use a whole number from 1 to 2,147,483,647 ms. Use `timeout: 0` for one
check. Faster retries can increase work on a quiet screen. They cannot
recover a state that ended before the first screenshot.

### Check a particular image and its color

Use a variant when either wording is acceptable. Use a specific appearance
when the test needs to verify the exact label, icon or color.

```ts
const save = vision.screen(form).element('save')
await save.toHaveVariant('loading') // either approved wording
await save.toHaveAppearance('modern', { timeout: 2000 }) // only “Saving now”
```

Use the last name before the extension. For example, `loading.modern.png`
is `modern` and `green.png` is `green`. Names are case-sensitive. If two
variants use `modern`, pass a unique filename such as `loading.modern.png`.
A filename shared across folders is ambiguous. Each
attempt locates the element in grayscale, then checks the requested image
against the full crop at that location on the same screenshot. The state
must be confirmed for a variant. Every RGB channel must be within eight
levels at every pixel. Alpha is ignored. Use a stable crop because dynamic
text, scale changes and font rendering can affect this strict comparison.

On failure, Playwright attaches the expected PNG and, when the location
is confirmed, the actual crop. These can contain application data. A zero
timeout takes one observation. This positive assertion requires a live
template-backed element. It does not read a field value or support parts
or custom matchers.

### Verify a theme on one screenshot

```ts
const settings = defineScreen({
  name: 'settings', baseDir,
  elements: [
    { name: 'heading', template: ['heading.light.png', 'heading.dark.png'] },
    { name: 'project', template: ['project.light.png', 'project.dark.png'] },
    { name: 'brand', template: 'brand.png' },
    { name: 'status', template: 'green.png' },
  ],
  themes: {
    dark: { heading: 'dark', project: 'dark' },
    light: { heading: 'light', project: 'light' },
  },
})

await vision.screen(settings).toHaveTheme('dark')
```

Each key inside a theme names a required element. Its value selects an
appearance already configured for that element. The logo stays shared.
Ordinary lookups still accept either theme. The assertion neither switches
the app theme nor infers it. Include at least one distinctive landmark and
list every region whose regression matters. A dark heading alone cannot
prove the field also changed. Omitted regions are unchecked.

Every attempt uses one screenshot and checks landmarks in order until the
first failure. All retries share one timeout. Empty, missing and ambiguous
definitions fail. Run `validateScreenTemplates(settings)` after renames.

### Which check should I use?

| Question | Check | How it decides |
| --- | --- | --- |
| Is this control present? | `toBeVisible()` / `toBeHidden()` | Template confidence. A visible button can have an unknown state. |
| Which state is it in? | `toHaveVariant('loading')` | Confirmed state across approved images. A field can require matching value pixels. |
| Is this control available? | `toBeEnabled()` / `toBeDisabled()` | The matched variant's declared flag. |
| Does the status indicator contain green? | `toHaveColors(['#008b69'], { minPixels: 50 })` | RGB counts in the live matched crop. |
| Is this exact rendering correct? | `toHaveAppearance('modern')` | Located crop and RGB comparison. |
| Did the required regions change together? | `toHaveTheme('dark')` | All listed appearances on one frame. |
| What does it say? | `toHaveText()`, `toContainText()`, `toHaveValue()` | Read content, typically OCR or a configured clipboard read. |
| Is a value present? | `toBeEmpty()` / `toBeFilled()` | Extracted field state. |
| Is the box selected? | `toBeChecked()` / `toBeUnchecked()` | Checkbox extraction, independent of availability. |

**v0 migration for named elements and parts.** Use `toContainText('Settings saved')`
for a partial OCR match. `toHaveText('Settings saved')` now checks the whole
OCR or clipboard read and rejects `Settings saved?`. It trims both strings,
collapses whitespace runs to one space and removes zero-width spaces and
soft hyphens. Case and punctuation matter unless you enable a specific
allowance such as `caseInsensitive` or `swaps`. For exact wording, remove
`overflow` from the assertion and any applicable part, element or OCR strategy.
Inherited rules can allow clipped reads or extra characters. Regexes operate on the original read. Field values
keep their existing `toHaveValue()` comparison.

**Limit the characters OCR can read.** Set `charset` on a field or part
to a preset name, a registered name or an inline object such as
`{ only: ['A-Z', '0-9'], exclude: ['I', 'O'] }`. A part inherits the field's
setting unless it supplies its own. Use the full range of valid inputs for
that field. Restricting a State field to letters in the expected answer can
hide a wrong value. Passing `charset` to an assertion applies only its
`swaps` because OCR has already run.

**When a message disappears.** A live OCR check such as
`await notifications.element('saveFeedback').toHaveText('Settings saved')`
can read `Settings failed` before the notification disappears. If the check
times out, the error keeps the final failure and shows the earlier mismatch
with its attempt number and elapsed time. Elapsed times measure completed
observations, including OCR. PSV keeps at most one earlier OCR input per
assertion, preferring readable text. No new capture or OCR pass is needed.
This also applies to positive `toContainText()` and `toHaveValue()` checks on
named live OCR elements and parts.

**Where OCR can run indirectly.** A successful visible wait, `getVariant()`
or a screen refresh can extract other fields on that screen. Retrying
state, availability, checkbox and confidence assertions can also trigger
this work. The decision itself can still use image evidence. A visual menu
strategy can read options with OCR, as can text locators and table readers.
The built-in color, appearance and theme checks target only their configured
templates and skip field reads. `value()`, `variant()` and `info()` inspect
the last observation without starting a new read.

### Check a status color

The Appearance Lab badge reads *Connected* even when its dot turns red.
Inspect the palette once to choose an assertion for the indicator.

```ts
const badge = vision.screen(settings).element('status');
const palette = await badge.getColors();
// First entries on the green badge in Chromium
// [{ hex: '#ffffff', pixels: 3060 }, { hex: '#008b69', pixels: 124 }, ...]
await badge.toHaveColors(['#008b69'], { minPixels: 50 });
```

`getColors()` returns all exact RGB colors in decreasing pixel count, then
ascending hex order for ties. It includes backgrounds and antialiasing.
Both methods require a live template-backed element. Each attempt locates
the element and inspects its matched rectangle on the same screenshot.
An OCR value region outside the template is excluded.

`toHaveColors()` requires every supplied `#RRGGBB` color on one frame.
The defaults are one pixel per color and exact RGB equality. Set
`minPixels` to reject stray pixels or `tolerance` (0–255) to allow that
much difference per channel. Colors are tested independently, so overlapping
tolerances can count the same pixel. Both methods accept `timeout` in ms.
A color mismatch includes the most common colors and attaches the actual
crop in Playwright Test.

Use a tight template. A green check elsewhere inside the crop could satisfy
the same assertion. Use `toHaveAppearance()` when placement matters.

## Debug a failed lookup

When a named action or element visibility wait times out with a final match
observation, open **render feedback** in the Playwright trace. Compare the
saved images with the best candidate from that frame and its position on the
screen. A temporary Playwright page keeps saved images outside the app
document. **Remove feedback** closes that page and returns to the app. For interactive inspection use
`await configure({ keepFeedbackOpen: true })` with `--headed` and click Resume
in Playwright Inspector to continue. The default is off.

The test also attaches a self-contained HTML comparison, a PNG when rendering
succeeds, JSON lookup details and a repair prompt. The candidate download is
for manual review. Nothing updates your library. The prompt references files
in the local test output directory. Treat reports like traces because they
contain screenshots, saved images and local paths.

With a configured storage root, a missed visible template also checks for
saved alternatives near the candidate. Compare the suggested image with the
intended control before changing a test. Only a new explicit call will use
that target. When offered, review the downloadable crop before
authoring a template. Hidden checks, parts and custom matchers skip suggestions.

The check starts with the current screen, considers up to 200 entries and
stops starting comparisons after 600 ms. It shows up to three similarly sized
templates with grayscale correlation of at least 0.95 and at least 60% overlap
with the candidate. These are visual clues, not proof of identity. Skipped
files or exhausted budgets can leave the check partial.

### When the best candidate looks wrong

For a missed label, button, link or tab, the orange outline may land on an
empty edge. A teal outline marks a separate region worth reviewing. PSV looks
for a unique reading of the saved text and checks its position against nearby
templates on the same failed screenshot. It also checks the library there.
Duplicate readings, conflicting OCR or missing landmarks can leave the result
inconclusive.

The trace and repair prompt show up to three recommendations in review order.
Check saved matches first, ranked by visual score. A saved match at the teal
region can also suggest grouping two styles as variants. Repeated text calls
for checking landmarks. Insufficient evidence can leave the list empty.

Agents can read `appearance` and the ordered `recommendations` array in the
lookup details JSON. Each item includes an `action`, `title`, `reason` and
`requiresUserInput`. A saved match includes its template path, bounds and
score in `match`. Agents can investigate independently. Ask the owner before
changing the library or reporting a regression.

This extra check runs only after a visible lookup fails without a saved
alternative at the visual candidate. It uses locally cached Tesseract language
data, even with a custom reader or locator. It skips large frames (over four
megapixels), sections and alternate captures, and has a three-second wait
budget. Successful lookups and value assertions are unchanged.

Confirm the change with the app owner. Use Template Manager to add a variant
if both styles are valid, replace an obsolete template, or leave the library
alone and report a regression. Rerun the original test with its threshold intact.

## Live named actions

A bound element matches its target on a fresh screenshot before sending input,
even after a previous `waitFor()`. Missing targets retry under the action
timeout. After the match, the input strategy runs once. Use an assertion to
verify the resulting application state.

Click, double-click, hover and fill strategies receive rectangles in CSS
pixels, including when targeting a named part or value region. Custom click
strategies return CSS points. Template geometry, `location()` and dropdown
menu search bounds use screenshot pixels. A selection strategy can call
`open()` for the scale-aware click.

For menus drawn immediately above or below the field, configure the fixture once.

```ts
test.use({ actionStrategies: { selectOption: Strategies.SelectOption.visualMenu() } });
```

In the test, call `await form.element('contactMethod').selectOption('phone')`.
PSV compares frames before and after opening, requires a unique matching
option in the changed panel and verifies the selected value using the field's
authored live OCR region. Detached or delayed menus may need a custom strategy.
`visualMenu(region)` still accepts bounds relative to the live value.
Omitting the strategy keeps the keyboard default.

### Require a single template placement

Named template actions automatically check for competing locations on the
same screenshot. There is no flag to enable or disable this check.

```ts
const crm = vision.screen('customer');
await crm.element('save').click();
```

- **One location.** The action runs once. Overlapping images of the same
  control count once. Use `toBeEnabled()` or `toHaveVariant()` separately
  when the state matters.
- **Competing locations.** If a second distinct match scores at least 0.70
  and is within 0.05 of the best score, PSV throws `AmbiguousPlacementError`
  before dispatch. The error lists filenames, scores and bounds in
  screenshot pixels.
- **No location.** PSV retries under the usual action timeout (15 seconds by
  default). The deadline limits new attempts. A capture or match already in
  progress can finish later.

Two Save buttons scoring 0.98 and 0.96 stop the click. A First Name field
scoring 0.96 and a similar Last Name field scoring 0.79 leave one clear
match. Scores measure image similarity.

**What if the same field contains different values?** When two visible
matches of the same template score farther apart, PSV also compares the
two live crops. For a field with a value box inside the crop it ignores
that box. Otherwise it softens small text-rendering differences. A crop
similarity of 0.95 or higher also blocks the action. A second control can
still escape detection if it looks substantially different.

PSV checks lower-ranked locations even when the runner-up is a lookalike.
It examines up to 64 locations per template. If that leaves the search
incomplete, the action stops and asks for a more distinctive template.

**Report privacy.** By default PSV attaches the two candidate crops to
Playwright, even if you catch the error. Failed live text checks can also
attach an earlier OCR input. These images can include entered values.
Use `vision.screen('customer', { placementCrops: false })` to omit those
images while keeping the checks. This setting only affects these attachments.
The error message can still include observed text. Local screenshots, trace settings and other diagnostics are
separate.

The check applies to live template-backed `click`, `dblclick`, `hover`, `fill`,
`check`, `uncheck` and `selectOption` calls. For parts it checks the parent.
A saved section must also be unique. Custom matchers choose their own target.

A unique match can still belong to the wrong person. If two forms are
expected, use a distinctive landmark. For example, when Maya is the last
customer on the screen, explicitly search for text below her heading.

```ts
const accounts = vision.screen('accounts');
const save = await accounts.below('maya').getByText('Save changes', { strict: true });
await save.click();
```

This second example uses [strict OCR](#require-a-single-ocr-target).
Template actions never fall back to searching for text.

## Handle an unexpected notification

With `createFixture()`, register a handler at the start of your test or in
`beforeEach`. Playwright removes the test's handlers during teardown, even
when the notice never appears. The original PSV operation resumes after
the callback and disappearance check. No cleanup block is needed.
The fixture also restores the previous storage configuration after each
test, including when the test set it manually with `configure()`.

This example uses a stored `notice` screen with a distinctive `message`
landmark as its ready element and a `dismiss` button.

```ts
import { addScreenHandler, createFixture } from '@rickcedwhat/playwright-smart-vision';

const test = createFixture();
test.use({ storageRoot: './screens' });

test('continue through settings', async ({ vision }) => {
  addScreenHandler('notice', async notice => {
    await notice.element('dismiss').click();
  }, { times: 1 });

  const settings = vision.screen('settings');
  await settings.element('continue').click();
});
```

`times: 1` limits the handler to one invocation. Omit it to handle repeated
notices during this test. If dismissal always opens a confirmation, use one
callback for both actions. Check the prompt before clicking a generic Yes.

```ts
addScreenHandler('notice', async notice => {
  await notice.element('dismiss').click();
  await notice.element('question').toHaveAppearance('question.png');
  await notice.element('yes').click();
});
```

For an auto-expiring notice with no button, target the specific message.
The empty callback leaves the default disappearance check enabled.

```ts
addScreenHandler('notice.message', async () => {});
```

Handlers run during live PSV captures, including full-screen and
landmark-scoped text searches. They don't monitor the page in the
background. A cached result can be used without a new capture. Use
`getByText('Continue', { strict: true })` to recheck before clicking.

After a callback, PSV polls for disappearance for up to 10 seconds
unless you set `noWaitAfter: true`. It then takes a fresh screenshot for the
original operation. The wait is best effort. It can end on a capture error
or time out with the notice still present. Allow for that time in your test.

For a shorter lifetime, save the function returned by `addScreenHandler`
and call it when that part of the test ends. Handlers share a registry in
the worker. Registrations made before test setup (for example in `beforeAll`)
remain shared until removed or exhausted. Standalone callers using `init()`
can unregister individual handlers or clear the registry with `release()`.

Use a distinctive trigger. A similar-looking error message can also pass
template detection. Avoid automatically dismissing messages whose contents
matter to the test. For a brief message, assert the text directly with
`await settings.below('notificationArea').toContainText('Settings saved')`.
A separate visibility check first could consume the only frame with the text.

## Match a field around a changing value

For a floating label, capture the full outlined field twice at the same size.
Save the empty inline label and a focused field with the label on the border.
The existing `ocrRect` from the screen definition or Template Manager must fit
inside both crops and exclude the raised label, border and validation message.

```ts
// Inside defineScreen({ ... }). The index supplies this field's ocrRect.
const displayName = {
  name: 'displayName',
  type: ElementType.FIELD,
  template: ['inline.png', 'floating.png'],
  valueMask: { placeholder: 'inline.png' },
  ocrSource: 'live' as const,
};
```

The placeholder image keeps the inline label for matching. PSV checks its
value pixels against that reference before treating it as empty. Other
templates use corners and strokes outside the value region to locate the field.
The same region is the fill target and the live OCR read area. Use
`valueMask: true` if every template has a stable label outside the value area
and no inline placeholder. Include distinctive detail outside the mask. Identical
outlines alone cannot distinguish neighboring fields.

```ts
// For a keydown-only canvas set actions.fill to Strategies.Fill.clearAndType().
const name = form.element('displayName');
await name.fill('Morgan');
await name.toHaveValue('Morgan');
```

This opt-in setting is for a single live OCR field in `defineScreen` or
`ElementConfig`. It does not apply to parts, clipboard reads, custom matchers
or variant comparisons. An explicit `toHaveAppearance()` still compares the
complete RGB crop, including the value.

`valueMask` only affects how PSV locates the field. Screenshots
and failure attachments can still show the entire value, including when a
color assertion fails. Review these images before sharing them.

## Check field data separately from appearance

Use `await form.element('state').toHaveValue('IL')` for a state code. Check
the live read region with `validateRead()` if OCR struggles. Test the assertion
against a plausible wrong value such as IN and a blank field.

For fields and dropdowns with an authored OCR rectangle, the label locates
the control. A named variant must also match the value pixels of exactly one
logical state at that location. Several images may confirm that same state. The rectangle must fit inside the saved
template. Comparison uses grayscale and allows up to eight levels of shading
difference per pixel. Font or alignment changes can therefore reject a match.
When evidence is missing or ambiguous, `getVariant()` returns `undefined`
for the located field. Inspect `info().variantRejection` or the failure from
`toHaveVariant()` for the reason. The field remains available for value reads.
When the appearance is inconclusive, `not.toHaveVariant()` keeps retrying until
a different appearance is confirmed or the assertion times out. With only one
saved variant, use a value assertion to check for a different field value.

## Diagnose a live OCR region outside the screenshot

A screen wait may read multiple fields. Look for the screen, element and
optional part named in `ReadGeometryError`. The Playwright report attaches
the failed frame with the field in blue and the visible portion of the read
region in red. A completely off-screen region has no red outline. The JSON
attachment includes the relative region, requested screenshot pixels and
frame dimensions.

Check the matched template and viewport first. If the whole field is visible,
review its OCR rectangle or part in Template Manager. To investigate offline,
import `ReadGeometryError` and `validateRead` from the author entry point.
When validation throws this error, inspect `error.geometry` or call
`error.preview(screenshotBuffer)` with the original PNG to get the annotated
PNG. Invalid live regions still fail before OCR reads that region.

## Require a single OCR target

By default, `getByText` returns the first matching occurrence. Sorting a list
can change which row that selects. When a click should have exactly one
target, use `strict: true` on the screen or within a visual scope.

```ts
const rows = inventory.below('skuHeader').leftOf('detailsHeading');
const item = await rows.getByText('LT240', { strict: true, timeout: 3000 });
await item.click();
```

For a read-only value in the details panel, use the surrounding labels.
In Inventory the quantity sits below and to the right of *Item details* and
above *Availability*. The SKU is on the same line but outside the right-hand scope.

```ts
const stock = inventory.below('detailsHeading').rightOf('detailsHeading').above('availability');
const quantity = await stock.getByText(/^\d+ units$/, { strict: true });
await quantity.toHaveText('24 units');
```

`rightOf()` includes only words starting at or beyond the matched landmark's
right edge. Reusing a landmark costs one match per capture. The format query
lets the assertion report *0 units* when the number is wrong. If the layout
changes or OCR misses the pattern, the lookup itself can fail.

Chains are lazy. Each attempt resolves the distinct landmarks sequentially
on one screenshot and keeps only words fully inside all the boundaries.
For example, `below('skuHeader').below('filterBanner')` uses the lower
bottom edge. Both landmarks are required, in either order. Use
`below('heading').above('footer')` for the space between two labels.
There is no fixed chain length limit.

If a second location scores at least 0.80 and is within 0.05 of the best
match, the scope can be ambiguous. Smart Vision checks for competing
placements even with `getAllByText`. When it finds one, it reports the
landmark and candidate bounds before reading text or clicking. Choose a
more distinctive landmark. This check cannot detect every lookalike.

Each scoped lookup or assertion shares one timeout across landmarks, OCR and
retries. A later assertion gets its own timeout. A capture, handler,
match or OCR pass already running can finish late. Extra landmarks can
therefore reduce the number of attempts. If the deadline prevents an OCR
retry, that incomplete read cannot satisfy `toBeHidden()`. `getAllByText`
takes one attempt.

**How strict string lookup works.** Built-in OCR checks the same screenshot
with sparse and automatic page layouts. If neither proves ambiguity, PSV
also reads a 2× grayscale image with light text on dark backgrounds converted
to dark strokes. This last pass runs on frames up to 2,073,600 pixels.
Even one confident hit gets cross-checked because OCR may have missed a
second button. This adds time and memory to both lookup and click.

PSV compares phrase bounds in the original screenshot. Overlapping reads of
one phrase count once. Separate occurrences fail immediately, even when
different passes found them. A lone result below 70% confidence triggers
a retry during lookup and cannot authorize a click. For `toBeHidden()`, one
weak result counts as hidden after all required passes finish. If the
shared deadline prevents a required pass, the incomplete
result cannot authorize a click. A strict click repeats the check on a
fresh screenshot before sending input.

Regular expressions and custom locators retain their existing search
behavior. For non-strict scoped strings, built-in OCR still tries ordinary
2× grayscale on a miss or one weak hit. `getAllByText()` reports the results
of its own search and can miss labels recovered by strict lookup.

Uniqueness applies to recognized text. OCR can miss a label, and two rows
can swap while showing the same text. Use a stable row identifier when
the row's identity matters.

## Review controls after Detect

```ts
import { suggestElements } from '@rickcedwhat/playwright-smart-vision/author';

for (const { element, reason } of suggestElements(savedBoxes, existingPass)) {
  console.log(element.name, element.type, element.boxIds, element.labelIds, reason);
}
```

Use the parsed `boxes.json` and `first-pass.json` for a saved screen. On a new
screen, pass just the result of `detectScreen('customer-form')`. Suggestions
use box shapes and nearby captions, so ambiguous controls may be skipped.
Review the crops before adding selected elements to your first pass.
Only Apply generates templates. See [authoring](skills/psv-authoring/SKILL.md).

## Installed-version agent guidance

The package ships ordinary Agent Skills alongside its runtime. Read only the skill relevant to the task:

- [Write tests](skills/psv-test-writing/SKILL.md): fixture setup, action recipes, named parts, selected values and assertions.
- [Author screens](skills/psv-authoring/SKILL.md): screenshots/recordings, Detect, canonical first-pass files and Apply.
- [Debug and maintain](skills/psv-debugging/SKILL.md): template/read/action failures and reviewable repairs.

These files travel with the installed npm version. They are documentation, not an automatically installed agent integration. A project can point its AGENTS.md or other agent configuration at the relevant installed file after reviewing it. Paths and registration conventions depend on the chosen agent; simply adding files under node_modules does not prove native auto-discovery.

The same files are compatible with optional TanStack Intent discovery. PSV's visual tests do not require Intent or model credentials. See the [guidance evaluation](https://github.com/rickcedwhat/playwright-smart-vision/blob/main/docs/agent-guidance-evaluation.md) for the tested setup and limits.

Source and full documentation: https://github.com/rickcedwhat/playwright-smart-vision
