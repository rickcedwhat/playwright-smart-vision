# Try a visual state, a specific design and a theme

In Appearance Lab, the *Save* button has two approved progress labels.
Run the same test against a working demo and a demo where one field
ignores dark mode. See [the packaged guide](../packages/core/skills/psv-test-writing/references/appearances.md)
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

## Make one field fail

Stop the first server with Ctrl+C. In that terminal, run
`node benchmarks/appearances/serve.mjs partial 4361`. Repeat the last test
command in the consumer. The heading turns dark, but `projectName` stays
light. Look for `Theme "dark" failed` and `projectName` in the error.
An earlier failure opening the Lab would not demonstrate the theme check.

Stop the server when finished. Only the temporary project contains the
extracted test. Keep these demo assets separate from your own library.
