# Canvas Desktop Simulation Demo

A complete desktop environment simulation rendered entirely on HTML5 canvas for testing OCR and visual automation with playwright-smart-vision.

## Why Canvas Desktop?

Unlike DOM-based UIs, this simulates a real desktop environment where everything is rendered on canvas:
- **True desktop testing**: Mimics RDP sessions, VNC, remote desktop applications
- **True OCR testing**: All text must be read via OCR (just like real desktop apps)
- **Real-world workflow**: Icon → Application → Form (multi-step navigation)
- **Visual automation**: Tests template matching at every level (icons, windows, buttons, fields)

## Desktop Simulation Features

### Desktop Environment
- **Simulated desktop** with taskbar and wallpaper
- **Desktop icons** - Click "CRM System" icon to launch app
- **Window management** - Proper window chrome with title bars, controls
- **Multi-level navigation** - Desktop → CRM App → Customer Form

### CRM Application
- **Application window** with sidebar navigation
- **Customer list** table with sample data
- **"New Customer" button** - Click to open customer form
- **Window controls** - Minimize, maximize, close buttons

### Customer Form
- **Text fields**: Customer number, name, email, address, VIN, etc.
- **Multi-part fields**: Phone (area/prefix/line), birthdate (mm/dd/yyyy)
- **Checkboxes**: Active customer, do not call
- **Dropdown**: Contact method selection
- **Buttons**: Save (enable/disable state), Close
- **Keyboard support**: Type in focused fields, tab navigation
- **Form within window**: Form appears as a modal window within the desktop

## Usage

### Start the demo server

```bash
# From monorepo root
pnpm demo

# Or from this directory
node server.mjs
```

The app runs at `http://localhost:3456`. Authored screens and Playwright tests live in `packages/demo-tests`.

### Navigate the desktop

Click the **CRM System** icon, then **+ New Customer**, then type into the form fields. Suggested values for OCR checks:
- Customer: CUST12345
- Name: John Smith
- Email: john.smith@example.com
- Phone: (555) 123-4567
- Address: 123 Main Street, Springfield, IL 62701
- VIN: 1HGBH41JXMN109186
- Birthdate: 05/15/1980
- Active Customer: ✓
- Contact Method: email

### Use with playwright-smart-vision

Screens and tests live in [`packages/demo-tests`](../demo-tests). From the repo root:

```bash
pnpm --filter @playwright-smart-vision/demo-tests test:e2e
pnpm --filter @playwright-smart-vision/demo-tests tm
```

## Testing Scenarios

This demo supports testing:
- ✅ **Multi-level navigation**: Desktop → App → Form workflow
- ✅ **Icon recognition**: Find and click desktop icons
- ✅ **Window detection**: Identify application windows and modals
- ✅ **OCR text extraction**: Read field values, labels, button text from canvas
- ✅ **Template matching**: Find buttons, checkboxes, fields, icons
- ✅ **Multi-part fields**: Phone numbers, dates with multiple inputs
- ✅ **State changes**: Button enabled/disabled, checkbox checked/unchecked
- ✅ **Form validation**: Empty vs. filled states
- ✅ **Visual regression**: Compare screenshots at different navigation states
- ✅ **Real desktop simulation**: Mimics RDP/VNC testing scenarios

## Related

- Part of [Issue #115](https://github.com/rickcedwhat/playwright-smart-vision/issues/115)
- Used for E2E tests in `packages/demo-tests`
- Replaces dependency on external test applications

## UI Strats

Open **UI Strats → Dropdowns** from the desktop. Compare type-to-select,
arrow-key, pointer-menu, multi-input, and disabled controls on the same
screen. **Reset** restores all values to Email. **Back** returns to the component chooser.

The [compatibility report](review/ui-strats.md) shows which strategies work on each control.
Run the accompanying Playwright example with
`pnpm --filter @rickcedwhat/playwright-smart-vision test:dropdown --grep "UI Strats"`.

Open **UI Strats → Checkboxes** to compare a dark checkmark, solid blue fill
like the CRM checkbox, and a white checkmark on blue. **Reset** clears all
three. The [checkbox review](review/ui-strats-checkboxes.md) covers the
CRM reproduction and the visual assertions and actions.

Open **UI Strats → Notifications** for a canvas toast with 1,000, 250, 100,
and 50 ms duration presets. **Save settings** triggers the toast, and
**Reset** restores the default duration and clears the notification. The
[toast benchmark report](../../benchmarks/results/notification-toast/README.md)
covers timing and false-positive controls.

Open **UI Strats → Floating labels** to try an outlined canvas input.
Click *Display name* to raise the label. Tab leaves the field and Enter
validates it. Try *Al*, correct it to *Morgan*, then disable editing.
The [browser test](../core/tests/floating-labels.spec.ts) saves both label
positions for one element. It uses `Strategies.Fill.clearAndType()` because
this canvas handles key presses. Verify the displayed value after filling
since dispatching input can succeed even when the control ignores it.

## Appearance Lab

Open **Appearance Lab** from the desktop. The controls on the left change
the canvas preview on the right. Click Save to hold the loading state and
switch between Classic and Modern wording. Choose Ready to start over.
The star and checkbox toggle independently. Move shifts the window without
changing the preview. Reset restores the original position and settings.

Try these defects one at a time. Wrong color changes the connection dot
from green to red at similar grayscale intensity. Light field leaves the
project name in light mode when the rest of the preview is dark. No loading
keeps Save visible during Loading. The Atlas badge stays the same in both
themes. Use the preview alone for recognition so the selected controls
cannot give away the expected answer.

Run the recognition comparison from the repository root with
`pnpm --filter @rickcedwhat/playwright-smart-vision exec playwright test appearance-baseline --reporter=line`.
Open the printed `recognition.json` path for decisions, top-left locations,
per-template scores and cost samples. The adjacent PNGs include each query
frame. The test captures the preview without the Lab controls, then replays
it at different positions and at 125% size. It makes one immediate
`toHaveVariant` assertion per case. The project name is a visual label in
this comparison, with no OCR or value-region checks.

A green test verifies the fixture and reference controls. Check the
`decision` entries for incorrect decisions, including intentionally
ambiguous variants. The expected result describes whether the queried
variant should be accepted. It does not certify the selected location or
the competing variant. Compare scores and locations separately.

The cost sample measures offline lookup on one 840 × 640 screenshot,
including PNG reads and decoding. It reports median wall time over 11
lookups after one warmup per library size. RSS is sampled for the entire
Node worker after each call in the same process. It includes unrelated
allocations and excludes Chromium. Compare runs on the same machine.
