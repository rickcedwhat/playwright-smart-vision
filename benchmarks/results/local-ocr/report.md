# Which OCR job should PSV offer first?

**Start with an optional reader for fields PSV has already located.** In this
small English canvas sample, RapidOCR read all 27 crops in recognition-only
mode. Finding text anywhere on the screen cost considerably more.

## One real regression

[Inventory with stock](../inventory-maintenance/theme/stock-24.png) and
[Inventory with zero stock](../inventory-maintenance/theme/stock-0.png)
differ by the number beside LT240. This is the assertion from the
[maintenance trial](../inventory-maintenance/theme/report.md).

```ts
await details.element('units').toHaveValue('24 units');
```

| Expected pixels | Full-screen Tesseract sparse | Mirage | RapidOCR |
|---|---|---|---|
| ![24 units](stock24-units.png) | 24 units | 24 units | 24 units |
| ![0 units](stock0-units.png) | 0 units | **O units** | 0 units |
| LT240 in the zero-stock details | LT240 | **LTZ40** | LT240 |

No engine returned 24 units on the changed screen. Mirage would still have
flagged a difference, but the error message would misstate what the user saw.
A separate crop fixed LT240 and returned only 0 for the quantity. We replayed
screenshots through OCR here. The example assertion shows what depends on the read.

## If we know the field bounds

| Single-line reader | Exact after PSV normalization | Median / p95 | Peak process RSS |
|---|---:|---:|---:|
| Tesseract.js | 25/27 | 5.56 / 17.84 ms | 159 MiB |
| RapidOCR recognition only | 27/27 | 6.73 / 9.99 ms | 199 MiB |

Tesseract returned `swe` for Save and dropped the colon in Contact Method.
The default character allowlist excludes the colon. Both readers got both
quantities right. The field comparison uses original crops without live PSV
preprocessing or application I/O. It measures an adapter opportunity.

## If we have to find the target

![Dropdowns screen with six Email labels, including one open menu option](../../../packages/demo-app/review/dropdowns-menu.png)

The six Email labels give us a useful test of ambiguity. Sparse OCR found
only the option in the open menu. PSV retries automatic segmentation on a
miss, so a single result can appear unique here. A strict match among detected
boxes cannot establish that only one copy is visible.

| Engine | Exact screen / crop | Query centers inside targets | Email hits | Median / p95 full frame | Peak RSS |
|---|---:|---:|---:|---:|---:|
| Tesseract.js | 15 / 26 | 21/27 | 1/6 | 114 / 197 ms | 217 MiB |
| Mirage | 24 / 20 | 24/27 | 5/6 | 134 / 258 ms | 219 MiB |
| RapidOCR | 27 / 27 | 27/27 | 6/6 | 370 / 594 ms | 2,527 MiB |

Each exact column is out of 27. We sent each crop through the same page
pipeline in this table. Tesseract times cover sparse segmentation. For lookup
we also score PSV's automatic retry, which recovered Save and Close and cost
122 ms at the median. Case and punctuation affect exact reads.
The matcher normalizes query text separately. No clicks were dispatched.

- RapidOCR's word boxes could locate Inventory inside Warehouse Inventory.
  The phrase box alone could not. RapidOCR and Tesseract both returned an
  extra SKU hit in the placeholder. No engine found the absent Refund target.
- RapidOCR's process high-water mark rose from 565 MiB after CRM to 1,855 MiB
  by the email crop. It peaked during the checked fixture. This includes all
  screens and crops in a reused process. Investigate before using it in retries.
- Checked and unchecked CRM captures have the same label. Keep the checkbox
  strategy responsible for state. Mirage called seven of eight marked static
  regions buttons or text fields. Keep model roles reviewable.

## Where a second engine helps

PSV Detect returned 15 exact strings in the marked areas in 717 ms median
including geometry, worker setup and file writes. Filling only empty areas
from either Mirage or RapidOCR raised the count to 25. Both quantities still
read `units` because Detect already had partial text there. Show disagreements
to an author. Never switch engines until an assertion happens to pass.

## Installation and scope

The tracked English Tesseract file occupies 5.0 MiB. Mirage added 20.6 MiB
of weights and used Cactus runtime 4.2.2. RapidOCR bundled 30.3 MiB of ONNX
models. Its Python package and ONNX Runtime downloads were about 26 and 22
MiB respectively, plus shared dependencies. The combined Python environment
occupied 259 MiB on this Mac. Cached Hugging Face assets worked with
`HF_HUB_OFFLINE=1`. This was not a network-isolated test. No model files ship
with this benchmark.

Tesseract and RapidOCR did not supply UI roles. A dedicated screen parser
such as OmniParser would need a separate role benchmark. This trial covers
the three requested engines.

Keep Tesseract as the default. Test a consumer-provided crop reader in #254,
and treat word location and UI classification as independent capabilities.
Before a default change, test unrelated layouts, font sizes, scale and other languages.

[Reproduce and inspect the method](../../README.md#local-ocr-comparison-253) ·
[Measurements, models, software versions and image hashes](results.json)

Apple M4 Pro, five 1200 × 800 screens, 27 hand-marked targets, four additional
reference crops. Five warm samples per image. No warm output changed.
The two stock screens share most pixels. Counts describe these examples only.
