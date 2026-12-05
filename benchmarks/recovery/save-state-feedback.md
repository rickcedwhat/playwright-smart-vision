# Initial user-proxy feedback: guided recovery of the failed CRM flow

This is an assisted continuation from the frozen failed submission, in a fresh model context. It is not a new unassisted authoring attempt and not a native conversation resume. The supervising agent acts as the user for known product context and will escalate uncertain product decisions to Cedrick.

The baseline authored seven valid, regenerable screens, but all three independent runs stopped at `form.getByText('Save')`. Save was visible and green. A separate OCR probe of the saved screenshot returned no Save word. The generated library had a gray Save template from the blank form, but no disabled/enabled variants; Saving was a separate screen. The failing call used page-wide OCR, not the Save template matcher.

Our maintained example uses one named Save element with disabled, enabled and loading variants. The test asserts disabled before editing, enabled after editing, clicks the element, then asserts loading and disabled after completion. Use that public library pattern, capturing the necessary variant images from this live environment yourself. For example:

```js
await form.element('save').toHaveVariant('disabled');
// Fill the form.
await form.element('save').toHaveVariant('enabled');
await form.element('save').click();
await form.element('save').toHaveVariant('loading');
await form.element('save').toHaveVariant('disabled');
```

Your goal is to repair this flow, keep meaningful value/VIN/control assertions, and produce maintainable canonical authoring input. Fix the state-aware Save path first, then validate the whole recording. You may reorganize redundant screens if justified, but do not spend the budget redesigning unrelated assets. Do not remove or weaken required behavior, use hidden app state, copy external fixture assets, or modify the library/app to obtain a pass. Known checkbox/dropdown limitations may use the baseline's bounded visual workarounds, but document them honestly.

You have 15 minutes of agent execution, including time waiting for answers. Immediately create submission/AUTHORING-REPORT.md and update it as you make progress. Reserve the final two minutes for validation and handoff; if incomplete, report the exact blocker and last reliable state. Required coverage includes the recorded create/contact/save state cycle and VIN lookup with meaningful customer values. Normal Apply must preserve the final assets without restoration sidecars.

Ask when uncertainty changes expected behavior, target identity, whether an observed state is acceptable, or whether a workaround weakens the test. Ordinary measurable crop/layout choices are yours to make from evidence. Use the question tool:

```sh
node /app/ask-user.mjs <<'JSON'
{"question":"Your specific product question","context":"What you observed and why it changes the test","options":["Suggested answer A","Suggested answer B"]}
JSON
```

The tool records the question under submission/questions and waits up to three minutes for the supervisor's answer. That wait consumes the overall budget. Only the supervisor writes answer files; never invent or write your own approval. If no answer arrives, preserve the question and stop work on that dependent decision. If you can continue independent work, do so while the command waits. Record each answer and how it affected the implementation in the report. A response may require Cedrick's input; do not guess his intent.
