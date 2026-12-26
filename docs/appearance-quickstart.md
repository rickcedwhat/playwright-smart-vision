# Which Save check catches the bug?

You click *Save*. The button stays on screen, but did it ever show progress?
In Appearance Lab, both *Saving…* and *Saving now…* count as `loading`.
Only the blue *Saving now…* is the approved `modern` design.

## Compare the same button

Each column shows a separate check against the same four cases in Chromium.
Pick the column that answers your question.

| Live button | Visible | Loading | Modern |
| --- | --- | --- | --- |
| ![Ready, blue Save](../benchmarks/results/appearance-trials-001/lab/created/screens/lab/templates/ready.png) | Pass | Fail | Fail |
| ![Classic, blue Saving…](../benchmarks/results/appearance-trials-001/lab/created/screens/lab/templates/loading.classic.png) | Pass | Pass | Fail |
| ![Modern, blue Saving now…](../benchmarks/results/appearance-trials-001/lab/created/screens/lab/templates/loading.modern.png) | Pass | Pass | Pass |
| ![Wrong color, red Saving now…](save-wrong-fill.png) | Pass | Pass | Fail |

**Is Save present?** Use `await save.toBeVisible()` to check that the form
has a recognizable button. A lookalike can pass even if the state is unclear.

**Did saving start?** Use `await save.toHaveVariant('loading')` immediately
after the click. Both progress images belong to one state. If the evidence
for *ready* and *loading* is too close to distinguish them, the check retries
and fails if the ambiguity persists.

**Did the Modern design render correctly?** Use
`await save.toHaveAppearance('modern')`. The red button scored **1.000**
against the blue Modern image in grayscale in this run. The RGB comparison
then reported **8,236 of 8,640 pixels differ**. Even one pixel more than
eight levels off in any RGB channel fails the comparison. Keep the scale
and font rendering stable for design tests. Small changes in zoom or text
smoothing can also cause a mismatch.

## When the words matter

A *Settings failed* toast looked enough like *Settings saved* to pass
visibility in 11 of 12 trials. If the text is the requirement, anchor
the search to the heading above the notification and read the message
directly.

```ts
await screen.below('notificationArea').toContainText('Settings saved')
```

In the [toast comparison](../benchmarks/results/notification-toast/README.md#which-assertion-distinguishes-saved-from-failed),
scoped OCR accepted zero failure messages, but caught only 7 of 12 successes.
A brief toast can disappear between captures. Waiting for visibility first
costs another capture.

## Try it in Appearance Lab

Run the same test against a working demo, then introduce one defect at a time.
See [the packaged guide](../packages/core/skills/psv-test-writing/references/appearances.md)
for the complete test and migration examples.

Use a checkout containing this guide, Node.js 22 and pnpm. The commands
below use a POSIX shell. They pack local core and tools into a disposable
consumer with Playwright 1.63.0. This exercise makes no assumptions about
which features are available under npm tags.

### Prepare the consumer

From the repository root, run the following in one terminal. Keep it
running to serve the demo on loopback.

```sh
pnpm install --frozen-lockfile
pnpm build:all
node benchmarks/appearances/serve.mjs baseline 4361
```

In a second terminal at the repository root, copy the saved screenshots
and extract the spec from the **installed** package. The original agent's
tests and screen definitions stay in the checkout.

```sh
consumer=$(node benchmarks/appearances/prepare.mjs lab empty)
cp -R benchmarks/results/appearance-trials-001/lab/created/screens/desktop "$consumer/screens/"
cp -R benchmarks/results/appearance-trials-001/lab/created/screens/lab "$consumer/screens/"
cd "$consumer"
guide=node_modules/@rickcedwhat/playwright-smart-vision/skills/psv-test-writing/references/appearances.md
awk '/^\/\/ appearance-lab.spec.ts$/{copy=1} copy && /^```$/{exit} copy' "$guide" > tests/appearance-lab.spec.ts
pnpm exec playwright install chromium
DEMO_URL=http://127.0.0.1:4361 pnpm exec playwright test
```

Expect one pass. Open `tests/appearance-lab.spec.ts`. The same
`toHaveVariant('loading')` accepts both labels. The two
`toHaveAppearance` checks catch a design switch that did nothing. The final
`toHaveTheme('dark')` checks the heading and field on one frame.

## See what still passes when the UI breaks

Stop the baseline server with Ctrl+C. Choose one row and restart the
server from the repository root, replacing `wrongFill` with the deployment
you want. Keep the same consumer and saved images throughout.

```sh
node benchmarks/appearances/serve.mjs wrongFill 4361
```

In the consumer terminal, rerun the unchanged test.

```sh
DEMO_URL=http://127.0.0.1:4361 pnpm exec playwright test
```

| Deployment | What changed | Still passes | First expected failure |
| --- | --- | --- | --- |
| `wrongFill` | Only the Modern button turns red | `toHaveVariant('loading')` | `toHaveAppearance('modern')` reports an RGB mismatch |
| `red` | The green connection dot turns red | Badge visibility | `toHaveColors` finds fewer than 50 green pixels |
| `noLoading` | Save never displays progress | Button visibility | `toHaveVariant('loading')` |
| `stuckClassic` | Modern keeps showing *Saving…* | `toHaveVariant('loading')` | `toHaveAppearance('modern')` |
| `partial` | The heading turns dark but the field stays light | Both loading designs | `toHaveTheme('dark')` names `projectName` |

A failure opening the Lab proves none of these things. Check the failing
line before editing any template. Stop the server when finished. Only
the temporary project contains the extracted test.
