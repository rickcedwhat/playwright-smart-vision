# When is a saved template worth maintaining?

**Use text for a unique label, landmarks for repeated text, and a field read for a changing value.**
Save a crop when the pixels themselves matter or OCR misses the control. These are results for
20 hand-picked cases on 12 frozen inputs at `ae000de`. No runtime behavior changed.

## One screenshot, two different mistakes

![Inventory with LT240 in search, the row and the item details](../inventory-maintenance/theme/stock-24.png)

**Find the row.** Plain `getByText('LT240')` clicked the search field. Adding
`strict: true` stopped the click and reported all three matches. Two landmarks
isolated the row, at the cost of two crops and a second capture before the click.

```ts
const row = await inventory.below('sku').leftOf('details').getByText('LT240');
await row.click();
```

**Check the quantity.** In the [changed frame](../inventory-maintenance/theme/stock-0.png),
*24 units* became *0 units*. The old quantity crop still clicked at 0.764 confidence.
A field anchored to *Label Tape* read *0 units* and correctly failed the first
assertion below. The second passed without adding a new template.

```ts
// Separate tests on the changed frame
await inventory.element('tape').toHaveValue('24 units'); // fails, actual "0 units"
await inventory.element('tape').toHaveValue('0 units');  // passes
```

The fixture names the field `tape` and stores a relative read region beside the
item ID. Only the stable title is in the anchor. A production field would benefit
from a name like `stockQuantity` and a label shared across items.

## Compare like with like

On the **14 shared cases**, 12 targets were present and two absent. A hit means
the click landed inside the requested target. These were inert screenshots,
so the benchmark does not test the app's response to a click.

| Lookup | Hit | Miss | Wrong place | False pass | Correct rejection | Warm median |
|---|---:|---:|---:|---:|---:|---:|
| Full OCR | 8 | 3 | 1 | 0 | 2 | 134.5 ms |
| Scoped OCR | 9 | 3 | 0 | 0 | 2 | 321.5 ms |
| Template | 10 | 2 | 0 | 1 | 1 | 64 ms |

On **all applicable cases**, coverage differs. The field check located the read
region, transcribed the actual value and made the correct assertion decision on
4/4 trials, including one deliberately wrong expectation. These cover just three
distinct values. Text searches test a supplied string, not free transcription.

| Evidence | Cases | Hit / miss / wrong | False pass / rejected | Init + first action (ms) | Warm median | OCR calls | Unique crops / bytes |
|---|---:|---|---|---|---:|---:|---:|
| [Full](full.json) | 19 | 10 / 5 / 1 | 0 / 3 | 87 + 325 | 132 ms | 30 | 0 / 0 |
| [Scoped](scoped.json) | 15 | 10 / 3 / 0 | 0 / 2 | 87 + 698 | 312 ms | 38 | 5 / 13,035 |
| [Template](template.json) | 19 | 13 / 3 / 0 | 1 / 2 | 95 + 134 | 50 ms | 0 | 11 / 27,368 |
| [Anchor + live OCR](field.json) | 4 | — | — | 86 + 130 | 85 ms | 4 | 2 / 4,097 |

## Where a second crop helped

| Change | Observed result | What to write |
|---|---|---|
| Unique *Save* | Sparse OCR missed it again. Automatic segmentation recovered it on the same frame. | `await (await crm.getByText('Save')).click()` needed no crop. |
| [Classic](../../paired/frames/classic.png) → [new wording](../../paired/frames/modern.png) | The old crop scored 0.485. OCR found *Saving* in the new copy but missed the classic. | Grouping both under `loading` (+2,524 bytes) let `toHaveVariant('loading')` accept both and reject *Save*. |
| [Moved](../../paired/frames/moved-frame.png) → [125% scale](../../paired/frames/scaled-frame.png) | The original crop followed the move. All three missed the scaled button. Even the scope landmark failed before OCR. | See the follow-up below for known bitmap sizes. Recheck the target and landmarks after zoom changes. |
| [Light](../../paired/frames/original.png) → [dark](../../paired/frames/dark.png) | Both full OCR and the light heading crop missed dark. | Adding just the dark heading (+4,683 bytes) restored the click. |
| Green → [red](../../paired/frames/wrong-color.png) | Text found *Connected* in both. Grayscale `toHaveVariant('green')` accepted red at 0.99998. | `toHaveAppearance('green.png')` accepted green and rejected red. |
| Star icon and [brief toast](../notification-toast/README.md) | Template located the icon and caught the toast. Full OCR missed the isolated toast. | Use an icon crop. For toasts test timing and wrong copy separately, as in the linked live study. |

**Hidden work.** On fresh bindings with only *Save*, `toBeVisible`,
`toHaveVariant` and `toHaveAppearance` made zero OCR reads. Adding an unrelated
live *First Name* field caused one field read for each of the first two checks.
The RGB check still made zero. This is a measurement of these paths, not a
reason to change which assertion expresses the user's intent.

## Reproduce

From the repository root with workspace dependencies and Playwright Chromium installed
(the first OCR run may download English data), choose a fresh output directory.

```sh
pnpm build
node benchmarks/paired/run.mjs paired-results
node benchmarks/paired/summary.mjs paired-results
node --test benchmarks/tests/paired.test.mjs
```

Use `node benchmarks/paired/summary.mjs benchmarks/results/paired-ocr-001` to
inspect the committed matrix without running a browser. A dash means inapplicable.
There is no text query for the icon, no scope without a designated landmark,
no reference crop for the new zero value and no field read outside value cases.

- [Inputs and ground truth](../../paired/cases.mjs) come from the CRM Save regression,
  Inventory maintenance, the saved notification region and Appearance Lab
  previews from the [baseline](../../../packages/core/tests/appearance-baseline.spec.ts).
  Boxes were annotated from the fixture layouts before running the methods.
  Only crop authoring, relative field regions and scoring use coordinates.
  Many crops come from the exact positive frame. This favors templates.
- [Replay](../../paired/run.mjs) verifies decoded pixels on a blank canvas before
  each case. Public actions use `timeout: 0` for a single attempt, including
  normal segmentation fallback and click checks. Instrumentation records actual
  mouse destinations, raw OCR candidates **before** scope filtering (in each
  pass's pixel space), template scores, field reads and captures.
- Each method uses a fresh Node process and Chromium 153.0.8010.12 with cached
  language data. Initialization excludes browser launch, imports and fixture setup.
  The first action is CRM *Save* or the *Ada* field. Warm medians pool three
  runs per case, including instrumentation. Non-timing evidence must agree
  across repeats. Controls run once. Timings are local observations.
- Calls and crop bytes count one pass over each method's applicable cases,
  excluding controls, startup, reference screens and metadata. Crops are
  deduplicated within each method. Scoped OCR filters page results and can
  retry at higher resolution. It does not necessarily process fewer pixels.

## Follow-up · Can we reuse the button at 125%?

[The original button](../../paired/frames/classic.png) grew from 180 × 48 to
225 × 60 on [the frozen frame](../../paired/frames/scaled-frame.png).
The original appearances missed it. Two approaches recovered the exact bounds.

| Extra appearances alongside the originals | *Saving…* at 125% | *Save* at 125% | Moved at 100% |
| --- | --- | --- | --- |
| None | Miss | Unconfirmed | Loading |
| Resize the saved PNGs to 125% | Loading | Ready | Loading |
| Capture fresh PNGs at 125% | Loading | Ready | Loading |

The [runtime replay](../../../packages/core/tests/screen-scale.spec.ts) now
recovers the same bounds using only the original PNGs. For this known uniform
resize, prefer `vision.screen('preview', { scale: 1.25 })`. It also reads
*Atlas* and checks the click position. The earlier experiment below illustrates
the extra assets this saves.

```ts
// Inside the button definition
variants: {
  ready: { template: ['ready.png', 'ready-125.png'] },
  loading: { template: ['loading.png', 'loading-125.png'] },
}

// In the test
await preview.element('save').toHaveVariant('loading');
```

The heading crop aligns to whole pixels at both sizes. With either enlarged
heading, `below('title')` found *Connected* but still missed *Saving*. The
heading and button now share one screen definition.

```ts
await preview.element('save').toHaveVariant('loading');
await preview.below('title').getByText('Connected');
```

A plain `LABEL` with alternative templates can anchor a search even when the
matched heading is larger than the reference. PSV reports its text as
unavailable because it cannot compare differently sized crops. An empty-text
OCR assertion fails. Choosing an OCR or clipboard reader alone does not block
the refresh. Equal-size labels still support changed-text OCR. Fields and labels
with explicit changed-ink regions still require compatible comparison regions.

This simulates a uniformly stretched bitmap. Both enlarged references derive
from the same source artwork as the test frame. Browser zoom that redraws
text, changed layouts and unknown scales need separate evidence. No automatic
scale search runs in PSV.

Run `pnpm --dir packages/core exec playwright test appearance-scale.spec.ts`
from the repository root. The [test](../../../packages/core/tests/appearance-scale.spec.ts)
writes the crops and `scale.json` under the Playwright test output directory.

## Would a pixel allowance fix the 125% mismatch?

**Keep the strict default.** An allowance of 643 pixels accepts both unchanged
renders below. It also accepts a missing period in *Saving…* and a 2 × 2 red
mark on the frozen render. A percentage has the same problem because all
crops have the same 13,500 pixels.

| Live 125% button | 100% PNG resized by PSV | 125% reference from another position | 125% reference from the same position |
| --- | ---: | ---: | ---: |
| Frozen, unchanged | 598 | 0 | 0 |
| Frozen, 2 × 2 red mark | 602 | 4 | 4 |
| Frozen, last period removed | 619 | 22 | 22 |
| Frozen, 8 × 8 red patch | 662 | 64 | 64 |
| Canvas, unchanged | 643 | 39 | 0 |
| Canvas, 2 × 2 red mark | 647 | 43 | 4 |
| Canvas, last period removed | 663 | 61 | 22 |
| Canvas, 8 × 8 red patch | 707 | 103 | 64 |

The [replay](../../../packages/core/tests/appearance-tolerance.spec.ts) ran
`toHaveAppearance()` on the [frozen frame](../../paired/frames/scaled-frame.png)
and a fresh canvas draw of [the same artwork](../../paired/frames/classic.png)
in Chromium 153.0.8010.12. All 24 checks located the exact 225 × 60 button.
Each number counts pixels with at least one RGB channel differing by more than
eight levels. The allowance was simulated afterward.

For each rendering path we captured separate clean 125% references before
adding defects. When the canvas drew the image first at (0, 0) and then at (32, 32),
39 pixels exceeded the RGB tolerance. Replaying the already enlarged bitmap preserved every pixel.
The same-position column measures repeatability in this fixture. Different
renderers, fonts or machines may produce different counts.

Use `toHaveVariant('loading')` to check progress. If punctuation or color is
the requirement, use a stable rendering setup and a reference at the intended
size. Run `pnpm --dir packages/core exec playwright test appearance-tolerance.spec.ts`
to regenerate the crops and `tolerance.json` under Playwright's output directory.
