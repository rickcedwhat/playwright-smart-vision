# Review and maintain templates in Template Manager

Use Template Manager to inspect what a Smart Vision test is trying to match,
review proposed screen changes, and tune how a field is read. The
[canvas Quick Start](canvas-quickstart.md) provides a CRM screenshot and a test
that reads the Last Name field.

[Watch a customer form review](customer-walkthrough.md) to see how to pick targets and check the Save button against a real failure.

## Try the customer form in a new folder

From a repository checkout with Node 22 and pnpm, copy the screen used in
the [recorded test](customer-walkthrough.md). Choose a folder that doesn't
exist yet. The first command after the build copies the files and exits.
The last starts Template Manager on a free local port.

```sh
pnpm install --frozen-lockfile
pnpm build
node packages/tools/cli.mjs example ./sample-screens
node packages/tools/cli.mjs --dir ./sample-screens --port 0
```

Open the printed URL. Select **customer**, then **Elements** and **save**.
Compare the lock, the blue button and the green confirmation. The test
expects the green image after a click. The [first set of images](customer-walkthrough.md#would-it-catch-a-failed-save)
included a white border that made even a red failure look like success.

The example refuses to overwrite an existing folder. Edits to the copy
leave the walkthrough fixtures alone. Press Ctrl+C to stop the server.
To reopen your copy, repeat just the last command.

## Open the screen library used by your tests

Use the screens directory configured in `test.use({ storageRoot: ... })`.
From a checkout with dependencies installed, build and launch the standalone
workspace against that directory:

```sh
pnpm build
node packages/tools/cli.mjs --dir /absolute/path/to/project/screens
```

If you installed the tools package in the project, run
`npm exec -- smart-vision --dir ./screens` from that project instead. Open
the URL printed in the terminal. The CLI also prints the resolved screens
path so you can check which library you are editing. Recordings live beside
the screens directory. Settings such as charset presets are shared under
`~/.smart-vision` unless you set `SMART_VISION_HOME`. The terminal shows both
locations. See [existing project setup](existing-project-quickstart.md) for
a one-off npm launch with a local tools tarball.

## From a screenshot to a template

1. Choose **Capture / import**, name the screen, and import a reference PNG.
   For a form, capture a stable state before entering test data.
2. Choose **Detect boxes** and review the proposed regions. Use **Draw** to
   add missing boxes or **Erase** to remove extras. Detecting again replaces
   the drawn boxes. In **Boxes**, use **Undo** and **Redo**, or
   Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z, to reverse saved draws and erases.
   Reload or switch screens to start a new edit history.
3. Choose **Copy agent prompt** and paste it into your coding-agent chat, or
   write the definition yourself using the [first-pass reference](../packages/core/skills/psv-authoring/references/first-pass.md).
   The installed core package also includes it at
   `skills/psv-authoring/references/first-pass.md`. Give each target the name
   your test will use, such as `lastName`.
4. Choose **Reload** after the definition is written. Review the selected
   regions and names, then choose **Apply screen changes** to regenerate
   the runtime index and templates in the standalone workspace.

Review the files together. `blank.png` is the source screenshot,
`boxes.json` describes observed regions, and `first-pass.json` assigns
those regions to named targets. `index.json` and `templates/` are what the
test uses. Keep the authoring and generated files together so the next
person can inspect or regenerate them.

## When Apply reports a layout change

Inspect any saved variants and custom value regions for the affected element.
If a refinement is obsolete, clear it explicitly in `first-pass.json`, such
as by setting its `ocrRect` or `variants` to `null`. Reload and apply again.

If the new layout and retained refinements have been reviewed together, use
the public authoring API to confirm the change. Run this from the project
whose screens you are editing and substitute your screen name:

```js
import { configure } from '@rickcedwhat/playwright-smart-vision/configure';
import { applyScreen } from '@rickcedwhat/playwright-smart-vision/author';

await configure({ storage: { root: './screens' } });
applyScreen('customer-form', undefined, { confirmLayoutChange: true });
```

Reload in Template Manager to inspect the result.

## Diagnose a failed lookup or value assertion

Select the element in the library or on the screenshot. Up and Down move
between elements while the library has focus.

- **The element could not be located.** Under **Check a capture**, choose the
  failing screenshot. Compare the saved template with the candidate before
  changing it. A label or border is usually a better anchor than a value
  that changes on every run. If both appearances are expected, review a
  variant. If a redesign retired the old appearance, review replacing it.
- **The element was found but its value is wrong.** In **Read text**, check
  which part of the field is read. Use **Current value region** for values
  already present in the reference, such as a dropdown default. This mode
  needs a value region already authored in the definition. Check its preview
  and keep the region inside the value area, clear of captions and menu options. Use a
  character set when the allowed characters are known. Choose **Save changes**
  to save the element's read settings.
- **You need to see the input for an OCR read.** Use
  [`validateRead()`](../README.md#inspect-a-saved-fields-ocr-read) on the
  failing PNG. It reports the exact crop, raw OCR, and final value. Compare
  those before changing crops, character sets, or substitutions.

Rerun the affected test after making a change. If the new UI violates the
expected behavior, keep the assertion and report the mismatch with the
screenshot and actual value.

### Review an alternate capture

Use **Add capture…** on an existing screen to save another PNG, such as an
invalid-password state. The **Reference capture** picker switches between
screenshots for that screen. Detect and Boxes work on the selected capture,
which has its own set of box IDs.

In the screen's first pass, set `capture` on any new element authored from that
screenshot, then Apply. On the default reference, the element stays in the
Elements list and is marked **Absent in this capture**. Selecting it opens the
source capture with its template and OCR settings. An existing element can
also declare `captureBoxIds` for its shifted overlay on another capture.

### Consolidate elements into another screen

Select an ungrouped element in the Library and choose **Move to screen…**,
or check several elements and choose **Move selected…**. Pick the destination
and review each element’s source screenshot, template, and read region. Elements
from the same source capture share one alternate capture in the destination.
If one element conflicts, the move leaves both screens intact.
Confirm to move the element and regenerate both screens. The destination keeps
its default screenshot and gains the source as a named alternate capture.
Apply pending edits on both screens before moving. If the destination already
uses the target name or a template filename, resolve the conflict and preview
again. Update any tests that reference the element on the original screen.

When the source becomes empty, Template Manager offers to archive it. You can
also choose **Delete screen…** on a selected screen to review the files that
will be archived. The archive lives under `<screens>/.trash/`; copy the screen
folder back to the library to recover it. If it has a first-pass definition,
Reload and Apply to regenerate its templates and catalog entry. If it has
only an `index.json`, restart Template Manager to regenerate the catalog. Move and archive are
available in the local manager over loopback.

## Review files before sharing

A rename or removal publishes the new references while both filenames
still work. If an interruption leaves an extra PNG, reopen **Manage
appearances** and check which filename is marked as new. Verify that
`templates.generated.mts` points to the image you want to keep. Move the
unreferenced copy outside `templates/` and reopen the dialog before
making another edit. If the old name is still referenced, retry the edit.

### Give your agent one note about several templates

1. Check saved elements in the sidebar, for example two boxes that should
   form one message. This includes all their saved variants, with a limit
   of 500 templates per note. For a generated
   screen, open **Manage appearances**. Select individual images or check
   **Identical group 1** to include every image with that badge. Press
   Space to toggle a checkbox. A partially checked group means some of
   its images are selected.
2. Choose **Add note**, review the crops and describe the intended change.
   For example, “Keep the classic Saving… crop and the distinct Saving now
   wording. Remove only the duplicate copy.”
3. Pause for half a second or close the dialog. **Saved locally** confirms
   that the note and its original previews are on disk. Blank drafts create
   no files. Close and Escape finish any pending save. If a write fails,
   keep the dialog open to recover the text.
4. Tell an agent with access to the same project to check your latest
   Template Manager notes. **Copy for agent** puts a ready-to-paste request
   with the local note path and a SHA-256 checksum on your clipboard.
   Copy again after changing the feedback. **Export note** downloads
   JSON without image bytes. Neither action calls an agent.

### Revisit feedback after an edit

Open **Review notes** in the sidebar to see all screens in the current
library. **Pending** means the source still matches. **Changed** means a
file or the screen version changed. It does not confirm the fix is correct.

![A changed note on Save and pending feedback on two name fields](template-review-list.png)

Reopen a note to compare the original selection with the current files,
or use **Check for changes** while the dialog stays open. The left previews
stay frozen. A replacement gets a second preview. A missing path could mean
a rename, archive or deletion. Start a new note for the new selection.
Copy and export are disabled when the selection is stale.

For a changed generated screen, **Now in** shows the readable images
currently in each reviewed element and state, including alternatives outside
the original selection. Compare them with the frozen previews above. If the
group no longer exists or the screen cannot be read, check the library
directly before approving the change.

For example, the reviewer selected two copies of *Saving…* in
`save / loading`. They asked the agent to archive only `loading.copy.png`.
The original selection still shows both copies. The current group shows
`loading.classic.png` and the distinct *Saving now* image. That last image
was never selected, but seeing it here lets the reviewer check it survived.

![Two original Saving crops above the current Saving and Saving now appearances](template-review-note.png)

### Where feedback lives

Notes live beside the resolved screens folder, outside the Hub’s served
screens and recordings. For `tests/screens`, each `tests/.screens-reviews/<id>/`
contains `note.json` and one original PNG per distinct SHA-256 hash,
named `<sha256>.png`. This local folder has its own Git ignore rule.
Keep it private. It can retain sensitive pixels even after the live crop
is removed. To retire a note, close it and remove its ID folder locally.

If you used the earlier PR preview, stop all Hubs before moving the
contents of `screens/.smart-vision/reviews/` (including `.gitignore`) to
the sibling `.screens-reviews/`. Keep existing notes and check for ID
collisions before moving. Restart Template Manager and verify the list.
An interrupted write can leave a `.<id>.lock` directory in the new store.
Only remove that empty lock after stopping all writers for the library.

The JSON records the feedback, screen, elements, variants, screen-relative
paths and PNG hashes. Indexed screens include available box IDs and capture
names. Generated screens use a local revision token. Template Manager checks
the source again before handoff. Use localhost for notes and review any
paths or feedback before sharing.

### Review repeated images

On a generated screen, open **Manage appearances**. Previews with the
same **Identical** number have the same dimensions and pixels within
one control. Check the state names before editing. Different states may
need more distinctive crops. Images shared across controls appear under
**File checks**. Expand a filename with Enter to inspect its full path,
rename it or remove it. Opening a row leaves the files unchanged.

![Two identical Saving crops and two identical Save crops are outlined in separate groups. Saving now and the shared submit image are unmarked.](appearance-review.png)

Removing an appearance from a generated screen leaves a hidden recovery
file beside the original, named `.removed-<id>-<filename>`. Consider
ignoring `**/.removed-*` and your library's `.trash/` in version control.
Check archives separately. Once you have verified the new definition and
no longer need recovery, delete the specific backup you reviewed.

Treat lookup reports like application screenshots. Their HTML can include
every alternative PNG with the original file metadata, along with the live
screen and diagnostic paths. Review those files before sharing a trace.
