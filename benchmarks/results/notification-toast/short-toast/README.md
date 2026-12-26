# Can an agent test a 250 ms toast?

**The generated test passed 3/3 and rejected all nine bad runs.**
It still accepted extra text in an isolated assertion check.

The [previous agent](../paired-agents.md#which-duration-did-the-test-actually-verify)
spotted the short toast in the video and tested the 1,000 ms default. This
time we explicitly required the **250 ms** preset. A fresh Codex agent
started with the same recording and crops, the packaged library from
`f5788f9`, and empty test and screen folders.

## What the test checks

| Before selection | After selection |
| --- | --- |
| ![250 ms on a pale button](short-preset.png) | ![250 ms on a dark button](selected250.png) |

The text stays the same. The agent reported that a grayscale lookup
found the active image even before it clicked. Its final test counts
dark blue pixels to check that the selection took effect.

```ts
await notifications.element('shortPreset').click();
await notifications.element('selected250').toBeVisible();
await notifications.element('selected250').toHaveColors(['#294a6e'], { minPixels: 100 });

await notifications.element('saveSettings').click();
await notifications.element('saveFeedback').toHaveText('Settings saved', { timeout: 1500 });
```

![The saved template includes the Notification area heading and green toast](save-feedback.png)

The agent widened the template to include **Notification area** after
a misplaced crop read only “I”. The test uses named elements. The screen
definition still needs a 170 × 31 OCR region offset by 25 and 65 pixels
inside this template. That follows a moving window but needs review if the
text moves within the toast. The color check also assumes this palette.

## What changed between runs

| Normal | Wrong message |
| --- | --- |
| ![Green notification reads Settings saved](saved.jpg) | ![The same green notification reads Settings failed](failed.jpg) |
| **Missing** | **Right words in the wrong place** |
| ![Empty notification area](missing.jpg) | ![Settings saved beside Save settings, with the notification area empty](duplicate.jpg) |

These are frames from the first Playwright trace for each scenario.
The test, screens and templates were frozen before changing the app.
Each run reached the message assertion after a single Save click.

| Scenario | Result | First screenshot requested after Save |
| --- | --- | --- |
| Correct toast | 3/3 passed | 6.0–7.3 ms |
| Nothing appeared | 3/3 failed | 9.2–10.7 ms |
| *Settings failed* | 3/3 failed | 5.5–7.7 ms |
| *Settings saved* elsewhere | 3/3 failed | 8.1–11.5 ms |

## What a green result leaves open

**Exact wording.** The submitted string check accepts a substring.
In a separate check on a static `ScreenElement`, both methods accepted
`Settings saved` and rejected `Settings failed`. Only `toHaveText`
accepted `Settings saved?`. The four browser scenarios therefore give
**partial credit** for the exact-message requirement. For this target
with no overflow configured, use the following check for equality on the
OCR result. This suggestion was outside the frozen trial.

```ts
await notifications.element('saveFeedback').toHaveValue('Settings saved', { timeout: 1500 });
```

**Failure evidence.** Despite the different screenshots, all nine failed
runs ended with the same kind of error. Here is the first wrong-message run.

```text
Element "saveFeedback": live OCR anchor was not located (confidence 0.606).
```

The trace shows *Settings failed*. The final error alone cannot tell us
whether OCR ever read those words. The first screenshot request completed
within 79 ms in every run. Every retry started more than 450 ms after Save.
A longer timeout cannot bring the toast back. Preserve the earliest
mismatched read or crop alongside the last miss when diagnosing this case.

## Evidence and scope

- **Scanner.** The [source recording](../../../notifications/toast-flow.mp4)
  produced seven changes across 157 decoded frames. The evidence hash
  matches the [earlier guided exercise](../paired-agents.md).
- **Inspection.** All 14 unique PNGs matched images in the fresh agent's
  tool history by SHA-256. The agent identified the selected preset at
  3.92 s, [success at 4.48 s](../recorded-toast.png) and an empty area at
  4.72 s. The earlier 1,000 ms event was separate.
- **Runtime.** [Trial IDs, hashes and failures](results.json) and
  [capture windows by run](timing.json) come from the independent verifier.
  Each of three screen definitions survived regeneration. The timings
  measure request start and finish relative to the end of the Save click.
  The test checks the selected preset and feedback, not the precise lifetime
  of the toast. It did not use the variant polling option.
- **Repeat.** Follow the [short notification instructions](../../../README.md#require-the-short-notification-at-runtime-146).
  This was one agent on one demo. The [handwritten polling experiment](../README.md#live-variant-polling)
  used a different assertion and started waiting before the trigger.
