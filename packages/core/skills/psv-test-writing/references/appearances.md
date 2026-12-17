# When Save changes, what should the test prove?

A customer clicks *Save*. One release displays *Saving…*, another displays
*Saving now…*. Both then disable the button. A test that checks only the
final disabled state also passes if the app skips the progress indicator.
Check the transition while it happens.

| Requirement | Check | What can still go wrong? |
| --- | --- | --- |
| A recognizable Save control is present | `await save.toBeVisible()` | The button can still say *Save* when you expected *Saving…*. |
| The control can be used according to its visual state | `await save.toBeEnabled()` | The application can still ignore the click. Check its effect. |
| Progress appeared in either approved wording | `await save.toHaveVariant('loading')` | A grayscale match can miss the wrong color. |
| The Modern design rendered correctly | `await save.toHaveAppearance('modern')` | A font change or a single pixel outside RGB tolerance can fail the check. |
| The connection badge contains green | `await badge.toHaveColors(['#008b69'], { minPixels: 50 })` | Green anywhere in the matched crop counts. |
| Both the heading and field switched together | `await preview.toHaveTheme('dark')` | Only declared landmarks are checked. |
| The entered name is correct | `await firstName.toHaveValue('Ada')` | A label match alone tells you nothing about the value. |

## Pick the smallest check that would catch the bug

Suppose *Save* stays on screen after a click. Visibility passes. If progress
matters, check `toHaveVariant('loading')` immediately. Now suppose progress
appears, but switching to Modern leaves *Saving…* instead of *Saving now…*.
The variant passes because both labels are approved. Only a design test
needs to pin that spelling and rendering with `toHaveAppearance('modern')`.

A red *Connected* badge can still match the shape of the green one.
Inspect `await badge.getColors()` to see the live pixel counts. Choose a
minimum from a known-good capture and try the wrong color as a control.
The example requires 50 exact green pixels. The defaults are one pixel
and zero tolerance. `tolerance` allows a difference per RGB channel.
Use a tight template so green elsewhere cannot satisfy the assertion.

Each awaited assertion can see a different frame. The Lab holds its state
while you compare checks. For a fleeting message, go straight to the
required assertion. A message that appears and disappears between
screenshots can be missed.

## Before and after a wording change

**Before** — one approved image in a hand-written `defineScreen` element.

```ts
const variants = {
  loading: { template: 'loading.classic.png', enabled: false },
}
```

**After** — keep the state and the business assertion. Add the second
file under the screen's `templates/` directory and change just that entry.

```ts
const variants = {
  loading: { template: ['loading.classic.png', 'loading.modern.png'], enabled: false },
}
```

If the old wording was retired, replace that file instead. If *Locked*
means something different, give it a separate variant. Both states may
declare `enabled: false`. Use `toHaveVariant(['loading', 'locked'])` only
when the requirement accepts either state. The list shares one timeout.

If nobody has confirmed the change, show the old image, the live crop and
the failing assertion. Ask whether the new image replaces the old one,
coexists with it or shows a defect. Keep the baseline until that is clear.
A passing click can still hide a stale template when labels look alike.

## Try it in Appearance Lab

This Playwright spec uses the demo's prepared 1280 × 800 screenshots.
Run from the consumer root with the demo as Playwright's `baseURL`.
The Lab lets us choose a state directly. In a workflow, click the actual
Save button and assert the transient state immediately afterward.

```ts
// appearance-lab.spec.ts
import { createFixture, defineScreen, ElementType } from '@rickcedwhat/playwright-smart-vision'

const test = createFixture()
const desktop = defineScreen({
  name: 'desktop', baseDir: './screens/desktop',
  elements: [{ name: 'appearanceLab', template: 'lab.png' }],
})
const lab = defineScreen({
  name: 'lab', baseDir: './screens/lab',
  elements: [
    { name: 'chooseLoading', template: 'loading.png' },
    { name: 'chooseModern', template: 'modern.png' },
    { name: 'chooseDark', template: 'dark.png' },
    { name: 'connection', template: 'green.png' },
    {
      name: 'save', type: ElementType.BUTTON,
      variants: {
        ready: { template: 'ready.png', enabled: true },
        loading: { template: ['loading.classic.png', 'loading.modern.png'], enabled: false },
      },
    },
    { name: 'heading', template: ['heading.light.png', 'heading.dark.png'] },
    { name: 'projectName', template: ['project.light.png', 'project.dark.png'] },
  ],
  themes: { dark: { heading: 'dark', projectName: 'dark' } },
})

test('Save shows progress in both designs', async ({ page, vision }) => {
  await page.goto('/')
  await vision.screen(desktop).element('appearanceLab').dblclick()
  const preview = vision.screen(lab)
  const badge = preview.element('connection')
  await badge.toBeVisible()
  await badge.toHaveColors(['#008b69'], { minPixels: 50 })

  const save = preview.element('save')
  await save.toBeEnabled()
  await preview.element('chooseLoading').click()
  await save.toBeVisible()
  await save.toHaveVariant('loading')
  await save.toBeDisabled()
  await save.toHaveAppearance('classic')

  await preview.element('chooseModern').click()
  await save.toHaveVariant('loading')
  await save.toHaveAppearance('modern')

  await preview.element('chooseDark').click()
  await preview.toHaveTheme('dark')
})
```

The test asks two separate questions after switching designs. Did the
button stay in the loading state? Did the approved Modern image render?
Checking Classic first catches a UI stuck on Modern. Omit both specific
appearance checks in flows where either design is acceptable.

## Read a failure before changing the library

- **Wrong state.** Inspect `save.info().appearance` and
  `save.info().variantRejection` on the same element. `save.variant()`
  returns the last observation. `await save.getVariant()` takes a new one
  and may see a later state. A transient state can end between screenshots.
- **Wrong image.** `loading.modern.png` gives the case-sensitive name
  `modern`. Use the unique filename if that suffix is ambiguous. After
  grayscale location, the RGB check allows at most eight levels of
  difference per channel at every pixel. Alpha is ignored. Review the
  expected PNG and actual crop when available before sharing attachments.
- **Partial theme.** A dark heading with a light field must fail. Every
  required landmark must match on one screenshot per attempt. The test
  switches the UI itself. Reuse unchanged assets and include only the
  landmarks that matter. The demo field has fixed text. Choose a stable
  region when real data varies.

## Migrate an existing screen

1. Keep single-image strings. In code that consumes template paths, handle
   arrays too. For hand-written screens, use `template`. Apply-managed
   screens still use one `filename` per state. Keep those assets in their
   authoring workflow. Do not run template discovery over Apply output.
2. Declare `enabled` explicitly on variants where the product defines
   availability. Names like `disabled` no longer supply a flag. Omission
   means unknown. An enabled flag describes your interpretation of the
   pixels and never prevents a click.
3. Replace polling over synonyms with one variant and several templates.
   A negated variant assertion now requires a confirmed different state.
   For absence, use `toBeHidden()`. Weak or ambiguous evidence can fail
   older tests even with one image per state. Review the competing crops.
4. Rerun both approved designs and a deliberately broken example. Remove
   progress or leave one field light. Confirm the failure names the
   intended state or landmark. Preserve that check during maintenance.
