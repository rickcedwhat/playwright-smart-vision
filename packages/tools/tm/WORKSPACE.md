# Template Manager workspace redesign

This branch replaces the main Template Manager view with a real workspace using
the existing authoring engine. It contains no embedded LLM or proposal approval
workflow.

## Run locally

```sh
pnpm install
pnpm tm:workspace
```

The workspace is at `http://localhost:2024/template-manager`.
`pnpm tm` continues to work on the normal port. Use `SMART_VISION_SCREENS` when
launching the tools server directly to select another library.

The preview prepared during development uses an isolated sample library at
`/private/tmp/psv-tm-redesign-data/screens`. Its edits never affect the original
checkout's demo assets. The worktree's tracked demo assets remain unchanged.

## Implemented

- Up/Down keyboard switching through the filtered element list, with focused
  selection and unsaved-edit protection. Inputs, source files and recordings keep
  their normal keyboard behavior.
- Compact, filterable screens and named-elements sidebar; source files and
  recordings remain available under a disclosure.
- Visible capture/import, detection, agent prompt, revision, Reload and overlay
  view controls with their existing actions and shortcuts.
- First-run guidance explaining that the FAB lives inside the instrumented app.
- Import a non-interlaced PNG as a new screen, with no silent overwrite.
- Real element type/read/charset/swaps/overflow edits, named-part editing,
  saved-state thumbnails, and existing variant-recording tools.
- Rename ordinary elements in both first-pass and runtime definitions, preserving
  options and filenames and updating screen-ready references and the catalog.
  Grouped-element renaming stays in the existing agent revision workflow.
- Unsaved-edit guards when switching screens, elements, parts, source views,
  detection tools, imports, or Reload; clear save scope and status.
- Match the selected full template against an uploaded screenshot and show the
  best score and location. This is an image preview, not a semantic assertion or
  a substitute for runtime label-aware matching.

## Existing authoring flow

Capture → Detect / Draw / Erase → Copy agent prompt → edit files in a coding-agent
chat → Reload. To revise a target, select it and use Copy revision. Source-box
changes still use those tools and the first-pass definition; this redesign does
not introduce a second incompatible crop format or silently rewrite tests.

## Checks

```sh
pnpm test:tm
pnpm typecheck
pnpm test:unit
```

The Playwright UI suite creates an isolated temporary library and tests first
run, PNG import/detection, persisted read options, rename consistency, parts and
unsaved-edit guards, recording guidance, matching a capture, authoring control availability,
and mutation-origin/import validation, filename collisions, keyboard capture
selection, media cleanup, and delayed rename/import/probe responses. No test changes the real library.

Screen discovery, ranked identity candidates, and other deterministic agent tools
are deferred to GitHub issue #140.

## Retained controls

Project defaults and custom charsets are under **Project settings**. Detection,
drawing, erasing and reset actions remain in the toolbar or **Tools** menu.
File rename/delete and recording operations remain under **Source files &
recordings**, including its context menus. Parts, appearance states and recording
variant extraction use the existing authoring engine.


## Authoring validity and safe Apply

Both Detect and manual Draw use the canonical box-ID first-pass workflow. The manager
preflights authoring and displays errors while preserving the last applied runtime for
inspection. New imports with no first-pass are simply not authored yet.

`GET /template-manager/api/validate?name=...` returns structured validity, errors and
warnings. First-pass uploads apply only after validation; ordinary Apply failures restore
prior templates, index, source and catalog. This does not provide crash recovery or a
cross-process writer lock.

State images, readiness and deliberate read regions survive reapply. Layout changes
with retained refinements require review; agents can call the public Apply API with
`confirmLayoutChange: true` after reviewing/updating the evidence. Normal generated
geometry still follows boxes. First-pass `null` values explicitly clear inherited
variants, read-region overrides or readiness. See the root README for precedence,
legacy migration limits and the supported schema.
