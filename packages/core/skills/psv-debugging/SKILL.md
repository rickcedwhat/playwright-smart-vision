---
name: psv-debugging
description: Diagnoses and maintains Playwright Smart Vision template, OCR, action and state failures with visual evidence while preserving test intent. Use when PSV cannot locate/read a control, a test passes the wrong state, or a UI change affects saved assets.
metadata:
  library: "@rickcedwhat/playwright-smart-vision"
  library_version: "0.5.0"
  type: core
  source_paths: "src/field-extractor.ts, src/screen-result.ts, src/element.ts, src/author/options.ts"
---

# Diagnose before changing acceptance

Separate four questions: did the target locate, is the value region readable, did the input action work, and does the final state satisfy the user's intent? A location confidence problem is different from empty OCR or a failed replacement action.

Inspect the failure screenshot/trace, requested template, best candidate and configured read region. If the candidate resembles a different saved target, inspect the library before creating a duplicate. A low-confidence/missing anchor makes live values unavailable; unavailable is not an empty value and must not pass an empty assertion.

- Wrong template/appearance: compare the actual crop and current screen. For a known accepted permanent redesign, update the canonical asset. For coexisting images of the same state in a hand-written screen, extend its `template` array. Give distinct states separate variants. Check `info().appearance` and `info().variantRejection` before recapturing. See [migration and failure examples](../psv-test-writing/references/appearances.md). Missing/wrong behavior remains failing until its expectedness is confirmed.
- Wrong/missing OCR: inspect the value crop and effective `read`, `ocrSource`, charset, swaps and overflow. Use live OCR for current default/selected text and a bounded region excluding labels and menu options. Inspect named parts individually. Crop geometry is relative to the matched anchor; numeric geometry belongs in reviewed authoring, not fixed runtime screen clicks.
- Wrong input: native insertText and canvas key events differ. Select-all may be ignored by a canvas. Choose a compatible explicit action recipe and assert the resulting value; do not claim replacement support from empty-field entry.
- Wrong selection/state: verify the selected value or checkbox/button state, not page-wide text presence. A menu option visible elsewhere must not satisfy the control assertion.

Supported option patches update canonical and runtime definitions together:

```ts
import { configure } from '@rickcedwhat/playwright-smart-vision/configure';
import { patchElementOptions, patchPartOptions, applyScreen, validateScreenAuthoring } from '@rickcedwhat/playwright-smart-vision/author';

await configure({ storage: { root: './submission/screens' } });
// The selectedContact target must already have a reviewed bounded ocrRect.
patchElementOptions('customer-form', 'selectedContact', { ocrSource: 'live' });
patchPartOptions('customer-form', 'birthdate', 'month', { charset: { only: ['0-9'] } });
const validation = validateScreenAuthoring('customer-form');
if (!validation.valid) throw new Error(validation.errors.join('\n'));
applyScreen('customer-form');
```

Use glyph allowances only for observed OCR confusions, after checking the crop. Do not normalize a different business value into the expected result. Preserve existing read/part/variant refinements during Apply. Rerun the specific assertion and a deliberately wrong-input control in an isolated copy.

For maintenance, retain the old baseline and show the asset/config/test diff. State what changed, why it is expected, how it was validated and what is unresolved. Ask the user with the affected evidence when intent is unknown. Do not weaken assertions or reinterpret missing controls as valid variants merely to get a green run.
