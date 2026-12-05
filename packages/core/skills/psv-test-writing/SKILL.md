---
name: psv-test-writing
description: Writes and updates Playwright Smart Vision tests for canvas or remote-desktop interfaces, including fixture setup, action recipes, named parts and value/state assertions. Use when writing tests against authored PSV screens.
metadata:
  library: "@rickcedwhat/playwright-smart-vision"
  library_version: "0.4.0"
  type: core
  source_paths: "src/screen.ts, src/element.ts, src/strategies.ts"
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

test('edits a customer', async ({ page, screen }) => {
  await page.goto('/');
  const form = screen('customer-form');
  await form.waitFor();
  await form.element('firstName').fill('Ada');
  await form.element('firstName').toHaveValue('Ada');
  await form.element('birthdate').part('month').fill('04', {
    strategy: Strategies.Fill.backspaceAndType({ maxLength: 2 }),
  });
  await form.element('birthdate').part('month').toHaveValue('04');
});
```

Choose the input recipe from the target's observed behavior:
- Default `selectAllType()` selects all, clears, then uses `insertText`. Native/paste-capable inputs often support it; event-only canvases may ignore it.
- `clearAndType()` uses keyboard events but still requires select-all support. Filling an empty field does not prove replacement works.
- `backspaceAndType({ maxLength })` focuses, sends End and a known bounded number of Backspaces, then types. Use only with compatible focus/End/Backspace behavior and a known clearing bound.
- Existing presets expose their action portion as `presets.webview.strategies.actions`, etc. Reusing that portion does not configure OCR.

Assert the result after input. There is no automatic fallback cascade. Actions configured through `actionStrategies` are fixture-scoped; partial screen overrides use `screen(name, { actions: {...} })`, and fill/click calls accept `{ strategy }`. Omitted or undefined entries inherit. For non-fixture integrations, `init({ page, strategies: { actions } })` associates actions with that page. OCR/storage/capture defaults and `release()` remain shared runtime concerns.

Use named parts for multi-cell fields, asserting every required segment. Locate changing table data through current text or a verified value region, rather than per-customer cell images or fixed screen coordinates. `getByText()` is page-wide OCR; a visible option or label does not establish a selected field value.

Selected/default values need an authored `ocrSource: "live"` and bounded `ocrRect` excluding labels/menu options. Call `toHaveValue()` on that named element or part. The legacy changed-ink default can read nothing when current text equals the reference. Live OCR returns text; it does not snap to the nearest allowed option.

For stateful controls, assert the observed transition: disabled → enabled → loading → disabled is different from proving persistence. Prefer `check()`/`uncheck()` plus state assertions where the authored checkbox is readable. Use authored variants for legitimate appearances, not to accept an unconfirmed defect.

Keep required observations, optional checks and exclusions explicit. A green run or a coverage manifest is not proof of coverage. Challenge important assertions in separate diagnostic copies with an incorrect input/state while retaining the expected assertion; confirm failure at that assertion. Preserve original outputs. Ask the user about unknown product intent; an unanswered question is not approval.
