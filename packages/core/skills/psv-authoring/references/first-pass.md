# Canonical first-pass details

`first-pass.json` assigns semantic names/types to actual IDs in `boxes.json`. Minimal shape (IDs shown only as an example; use IDs from your capture):

```json
{
  "ready": "formTitle",
  "elements": [
    { "name": "formTitle", "type": "label", "boxIds": [1] },
    { "name": "firstName", "type": "field", "boxIds": [2], "labelIds": [3] },
    { "name": "phone", "type": "field", "boxIds": [4, 5, 6], "parts": [
      { "name": "area", "boxId": 4 },
      { "name": "prefix", "boxId": 5 },
      { "name": "line", "boxId": 6 }
    ] }
  ]
}
```

Types: field, button, checkbox, radio, dropdown, tab, label, icon, message, other. Element names are camelCase and screen directories kebab-case. `ready` accepts a name, names, or `{ "any": ["name"] }`.

`labelIds` reference detected captions. They stabilize matching while the value changes; use the actual caption location, including above/right labels. `boxIds` join the intended controls. Buttons whose text is inside the box usually need no separate caption. An undersized fragment of an icon is not the whole target.

Same-kind cells (phone/date/name components) can be one target with named parts. A dropdown beside a different field can instead be a section: define a section with both box IDs, then member elements that share its section name. Apply absorbs them into the section parent with short named parts; use `element(parent).part(member)`, not a separate top-level element for the absorbed member.

Selected/default text uses `ocrSource: "live"` and `ocrRect` relative to the template anchor. Measure the rectangle on the capture and exclude labels, borders, arrows and menu options. A unique title/label can anchor a detached region. Legacy `changes` reads changed ink; it may read nothing when text equals the reference.

Explicit part geometry uses authoring `rect` relative to the parent crop; a part's `ocrRect` is ignored. Section members use their own `ocrRect`, which Apply translates into absorbed part geometry. Saved runtime parts have x/y/width/height rather than authoring `rect`.

`variants` maps appearance names to `{ "filename": "state.png" }` inside templates/. Capture real disabled/enabled/loading or other legitimate appearances. Keep the sources and reference images; do not add a variant to bless an unconfirmed product defect. Section-parent variants belong on the section; nested part variants are unsupported.

Omitted refinements preserve supported existing runtime edits on an unchanged layout; explicit values take precedence. In `first-pass.json`, `null` supports clearing `ready` and `variants`, or requesting generated geometry for `ocrRect` and a part's `rect`.

Do not set `read`, `charset`, `swaps`, `overflow` or `ocrSource` to `null` in `first-pass.json`; validation rejects those values. On an already applied screen, clear these options with `patchElementOptions()` or `patchPartOptions()`, passing `null` for each option to remove (for example, `{ read: null, charset: null }`). These APIs delete the properties from both the canonical first-pass and runtime definitions. Generated authoring metadata records geometry baselines; do not hand-edit it or use a sidecar to restore discarded options after Apply.

Use validateScreenAuthoring() before Apply, then Apply twice and inspect preservation. Relative layout changes with retained refinements can require explicit reviewed confirmation; translation alone is supported. A confirmation does not validate product intent or the correctness of matching state images.

## Refine fragmented prose

Use the actual screenshot to decide where the copy starts and ends. For
example, a two-line shipping instruction can be one
`deliveryInstructions` label while the address field and Continue button
remain separate. Skip unrelated footer or demo copy unless the
test needs it or it serves as a stable anchor.

Read the current `boxes.json` and pass the complete revised box list to
`writeBoxes(name, boxes)`. Keep the boxes used by other targets and remove
only the fragments covered by the new prose box. Use the IDs returned by
`writeBoxes()` in `first-pass.json` and check any existing references against
that list. Run `validateScreenAuthoring(name)` and open the annotated image
or the Template Manager draft before Apply. Check that the box covers the
whole sentence and leaves adjacent labels and controls outside.

## Alternate captures

`saveScreenCapture(name, capture, screenshotBuffer)` stores a PNG under
`<screen>/captures/<capture>/blank.png`. Capture names use lowercase letters,
numbers, hyphens or underscores. Use `detectScreen(name, { capture })` or
`writeBoxes(name, boxes, { capture })` to create that capture's own box IDs.

Append a state-specific element to the existing first pass. Here ID 7 belongs to
the rejected-login capture, and the existing `ready` declaration still points
to the original login button.

```json
{
  "name": "invalidPasswordBanner",
  "type": "message",
  "capture": "invalid-password",
  "boxIds": [7],
  "ocrSource": "live"
}
```

`capture` selects the image and the box/label IDs used for the source template
and value region. Omit it to use the default capture. To show the existing login
button's shifted bounds on the rejected-login capture, set
`captureBoxIds: { "invalid-password": [8] }` on the existing button. That
mapping affects the editor overlay. Runtime locates the button visually with
its existing template. Grouped section members use the default capture.
