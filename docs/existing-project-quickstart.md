# Quick Start for an existing project

Use this guide to add one Smart Vision test to a project outside the Smart
Vision repository. You will give a fresh coding agent one flow, review its
visual targets in Template Manager, and inspect a passing and a failing run.

**Before you start**, use Node.js 22 and npm. The test uses the public
**@next** prerelease. Stable 0.5.0 lacks the `vision.screen()` fixture
used below. Template Manager also needs a separate Smart Vision checkout
to build the unpublished tools package. Step 3 shows how to get it.
Keep that checkout separate from the project under test.

## 1. Pick one flow

Start your app as usual and note its URL. Pick a short flow with a visible
result, such as entering a name and reading it back after saving. For a
disposable trial, make a branch or worktree of the project you want to test.
An empty npm project also works if the app is already running elsewhere.
The [canvas CRM walkthrough](canvas-quickstart.md) has a demo you can run
separately if you do not have an app to test.

## 2. Install Smart Vision in the test project

These commands use npm. If your project already uses another package
manager, use its equivalent commands and keep its existing lockfile.

```sh
npm install -D --save-exact @rickcedwhat/playwright-smart-vision@next
mkdir -p screens
```

Keep the existing Playwright Test dependency if it is already installed.
For a project without Playwright Test, install the version used for this
walkthrough and its Chromium browser:

```sh
npm install -D --save-exact @playwright/test@1.65.2
npx playwright install chromium
```

The new test should use `createFixture()` and `vision.screen(name)`. A
`.spec.mjs` file works in a default npm project. In an existing suite, put
the test inside the directory discovered by that project's Playwright config.
Set `storageRoot` to the screens directory you intend to review. The
examples below use `./screens` from the project root.

For example, once Template Manager has applied the `appointment-form`
screen and its two targets, the test could look like this:

```js
import { createFixture } from '@rickcedwhat/playwright-smart-vision';

const test = createFixture();
test.use({ storageRoot: './screens' });

test('shows the appointment form', async ({ page, vision }) => {
  await page.goto('http://localhost:3000/appointment');
  const appointment = vision.screen('appointment-form');
  await appointment.waitFor();
  await appointment.element('makeAppointmentHeading').toHaveText('Make Appointment');
  await appointment.element('bookAppointmentButton').toBeVisible();
});
```

Await Smart Vision assertions directly on the element. `toHaveText()`,
`toHaveValue()`, and `toBeVisible()` already perform the assertion, so they
do not need a Playwright `expect()` wrapper. In a hybrid test, use Playwright
`expect()` for standard Playwright locators and page checks. Use Smart Vision
assertions for the canvas or screenshot-only portion of the flow. For the
heading example, author a bounded live OCR read region covering the heading
text so it can be read when it matches the reference screenshot.

## 3. Open Template Manager on the same folder

The standalone tools package is currently unpublished. Use a matching
tarball from a Smart Vision checkout. If you need the checkout, clone it into a
separate directory:

```sh
git clone https://github.com/rickcedwhat/playwright-smart-vision.git
```

Return to your test project, set `PSV_CHECKOUT` to the checkout's absolute
path, and run:

```sh
PSV_CHECKOUT=/absolute/path/to/playwright-smart-vision
CORE_VERSION=$(node -p "require('./node_modules/@rickcedwhat/playwright-smart-vision/package.json').version")
TOOLS_OUTPUT=$(mktemp -d)
node "$PSV_CHECKOUT/scripts/prepare-tools-release.mjs" "$CORE_VERSION" "$TOOLS_OUTPUT"
SMART_VISION_HOME="$PWD/.smart-vision" npm exec --yes --package "$TOOLS_OUTPUT"/*.tgz \
  -- smart-vision --dir ./screens --port 0
```

Open the URL printed in the terminal. The startup output shows the resolved
screens directory. The one-off command keeps the local tools tarball out
of the project lockfile. Keep Template Manager running while you review.

With the command above, project-wide read, charset, and overflow defaults
are saved in `.smart-vision/defaults.json`. Named charsets and their OCR
character swaps live in `.smart-vision/charsets.json`. Per-element options
are stored in the screen's `first-pass.json` and applied `index.json` under
`./screens`. Standalone Template Manager selects its screen directory
with `--dir` and no longer creates or uses `.smart-vision/tm.json`.

## 4. Start a fresh chat in the test project

Replace the URL and flow in this prompt. The agent needs access to the
running app and should find the installed guidance under
`node_modules/@rickcedwhat/playwright-smart-vision/skills`.

> Add one Playwright Smart Vision test for this flow on `http://localhost:3000`:
> enter a name and verify the name is visible after saving. Read the installed
> `psv-authoring` and `psv-test-writing` skills. Use screenshots, Smart Vision
> templates and OCR for the test. Save the screen library to `./screens`.
> Capture the initial state and explain the visual targets and assertion you
> plan to use before writing the test. Pause after preparing the screen
> definition so I can review it in Template Manager. Leave Apply to me.

Choose **Reload** after the agent writes the definition. It refreshes the
Library and reloads any selected screen. Select the new screen in the Library
to review it. Compare the target names and box IDs
in `first-pass.json` with the screenshot in **Boxes**. Ask for changes in the
chat if a target does not represent what you meant. Choose **Apply screen changes**, then select the generated
element to inspect its template and read region. Ask the agent to finish
the test once you are happy with those assets. The
[Template Manager guide](template-manager.md) covers review and troubleshooting.

## 5. Review the evidence

For this review, ask the agent to temporarily set `preserveOutput: 'always'`
in your Playwright config and set `use.trace` to
`{ mode: 'on', screenshots: true, snapshots: true }`. Keep the other config
options in place. These settings retain the passing trace and give both traces
a screenshot filmstrip even if the project's defaults omit them.

Have the agent run the new test with `--trace on --output test-results/psv-pass`.
Confirm it reached the intended visible result. Then ask it to change only
the expected value and run again with `--trace on --output test-results/psv-fail`.
Use separate output directories to preserve both traces. Open the failing
trace at the path the agent gives you:

```sh
npx playwright show-trace /path/to/trace.zip
```

Check the failed assertion, its expected and actual values, and the filmstrip
frame showing the app at the time. To inspect the exact OCR crop, use
[`validateRead()`](../README.md#inspect-a-saved-fields-ocr-read) with a
screenshot of the failing state. Have the agent restore the passing assertion
and the original trace settings. Note any step where you had to ask
what the agent was matching, what the test asserted, or how to edit the
result. Those are the places where the workflow can be made clearer.

## Verify both guides from a checkout

Maintainers can run `node scripts/test-registry-quickstarts.mjs` from the
Smart Vision checkout on macOS or Linux, or run **Verify published Quick
Starts** on main in GitHub Actions. This requires internet access for npm,
Chromium and OCR data. It runs separately from PR checks and never publishes.

The command reports the resolved core and Playwright versions in two
temporary projects, type-checks the guide examples, collects their tests,
and runs Chromium. It checks the canvas form readback, a sample appointment
page with a prepared screen, and the manager's resolved screens directory.
The wrong-version control should reject 0.5.0 with an installation hint.
A nonzero exit means a check failed. The temporary projects are removed
after the run.

## Next exercise

[Try Appearance Lab](appearance-quickstart.md) in a separate project
built from a checkout containing that guide. See a passing state check
and a failing theme check without changing this walkthrough's dependencies.
