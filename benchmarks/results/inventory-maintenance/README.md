# Inventory maintenance trial

The frozen test passed three times on the original app, and all three screens
survived Apply. The test finds Label Tape by SKU and checks its details,
including `24 units`. One fresh agent maintained that same test across three
updates. Independent replays passed 3/3 on the original, moved, and updated
header deployments. The stock regression was caught 3/3.

## 1. Window moved

<img src="baseline-position.png" alt="Before: Inventory window near the upper left" width="300"> <img src="moved-position.png" alt="After: Inventory window moved down and right" width="300">

The original test passed at the new position. The agent kept the existing
assets for this case.

## 2. Column header changed

<img src="moved-header.png" alt="Before: SKU" width="205"> <img src="appearance-header.png" alt="After: Item code" width="205">

The old `SKU` anchor failed in all three runs. The agent authored the unchanged
neighboring `Item` heading as the new anchor. The lookup still starts below the header row, and the test kept every
assertion.

## 3. Stock regressed

<img src="appearance-stock.png" alt="Before: Label Tape, LT240, 24 units" width="290"> <img src="regression-stock.png" alt="After: Label Tape, LT240, 0 units" width="290">

With the new anchor, the test reached the detail panel and failed because it
expected `24 units` and read `0 units`. The stock assertion stayed in place.

The agent asked no product questions. Its coverage manifest still points to
old line numbers and describes the retired SKU anchor. The behavioral checks
can pass while those review references are stale.

[Agent source diff](agent-source.diff) · [New Item template](item-header-template.png) ·
[Independent replay results](results.json)
