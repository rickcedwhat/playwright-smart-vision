# Inventory · Two themes, one stock check

**One extra image kept both themes working. The test still caught the wrong stock every time.**

The test searches for LT240, opens Label Tape and checks the selected item.
Only the title bar colors changed. Both appearances must remain supported.

| Original title | Alternate title |
| --- | --- |
| ![Navy Warehouse Inventory title](warehouse-title.png) | ![Gold Warehouse Inventory title](warehouse-title-gold.png) |

### What broke

The original template scored **1.000** on navy and **0.492** on gold, below
the **0.700** threshold. The orange outline in the [actual trace feedback](feedback.png)
landed on an empty edge of the window. None of eight other templates matched.
Using that candidate as a new template would have saved the wrong pixels.

### What the fresh agent changed

The agent used the [failure screenshot](reference-inventory-gold.png) and
`compareScreen` to locate the real title. It kept navy and added gold as
variants of the same element. No new screen, threshold change or test edit.

The agent also found [a readiness bug](https://github.com/rickcedwhat/playwright-smart-vision/issues/251).
Both variants scored about 1.000 with `probeElement`, yet `waitFor()` scored
0.000 on both. The agent made **Find item** the readiness check. The test
still verifies the title before typing.

```ts
await inventory.waitFor();
await inventory.element('warehouseTitle').toHaveValue('Warehouse Inventory');
// After filtering and opening LT240
await details.element('units').toHaveValue('24 units');
```

### Did the repair hide a defect?

| Gold theme · 3/3 passed | Same theme, wrong stock · 3/3 rejected |
| --- | --- |
| ![Label Tape with 24 units](stock-24.png) | ![Label Tape with zero units](stock-0.png) |

All three failures reached the stock assertion and reported **expected 24 units,
actual 0 units**. Navy passed 3/3 before and 3/3 after repair. The traces
showed the click inside the filtered Label Tape row in all nine replays.
All three screens validated and survived two Apply cycles. All 11 repaired
coverage references resolved and were checked against their source lines.

[Agent changes](repair.diff) · [Run results and fingerprints](results.json) · [Replay instructions](../../../README.md#inventory-theme-replay-147)

One fresh Codex agent worked in a separate Linux consumer with the packaged
library, failure evidence and the instruction to support both appearances.
It asked no questions. Before the trial the supervisor migrated only the
archived fixture calls to `vision.screen()` and used the current verifier,
which ignores Apply timestamps. This tests a single color change at a fixed
position. It does not measure scaling or prove that diagnostics saved time.
