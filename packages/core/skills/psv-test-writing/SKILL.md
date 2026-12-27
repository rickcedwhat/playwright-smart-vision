---
name: psv-test-writing
description: Writes and updates Playwright Smart Vision tests for canvas or remote-desktop interfaces, including fixture setup, action recipes, named parts and value/state assertions. Use when writing tests against authored PSV screens.
metadata:
  library: "@rickcedwhat/playwright-smart-vision"
  library_version: "0.5.0"
  type: core
  source_paths: "src/screen.ts, src/screen-result.ts, src/element.ts, src/strategies.ts, src/menu-region.ts, src/utils/scaled-ocr.ts"
---

# Write visual tests

Use the installed package's public exports. The ordinary Playwright fixture provides per-test action configuration; a separate `init()` hook is unnecessary for fixture tests.

```ts
import { createFixture, Strategies } from '@rickcedwhat/playwright-smart-vision';

const test = createFixture();
test.use({
  storageRoot: './submission/screens',
  actionStrategies: { fill: Strategies.Fill.clearAndType() },
});

test('edits a customer', async ({ page, vision }) => {
  await page.goto('/');
  const form = vision.screen('customer-form');
  await form.waitFor();
  await form.element('firstName').fill('Ada');
  await form.element('firstName').toHaveValue('Ada');
  await form.element('birthdate').part('month').fill('04', {
    strategy: Strategies.Fill.backspaceAndType({ maxLength: 2 }),
  });
  await form.element('birthdate').part('month').toHaveValue('04');
});
```

Await Smart Vision assertions directly, as shown above. On named elements
and parts, use `toHaveText('Settings saved')` for the whole whitespace-normalized
read, `toContainText('Settings saved')` for a partial OCR match and `toHaveValue()`
for field values.

For exact wording, check that the read region includes trailing words and
punctuation. Remove `overflow` from the assertion and any applicable part,
element or OCR strategy. Omitting it at the call site still inherits configured
rules. For example, inherited `overflow: 'end'` can accept `Settings saved?`
when you expect `Settings saved`.

Use `toBeVisible()`
on a named element to check its visual match. A part's visibility inherits the
parent's match confidence, so author a separate named target when the part
must be visible independently. Use Playwright `expect()` for Playwright
locators and page checks in hybrid tests. For static text that also appears
in the reference screenshot, author a bounded live OCR read region before
asserting the text.

Choose the input recipe from the target's observed behavior:
- Default `selectAllType()` selects all, clears, then uses `insertText`. Native/paste-capable inputs often support it; event-only canvases may ignore it.
- `clearAndType()` uses keyboard events but still requires select-all support. Filling an empty field does not prove replacement works.
- `backspaceAndType({ maxLength })` focuses, sends End and a known bounded number of Backspaces, then types. Use only with compatible focus/End/Backspace behavior and a known clearing bound.
- Existing presets expose their action portion as `presets.webview.strategies.actions`, etc. Reusing that portion does not configure OCR.

Assert the result after input. There is no automatic fallback cascade. Actions configured through `actionStrategies` are fixture-scoped; partial screen overrides use `vision.screen(name, { actions: {...} })`, and fill/click calls accept `{ strategy }`. Omitted or undefined entries inherit. For non-fixture integrations, `init({ page, strategies: { actions } })` associates actions with that page. OCR/storage/capture defaults and `release()` remain shared runtime concerns.

Use named parts for multi-cell fields, asserting every required segment. Locate changing table data through current text or a verified value region, rather than per-customer cell images or fixed screen coordinates. `getByText()` is page-wide OCR; a visible option or label does not establish a selected field value.

Selected/default values need an authored `ocrSource: "live"` and bounded `ocrRect` excluding labels/menu options. Call `toHaveValue()` on that named element or part. The legacy changed-ink default can read nothing when current text equals the reference. Live OCR returns text; it does not snap to the nearest allowed option.

Assert field data with `toHaveValue()`. If OCR reads IL as m, inspect the crop with `validateRead()` before changing the test. A saved appearance alone cannot establish a business value. Challenge any fallback with a plausible wrong value (IN for IL) and an empty field. For a field with an OCR rectangle, variant matching requires one unique matching value crop inside the template. Check `info().variantRejection` if the label is visible but no appearance matches.

[Choose a state, appearance or theme check](references/appearances.md) when the design varies.
For a known uniform resize, use `vision.screen(name, { scale: 1.25 })` with the original templates. Measure live screenshot pixels divided by authored pixels. After a mid-test zoom, call `preview.setScale(ratio)` between actions on the same screen. Use the absolute ratio, keep named elements and repeat any OCR text lookup. Check another landmark and reject a wrong state. Do not guess a scale to hide a layout change or save duplicate enlarged crops.

Keep alternate labels under one variant and use `toHaveVariant('loading')` for progress.
For a status color, inspect `await badge.getColors()` on a tight template.
Use `await badge.toHaveColors(['#008b69'], { minPixels: 50 })` with a threshold
based on the actual indicator. A color anywhere in the crop counts.
Reserve `toHaveAppearance('modern')` for a required rendering and `toHaveTheme('dark')` for declared landmarks on one frame.
Use explicit `enabled` flags for availability. Negated variant assertions require a confirmed other state.
Check transient feedback immediately after the action and verify that removing it breaks the test.
For an unrelated interruption, register `addScreenHandler` inside a `createFixture()` test before the affected action. Use a saved screen with a distinctive trigger and dismiss only approved interruptions. The fixture unregisters unused handlers at test end. Never dismiss the feedback under test.

For read-only text in a details panel, scope OCR to live landmarks, for example
`inventory.below('detailsHeading').rightOf('detailsHeading').above('availability')`.
Find the value with `await scope.getByText(/^\d+ units$/, { strict: true })` and assert
`await quantity.toHaveText(/^24 units$/)`. Keep the expected number out of the
lookup so a changed quantity can be reported. Use `toHaveValue` for a field.

For stateful controls, assert the observed transition: disabled → enabled → loading → disabled is different from proving persistence. Prefer `check()`/`uncheck()` plus state assertions where the authored checkbox is readable. Use authored variants for legitimate appearances, not to accept an unconfirmed defect.

Keep required observations, optional checks and exclusions explicit. A green run or a coverage manifest is not proof of coverage. Challenge important assertions in separate diagnostic copies with an incorrect input/state while retaining the expected assertion; confirm failure at that assertion. Preserve original outputs. Ask the user about unknown product intent; an unanswered question is not approval.

For a mouse-driven dropdown that paints a menu immediately above or below
the field, configure `actionStrategies.selectOption` with
`Strategies.SelectOption.visualMenu()`. Then call
`await form.element('contactMethod').selectOption('phone')`. PSV compares
the closed and opened frames, clicks only a unique matching option in the
changed panel, and verifies the selected value. Keep field geometry in the
authored live value region. Use `visualMenu(region)` only for known geometry
that detection cannot handle (bounds relative to the live value). Explicit
recipes require bounded live OCR and do not verify through clipboard reads.
Use `Strategies.SelectOption.keyboard()` for controls that support typing and
Enter, or supply a custom recipe. Set `actionStrategies.selectOption` to reuse
a recipe per fixture, or use a screen or call override. Omitting a recipe
retains the legacy unverified keyboard behavior.

Named actions such as `await form.element('save').click()` check for competing
placements, but can miss a second control. A single match doesn't establish
which record owns the control. When records repeat, narrow the search with
a distinctive record landmark and verify the result on the intended record.
On `AmbiguousPlacementError`, inspect both candidate crops if available.
For sensitive screens, use `vision.screen('customer', { placementCrops: false })`
to omit these attachments and earlier live OCR crops. Observed text can
still appear in failures. When a notification disappears, check the earlier
observation and its OCR input before changing the template or timeout.
A missing final anchor alone cannot tell you what appeared.
The `strict` option below belongs to text lookup.

For dynamic text, prefer a strict scoped lookup and the returned element's
`click()` over a separate OCR helper and `page.mouse.click()`. Built-in OCR
can retry small text at 2× on the same capture. Keep the full identifier.

Use `screen.below('skuHeader')` to exclude the search field. When the same
text also appears in the adjacent details pane, use matched landmarks for
both boundaries:

```ts
import type { ScreenResult } from '@rickcedwhat/playwright-smart-vision';

export async function clickInventoryRow(inventory: ScreenResult) {
  const rows = inventory.below('skuHeader').leftOf('detailsHeading');
  await (await rows.getByText('LT240', { strict: true })).click();
}
```

Use `notifications.below('notificationHeading').above('activityLog')` when
the same message can appear in both a notification area and the activity log.

Author stable named templates for the landmarks. `below()` uses the bottom
edge, `above()` uses the top edge, `leftOf()` uses the left edge and
`rightOf()` uses the right edge. The scope
intersects those edges and includes only whole OCR words. Each attempt matches all required landmarks
on one capture. A missing landmark is an error, including for
`getAllByText()`. Polling lookups share one timeout across the chain.
Use `strict: true` when a click requires one OCR result. It checks uniqueness
at lookup and again before dispatch. The default selects the first match.
Built-in strict string lookup can spend up to three OCR passes on the same
frame. A timeout does not prove there were duplicates. A single recognized
label does not establish record identity. Narrow the scope with a landmark
or use a stable row identifier when controls repeat.
Use `getAllByText()` when multiple results are intentional.

For a read-only quantity, scope to the visible labels around it. Locate the
format first so an incorrect number still appears in the assertion failure.

```ts
import type { ScreenResult } from '@rickcedwhat/playwright-smart-vision';

export async function checkStock(inventory: ScreenResult) {
  const stock = inventory.below('detailsHeading').rightOf('detailsHeading').above('availability');
  const quantity = await stock.getByText(/^\d+ units$/, { strict: true });
  await quantity.toHaveText('24 units');
}
```

For floating labels, save matching full-field crops for the empty and raised
states. In `defineScreen`, use `valueMask: { placeholder: 'inline.png' }`
with those two templates, `ocrSource: 'live'` and one shared authored
`ocrRect` inside the outline. Keep the raised label outside it. Verify
`toHaveValue('')`, replace the value, then verify `toHaveValue()` on the
same field. For a canvas that listens only for key presses, use the
`clearAndType()` fill strategy shown above.
