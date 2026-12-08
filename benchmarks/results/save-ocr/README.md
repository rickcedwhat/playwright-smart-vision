# The green Save button OCR miss

![White Save label on the green CRM button](green-save.png)

I replayed the [original failing screenshot](../../../packages/core/tests/fixtures/crm-save-ocr.png)
from the adoption trial (PR #155, verifier run 1). The full-screen sparse
pass found **29 words**, including the dark `Ada` label, but found neither
button label. The same sparse pass read `save` when given just the green
button crop. Inverting the full screenshot still missed the button. Automatic
page segmentation on the original full screenshot found both `Save` and
`Close`. Those comparisons point to page segmentation.

Live text lookup now tries automatic segmentation on the same screenshot
when sparse OCR has no match for the query. Sparse matches still return
immediately. A miss costs a second OCR pass without a new capture. The [Chromium regression](../../../packages/core/tests/ocr-page-text.spec.ts)
uses the original pixels, verifies that `getByText('Save')` clicks the right
region, and checks that the dark-text control keeps its sparse coordinates.

Source SHA-256: `fc23551bcb82050862a604fc13cc4ee1fe0037f0dbfa5e7bca67f071bbb0f61b`.
