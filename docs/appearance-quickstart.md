# Try a visual state, a specific design and a theme

In Appearance Lab, the *Save* button has two approved progress labels.
Run the same test against a working demo, then introduce one defect at a time.
See [the packaged guide](../packages/core/skills/psv-test-writing/references/appearances.md)
for the complete test and migration examples.

Use a checkout containing this guide, Node.js 22 and pnpm. The commands
below use a POSIX shell. They pack local core and tools into a disposable
consumer with Playwright 1.63.0. This exercise makes no assumptions about
which features are available under npm tags.

## Prepare the consumer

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
server from the repository root, replacing `red` with the deployment
you want. Keep the same consumer and saved images throughout.

```sh
node benchmarks/appearances/serve.mjs red 4361
```

In the consumer terminal, rerun the unchanged test.

```sh
DEMO_URL=http://127.0.0.1:4361 pnpm exec playwright test
```

| Deployment | What changed | Still passes | First expected failure |
| --- | --- | --- | --- |
| `red` | The green connection dot turns red | Badge visibility | `toHaveColors` finds fewer than 50 green pixels |
| `noLoading` | Save never displays progress | Button visibility | `toHaveVariant('loading')` |
| `stuckClassic` | Modern keeps showing *Saving…* | `toHaveVariant('loading')` | `toHaveAppearance('modern')` |
| `partial` | The heading turns dark but the field stays light | Both loading designs | `toHaveTheme('dark')` names `projectName` |

A failure opening the Lab proves none of these things. Check the failing
line before editing any template. Stop the server when finished. Only
the temporary project contains the extracted test.
