# UI Strats checkboxes

Open **UI Strats → Checkboxes** to try a dark checkmark, a solid blue fill
like CRM, and a white checkmark on blue. All three start unchecked.
**Reset** clears them.

![All three canvas checkboxes checked, showing a dark checkmark, solid blue fill, and white checkmark on blue](checkboxes-checked.png)

**CRM replay.** On the saved failing frame from #149, the checked template
matched the right control at confidence 1.0. The 20×20 crop was correct, but
the semantic reader counted zero dark interior pixels and returned
`unchecked`. Reading each row of the crop directly counts 196 dark pixels
and returns `checked` on the same frame.

The [Playwright check](../../core/tests/ui-strats.spec.ts) verifies both
states for all three styles using pixels from the canvas. It calls
`check()` and `uncheck()` twice per state to check idempotence, and checks
that Reset clears a selected box.
