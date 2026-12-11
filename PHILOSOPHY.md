# Playwright Smart Vision maintainer philosophy

Use this guide when designing APIs, reviewing changes, or deciding which
playground results justify a library feature.

**Help people test what they can see in a canvas or remote desktop, using
Playwright tests they can read, review, and maintain.**

## Let live pixels answer runtime questions

Find a visual landmark on the current frame and derive locations from the
evidence it gives us. Prefer named targets and relationships between them, such
as text below a header, when a window can move or a layout can change. A
rectangle relative to a template follows translation but still assumes the
layout inside that region stays stable.

Template crops and value regions may need geometry during authoring. Keep it
editable alongside the reference capture and ask whether a proposed runtime
coordinate could instead come from a landmark. Treat explicit points and
regions as narrowly scoped tools with documented assumptions.

## Keep tests close to Playwright

The test should tell the reader what it does and what it expects to observe.
Put reusable matching, OCR, and input mechanics behind named targets and
composable APIs. Keep waits predictable. A chained lookup should share one
deadline and resolve its landmarks from the same frame.

Add API surface when a real workflow exposes a gap. Prove the smallest useful
slice first, then extend it when another workflow needs the additional behavior.
Measure captures, OCR, matching time, and memory when a feature adds work to
each retry.

While the library is on v0, prefer simplifying the public API when that
requires a breaking change. Update the docs, examples, tests, and installed
agent guidance together so users can see how to migrate.

## Separate finding, acting, and checking

A match tells us where something appeared. An input action asks the app to do
something. An assertion checks what actually happened. For example, a visible
menu option can help locate the click, while the selected field value verifies
the result.

Use explicit strategies for controls that behave differently across apps.
Keep app quirks in configuration or custom recipes so the core can share the
same locating and verification rules. Report ambiguous matches and unsupported
behavior clearly. Retrying a read and repeating an input are different decisions.

## Make agent work reviewable

Give agents version-matched guidance and deterministic tools that surface
evidence. A maintainer should be able to inspect the reference image, authored
targets, variants, test intent, and failure evidence, then edit the canonical
definitions and regenerate the runtime assets through Apply.

Judge agent trials on observable coverage, regeneration, independent execution,
and wrong-state checks. A green run shows that a suite ran successfully.
Reviewing what it asserts and whether it rejects incorrect behavior establishes
what that success is worth.

## Preserve intent during maintenance

Replace a target for a confirmed redesign. Add a variant when multiple
appearances are legitimately supported. If expected behavior is unclear, ask
for product context and show the evidence. Keep the original expectation for a
confirmed defect so the suite continues to catch it.

## Keep PR review notes with the review

Put the change summary, checks, and reviewer guidance in the PR body. Link
generated visual reports there when reviewers can access them. Keep benchmark
instructions, regression fixtures, and evidence needed to reproduce a result
with the code they support.
