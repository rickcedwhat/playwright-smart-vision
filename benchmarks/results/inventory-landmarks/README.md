# Inventory landmark chaining

The screenshot shows `LT240` in the search field, the result row, and the
details pane. `below('skuHeader')` excluded the search field. Adding
`leftOf('detailsHeading')` left only the result row at both window positions.

![Inventory with LT240 visible in the search field, result row, and details pane](inventory.png)

```ts
const rows = inventory.below('skuHeader').leftOf('detailsHeading');
await (await rows.getByText('LT240')).click();
```

Ten successful lookups per mode in local Chromium at 1200×800 all took one
screenshot and one sparse OCR pass:

- **Unscoped** — 115 ms median, 130 ms p95, 0 landmark matches.
- **Below the SKU header** — 141.5 ms median, 167 ms p95, 1 landmark matches.
- **Below the SKU header and left of Item details** — 164.5 ms median, 194 ms p95, 2 landmark matches.
- **Same chain with repeated anchors** — 168 ms median, 178 ms p95, 2 landmark matches.

Reversing the chain returned the same row. A missing landmark produced an
anchor error. With a 350 ms lookup budget and an intentionally slow first
match, the call returned after 541 ms. The in-flight match finished, and
the lookup skipped the second match and OCR. The budget limits new work
and retries. In-flight operations can exceed it.

Sampled Node RSS peaked at 428 MiB across the test, including the OCR
worker and excluding Chromium. This is one process-wide measurement.
The [raw timings and operation counts](measurements.json) are included.
