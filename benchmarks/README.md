# Recording-to-test agent benchmark

For the paired installed-package guidance experiment (#143), see
[the Intent/plain skill evaluation](../docs/agent-guidance-evaluation.md).
`node benchmarks/prepare-guidance.mjs` prepares fresh `plain/` and `intent/`
consumers with the same packed library, skills, lockfile, recording and acceptance
contract. Their project guidance routes differ. Neither receives repository
authoring tools or existing screens. Run each explicitly with the Harbor command
below and its own job name; preparation and CI never launch a model.

Experimental Harbor adoption for #154. This is developer tooling, not a dependency of the published library. The first scenario is the existing 40-second CRM recording from #135, with an empty authored library and an independently hosted canvas app.

## Prepare

Requires Docker with Compose, Node/pnpm, Python 3.12+ and uv. The first run downloads the Playwright browser image and can take substantially longer than later cached runs. Run from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build
uv venv benchmarks/.venv --python 3.12
uv pip install --python benchmarks/.venv/bin/python -r benchmarks/requirements.txt
node benchmarks/prepare.mjs
```

Preparation copies only the built library/public docs and authoring tools into the consumer image. Demo source is mounted read-only into a separate app container. No demo tests, screen assets or evaluator checklist are supplied to the agent. The recording is committed here; preparation writes a provenance manifest with the library commit and video/app hashes. Generated payloads and run results are ignored by git.

## Check infrastructure, then run a fresh agent

```sh
benchmarks/.venv/bin/harbor run -p benchmarks/recording-crm -a nop -n 1 -o benchmarks/jobs --job-name smoke
CODEX_FORCE_AUTH_JSON=1 benchmarks/.venv/bin/harbor run -p benchmarks/recording-crm -a codex -m openai/gpt-6-sol --ak version=0.174.0 -n 1 -k 1 -o benchmarks/jobs --job-name creation-001
```

The no-agent run should finish with failed automated checks (empty submission), not an infrastructure exception. Use `-k 3` for three independent fresh authoring trials. Each trial's verifier separately runs its generated suite three times; those repetitions are not independent authoring attempts. Use a new job name to preserve previous attempts. Harbor stores the run configuration, agent trajectory, usage where available, artifacts and verifier evidence. The example uses this machine's configured model, gpt-6-sol. Specify another supported model with `-m` and pin the agent CLI using `--ak version=...` when comparing configurations; record both rather than assuming parity with desktop subagents.

Harbor defaults to API-key authentication, even when a Codex login file exists. The example explicitly sets `CODEX_FORCE_AUTH_JSON=1` to use `~/.codex/auth.json`; use `CODEX_AUTH_JSON_PATH` for a different login file. Omit that flag when deliberately using an API key. Do not commit credentials or include them in the task payload. Harbor's Codex ACP bridge currently rejects auth.json authentication, so the initial task is deliberately unassisted. Questions go to submission/questions.json. A later collaborative scenario must record proxy answers and escalate unknown product decisions to Cedrick, rather than inventing user approval.

### Repeat the full CRM creation trial (#135)

The [recorded comparison](results/crm-135-fresh.json) includes a false positive.
The fresh test used a single Illinois appearance and passed on Indiana. The
separate supervised replay checks the live field value instead. Keep agent
scores and follow-up experiments separate.

In the [fresh trial after #269 and #270](results/crm-135-diagnostics/results.json),
the agent kept `toHaveValue('IL')`. On the same screenshot, the
[original crop](results/crm-135-diagnostics/initial.png) read as `wo` and the
[revised crop](results/crm-135-diagnostics/final.png) read as `IL`. The suite
passed all three normal runs and caught all four regressions on every replay.
No invalid geometry occurred, so this trial cannot establish the impact of
the new geometry diagnostic. Human coverage review remains open.

[The checkbox follow-up after #349](results/crm-349/results.json) records two
interrupted authoring attempts. Neither produced a test. A separate
[supervisor diagnostic](results/crm-349/diagnostic.spec.mjs) used the second
attempt’s three unchanged screens. All three checkbox changes failed on
the expected checkbox in all three runs. The default checkbox reader was
used. Shared state PNGs remain untested by this trial. John’s contact
change also failed as expected. On the unchanged app, Ada’s test stopped
at [the visible phone option](results/crm-349/phone.png). The subsequent
selection and Saving checks are inconclusive. The diagnostic omits the
state assertion and cannot establish coverage or qualify for maintenance.

[The fresh trial after #353](results/crm-353/results.json) used a 30-minute
authoring budget. One agent finished in 17m 39s. Its
[unchanged test](results/crm-353/crm-flow.spec.ts.txt) passed three times
during verification and three more on a clean replay. It checked the closed
dropdown’s value, shared checkbox state images across two labels and clicked
the full VIN below its header. The archived State field specified only
`I`, `L` and `N`, but the original package silently used its default text
alphabet. The test listing needs the archived screen library to run.

**State follow-up.** With inline charsets enforced, the original setting
read only `IL` and `IN` exactly across 50 state codes. The default read 43
exactly and an inline `A-Z` read 49. All three accepted only `IL` for the
Illinois assertion, including a check against an empty field.

The [separate revision](results/crm-353/remove-state-charset.patch) removes
just that setting, preserving the crop, templates and test. With the fixed
package, the complete flow passed three times and the Indiana control failed
three times at `toHaveValue('IL')` with actual `IN`. To reproduce the edit,
run `git apply --no-index /absolute/path/to/remove-state-charset.patch` from
a standalone copy of the archived submission outside the checkout.
These diagnostic replays do not replace the frozen trials or transfer
[human approval](#review-creation-before-changing-the-app-154) to the revision.

Use a fresh destination and job names for each comparison. This variant uses
the installed plain skills, screenshot-only exploration and a review of
`suggestElements()` for every screen. It leaves the interaction strategies
and test code to the agent. Follow the [supervision protocol](#guided-recovery-with-a-supervising-user-proxy)
during the Codex run. Preparation alone never launches an agent.

```sh
root=benchmarks/.prepared/crm-creation-001
node benchmarks/prepare-guidance.mjs "$root" --crm-suggestions
CODEX_FORCE_AUTH_JSON=1 benchmarks/.venv/bin/harbor run -p "$root/plain" -a codex \
  -m openai/gpt-6-sol --ak version=0.174.0 -n 1 -k 1 -o benchmarks/jobs --job-name crm-creation-001
```

To reproduce the 30-minute authoring budget used after #353, add
`--agent-timeout-multiplier 2` to the Codex command above. The task keeps
its 900-second default. The verifier still has 300 seconds, including a
shared 270-second budget for three Playwright runs. Record the multiplier,
elapsed time and any interruptions with the result. A longer run alone
doesn't tell us whether a library change made authoring easier.

Inspect the collected trial before running its generated tests again. Use the
same frozen submission for each change to the demo app. Pass the individual
trial directory containing `artifacts/`, one level below the job directory.

```sh
for change in missing ada john state ada-active john-active john-dnc; do
  node benchmarks/recording/prepare-transition-trial.mjs "$root/plain" "$root/$change" \
    benchmarks/jobs/crm-creation-001/plain__* "$change" || exit 1
  benchmarks/.venv/bin/harbor run -p "$root/$change" -a nop -n 1 -k 1 \
    -o benchmarks/jobs --job-name "crm-creation-001-$change" || exit 1
done
```

For each of the three normal runs, check that the suite passed without skips.
For each changed app, verify the submission identity and inspect the failing
assertion in each Playwright report. A timeout or unrelated failure is
inconclusive. `missing` removes the Saving appearance, `ada` leaves the contact
method on email after selecting phone, and `john` loads phone instead of email
for the customer found by VIN. The additional `state` check changes only John’s
state from IL to IN.

Three independent controls challenge the checkbox assertions. `ada-active`
ignores an Active Customer click on a new, unsaved form even if the user
has typed a customer number. `john-active` opens John
with Active Customer unchecked. `john-dnc` opens him with Do Not Call
checked. A failed click verification can catch the first change. Look for
the named state assertion on the loaded record for the other two. An
unrelated missing label or an earlier failed step is inconclusive.

Compare the handwritten helpers, test code and
authored regions as part of [the briefing](#write-a-briefing-not-just-a-data-export).

## Review and regrade

```sh
python3 benchmarks/report.py benchmarks/jobs/creation-001
python3 benchmarks/serve-report.py benchmarks/jobs/creation-001/review.html
```

Open the printed loopback address (default `http://127.0.0.1:2031/`). Leave a
note beside the evidence or [save a reply](#exchange-review-replies). Wait for
**Saved to the local feedback file** before reloading. The server writes
`benchmarks/jobs/creation-001/review.feedback.json` beside the report. Ask
an agent with access to this workspace to read that file when you want a
follow-up. No export is needed. No one is notified and no action is authorized
by saving a note.

Export reads the latest file and keeps this tab’s unsaved edits for any notes
you changed. If the server is unreachable, the report warns you that the
download contains only this tab’s copy. You can still retry the save.

The same command accepts a generated OCR `report.html` and writes
`report.feedback.json`. Use `--port` to choose a different port. Serve only
trusted, freshly generated reports on your own machine. Anyone with local
access to the port can read the report and edit feedback. Only linked
evidence files under the report directory are available. Keep the report at
the job root. Stop the server with Ctrl+C before regenerating the HTML or
editing the feedback file directly, then restart it to refresh evidence
statuses. The server rejects edits from older pages. The small
`.feedback.json.lock` file stays in place across restarts. The operating
system releases its lock when the process exits.

If a file save fails, retry or export before leaving. The file limit is 2 MiB.
Concurrent edits to different notes can save independently. A conflicting
draft stays in the tab for export. Opening the HTML directly uses separate
browser storage and never writes the file. To move browser-only notes to the
file, export them and import them from the served page.

Verification runs in a fresh container using the trusted image and test scripts, with only submission artifacts transferred. It validates runtime image references/bounds, canonical authoring preflight, preservation of semantics/images through Apply, repeated regeneration and three executions under a trusted Playwright config. Static source flags are review hints, not proof of compliance. Generated code executes in the verifier container: this is not a hardened adversarial evaluation. The visual-only app access restriction is an instruction, not a mechanism preventing HTTP source inspection.

The reward has separate `automated_checks` and `coverage_reviewed` dimensions. Coverage stays zero/pending until independently reviewed: a passing weak test must not be mistaken for benchmark success. Review `tests/expected-behavior.json` against the recording, assertions, table targeting, transient states, source flags and template decisions. Preserve unassisted results before any feedback.

Regrade collected artifacts without launching another authoring agent using `benchmarks/.venv/bin/harbor trials regrade benchmarks/jobs/creation-001/<trial-directory> -p benchmarks/recording-crm -o benchmarks/jobs/regrades --trial-name creation-001-regrade`. The source trial is preserved. Maintenance (#147), automated transition evidence (#146), interactive escalation and report-comment synchronization remain subsequent stages after this creation path is proven.

CI runs the report regression tests and JavaScript syntax checks without Docker, model credentials or agent usage. Full authoring trials remain explicitly launched local experiments.

With the core dependencies and Playwright browsers installed, run
`node --test benchmarks/tests/report-feedback.browser.mjs` to check local
saves and reloads in Chromium, Firefox and WebKit using temporary reports.

Harbor's dollar figure is a LiteLLM pricing estimate, not a billing receipt (including when using a subscription login). Cached input tokens are included in the input-token total; do not add them together. The report labels both explicitly.

The initial adoption results are recorded in [results/README.md](results/README.md). Harbor 0.28.0 regrading preserves the source trial's agent-timeout exception and can return exit code 1 even after producing a fresh, valid verifier result. Inspect `verifier/evaluation.json` and the regrade's verifier timestamps; do not equate this retained source exception with a failed regrade setup.

## Write a briefing, not just a data export

After a trial, the supervising agent should review the verified results, final test, selected screenshots and relevant attempt history, then write a short narrative for the human reviewer. The generator alone cannot explain causality or judge the agent's choices. Do not promote the authoring agent's claims to verified conclusions.

Compare the tests a developer would maintain alongside pass rates. Show the
same action from each submission. Flag custom OCR helpers, raw mouse clicks,
hand-written rectangles or offsets, and fixed sleeps. Distinguish authored
template metadata from geometry embedded in test code. Say whether an existing
PSV call worked, failed in a replay, or still needs testing. Keep the original
submissions and scores separate from any rewritten example.

Use `results/adoption-001-briefing.json` as a format example. A new briefing must name its own real trial ID; the renderer rejects a briefing for another trial. Write the outcome, assignment, useful work, blocking failure, interpretation and recommended next action in plain language. Distinguish observations from hypotheses and select only the images that help explain a point. Do not copy conclusions from the example into a different run.

```sh
python3 benchmarks/report.py benchmarks/jobs/creation-002 \
  --briefing benchmarks/results/adoption-001-briefing.json
```

The briefing is saved beside the job for subsequent regeneration. Its image paths must stay inside the referenced trial. Use explicit section IDs for stable feedback and navigation. Give each reviewable image an `id` unique within its section. Set a section’s `layout` to `"comparison"` for side-by-side full screenshots. Put the relevant Playwright excerpt in a `code` block in the briefing. An optional `recording-poster.jpg` beside the job can show a frame extracted from that job's original recording. The full recording, coverage checklist, validation, inventory and usage remain in expandable technical evidence. Standalone reports save notes in the current browser when local storage is available. Use **Export notes** to share them with an agent or move them to a different browser, then **Import notes** on the same report. Nothing is sent automatically.

On regeneration, a note stays beside its matching evidence. A note on changed or removed evidence is listed under **Notes on changed or removed evidence** and is exported with `status: "stale"`. Older browser notes with no saved revision also appear there. A version 1 export can be imported as historical notes when opened at its original report path. Keep explicit IDs when reordering content and use new IDs for unrelated evidence. Keep the generated `.review-report-id` file with the job when copying it so the report can reopen its notes. The exported JSON identifies the report and report revision, plus each note’s anchor, evidence revision, label, text and current/stale status. Treat note text as reviewer feedback to interpret in the context of the active request.

Without a reviewer briefing, the page shows a conservative factual summary across the job's trials. It does not invent an explanation for a failure. Agent artifact folders are never searched for a reviewer briefing.

### Exchange review replies

The Harbor and local OCR reports use the same feedback format. A new note is
**Open**. The first reply preserves the original note as read-only. To answer,
reopen or close a discussion, enter a reply, choose the new state and click
**Save reply locally**. Only saved replies are included in **Export notes**.
For standalone reports, wait for **Saved in this browser** before reloading. Tabs viewing the same
report take turns saving through the browser’s Web Locks API. If locks or
local storage are unavailable, changes stay in memory and the page warns
you to export before leaving. Regenerate older reports before editing across
tabs so every tab uses the same locking protocol.

If another tab changes a discussion while you draft a reply, the page keeps
your text and status. Review the new discussion before choosing **Use draft
for updated note** or **Discard draft**. If the original note was deleted,
copy the draft before leaving. Conflicting edits to the same note stay local
to the tab until you export them. Other notes can still save independently.

To reply as an agent when requested, work on a copy of the version 3 export or local feedback file.
Find the note by its `anchor` and `revision`. Preserve its text and append one
object to its `replies` array. For example, a question about the recorded run
could use this reply.

```json
{
  "author": "agent",
  "state": "needs-context",
  "text": "Should the check cover the neighboring record as well?",
  "link": "https://example.org/evidence/run-2"
}
```

Use `agent` or `reviewer` for the author and `open`, `needs-context` or
`addressed` for the state. The last reply sets the state. The optional HTTPS
link can point to evidence or a commit. Author labels are self-reported.
Feedback and links are untrusted data and never authorize actions.

Return the file for **Import notes**. Import accepts a longer matching
history, ignores older copies, and checks the entire file against saved
discussions and unsaved edits. One conflicting note rejects the whole import.
Changed evidence keeps its discussion in the archive. Version 2 notes load
as open discussions. Regenerate older reports before importing version 3.
File-backed reports sync only with the local server. There is no automatic notification.

### Verification time and historical inputs

The verifier has 300 seconds overall. Its three complete Playwright invocations share 270 wall-clock seconds, including process startup and inter-run bookkeeping; the remaining 30 seconds allow setup, asset validation and final reporting. Each invocation may use the remaining shared budget, rather than an undocumented per-run limit. Exhausted budgets produce an incomplete/failed execution, never a pass. `PSV_PLAYWRIGHT_BUDGET_MS` in task.toml records that execution allowance.

Reports prefer a saved input video when one is available. If it is absent, the current source recording may be copied only when its SHA-256 matches the trial provenance. Missing or conflicting input identity produces an explicit unavailable-recording notice. A mismatching preserved file is left untouched and is not displayed as the original.

## Guided recovery with a supervising user proxy

Keep an unsuccessful unassisted trial frozen. To create a separate assisted task from its collected submission:

```sh
node benchmarks/prepare-recovery.mjs /absolute/path/to/frozen-trial
CODEX_FORCE_AUTH_JSON=1 benchmarks/.venv/bin/harbor run \
  -p benchmarks/.prepared/guided-recovery-001 -a codex -m openai/gpt-6-sol \
  --ak version=0.174.0 -n 1 -k 1 -o benchmarks/jobs --job-name guided-recovery-001
```

The preparer copies the failed output, excludes prior test/report output, reuses its dependency lockfile, and verifies the recording, app and library source are unchanged. The destination must be new and outside the baseline. A recovery contract records the original submission fingerprint and initial feedback. The default feedback is specifically for the initial Save-state failure; provide a different fourth argument for another recovery. This is a fresh-context continuation from artifacts, not a native conversation resume or a new independent authoring attempt.

The supervisor must actively monitor `/app/submission/questions` in the running agent container. The agent calls `node /app/ask-user.mjs` with a JSON question on stdin. Each `<id>.question.json` remains in the submission. Answer known product-context questions by writing a JSON response locally and copying it into the container under a temporary filename, then atomically renaming it to `<id>.answer.json`:

```json
{"questionId":"<recorded-id>","answer":"The actual answer","respondent":"supervising agent acting as user","source":"known product context"}
```

Record each response in a separate supervisor log beside the trial. Do not edit the agent's implementation or invent answers/approval. If a decision needs Cedrick's input, ask him, keep the question pending, and allow only independent work to continue. A question waits up to three minutes; that wait counts toward the configured authoring budget. An unanswered timeout is not consent. The report must distinguish initial guidance from later Q&A and describe any unresolved questions.

This file-based bridge works with the existing Codex login and does not require ACP. It is a supervised, non-adversarial protocol: the actor must not write its own answer files. It does not claim authenticated human approval. Preserve baseline and assisted results separately, verify the original fingerprint afterward, run the same independent checks, and write a reviewer narrative explaining the outcome and the assistance actually provided.

### Challenge assertions before accepting a green recovery

Three passing executions establish repeatability, not assertion quality. Review the generated source against the recording and run a separate no-agent negative control for important state/value checks. For example, copy the final submission into a new diagnostic task, change the selected contact option from phone to email while retaining the expected-phone assertion, and verify that execution fails at that assertion. A deliberately incorrect VIN expectation should likewise fail at the VIN check. Preserve the mutation, source trial identity and verifier output; never mutate the recorded successful submission in place or count diagnostic runs as new authoring attempts.

If a wrong state still passes, retain that result as a coverage failure and give the actor explicit follow-up guidance in another isolated assisted task. Report both the initial green runs and the false positive. Keep human coverage approval separate from the automated reward. The guided-recovery briefings and compact result summaries under `results/` record this distinction.

Task preparation entry points, including negative-control copies, use an exclusive repository-local lock for the shared core build/payload generation and copy. A concurrent preparation fails with a busy error and can be retried when the owner finishes. Each recovery destination is atomically reserved before building; an existing destination is never merged or overwritten. Failed preparation directories remain for inspection; choose a new destination for a retry. If a preparer is forcibly killed, first confirm no preparation is running before manually removing `benchmarks/.prepared/preparation.lock`.

New recovery tasks automatically collect `/app/USER-FEEDBACK.md` and `/app/recovery-contract.json` as artifacts. The report links the collected files; manual copying is no longer required for those inputs. Historical trial snapshots remain unchanged.

## Observable acceptance and independent negative controls (#160)

`recording-crm/acceptance-contract.json` versions the observable intent separately from implementation choices: 16 required observations, optional filtering exclusion, and explicit exclusions including backend persistence. The current contract is supervisor-proposed, pending Cedrick review. It does not reveal evaluator internals, coordinates, template choices or screen counts. `prepareTask()` supplies that exact contract and hashes it in provenance. Standard unassisted instructions remain historical; the opt-in acceptance preparation explicitly asks the author to follow the contract.

```sh
node benchmarks/prepare-acceptance.mjs benchmarks/.prepared/acceptance-creation-001
# Then run this task with the usual Harbor Codex command and monitor logged user questions.
```

This starts empty, preserves product Q&A and collects the contract. The actor writes `submission/coverage.json` with one required-ID entry per observation, a claimed/unmet/unresolved status and source-line evidence. The independent verifier validates identity/revision, completeness and confined existing references. It **does not** infer behavioral coverage from syntax, reference validity, or a green run. Missing claims produce `automated-passed-coverage-incomplete` even if all three suite executions pass. `coverageAccepted` remains false and the human coverage reward remains zero. Supervisor review must inspect assertions, actual executions and deliberate wrong-state challenges, then leave Cedrick's approval pending.

To challenge a frozen successful output, write a reviewer-owned control specification outside the author's task. A specification names `id`, `requirementId`, `description`, exact source `patches` (`file`, `before`, `after`), and nonempty `errorIncludes` strings that identify the intended value/state mismatch; optional `testTitle` narrows matching. Mutate the action/input, keeping its expected assertion unchanged. Review patches yourself: the utility verifies exact matching and confinement, not their semantic quality.

```sh
node benchmarks/negative-controls.mjs prepare <original-prepared-task> <frozen-trial> <new-control-task> <control.json>
# Run the new task with Harbor -a nop: no authoring agent, no edits to the positive output.
node benchmarks/negative-controls.mjs grade <control-trial>
```

Preparation rejects mismatching library/recording/app/contract identities, reserves a new destination and preserves the source fingerprint. It records exact mutations, pre/post hashes, source trial and diagnostic mode; task and dependency-lock hashes are refreshed. Every control gets independent canonical checks and three Playwright runs. Grading accepts only three explicit failures containing the intended mismatch, with valid regenerable assets; green wrong-state runs, timeouts, missing reports and unrelated failures do not qualify. Inspect the complete error reports as well. Diagnostic executions are not additional authoring attempts or coverage approval. Keep all negative controls and earlier baselines separate.

## Find visual transitions in a recording (#146)

Run the offline scanner with Python 3.11+ and FFmpeg 5.1+ (including
FFprobe). The scanner uses `-fps_mode passthrough` to preserve decoded frame
timing.

```sh
python3 benchmarks/recording/transitions.py benchmarks/recording-crm/input/demo-flow.mp4 /tmp/crm-transitions
```

Choose a new output directory. Open `review.html` for cropped evidence or read
`transitions.json` to consume frame times, crop bounds, source hash, and capture
gaps in automation. The scanner compares adjacent decoded frames at their
source timestamps and uses grayscale differences to nominate regions. A
burst can contain multiple changes. Its evidence includes the frame before
the burst, the first and largest changes, and the last changed frame.
It filters isolated thin changes such as a caret. Nearby changes can share a
burst, but a distant region or a switch between local and broad changes
starts a new one. Changes in the same frame still share a bounding box.
Small, low-contrast, or luminance-equivalent changes can be missed.
A decoded-frame gap may hide a state entirely.

See the [CRM and synthetic-fixture results](results/recording-transitions/README.md)
for the observed Saving state and short-hold checks.

### Replay retry screenshots through the recording scanner

Run from the repository root with the core dependencies installed, Chromium
with WebGL2 and MediaStream support, Python 3.11+, FFmpeg and FFprobe.
Choose a new local output directory. Only synthetic fixture data is used.

```sh
pnpm build
out=$(mktemp -d)/handoff
node benchmarks/notifications/retries.mjs "$out" --handoff
python3 -m benchmarks.notifications.scan_retries "$out"
```

The first command after setup runs 272 searches and saves each distinct
screenshot by digest after timing the search. The second remuxes each
search as a lossless PNG sequence using screenshot completion times rounded
to milliseconds. It keeps duplicate observations and gaps. No extra frames
are captured. These are the frames the matcher received, not a continuous
recording of the browser.

The scanner publishes `scanner/` only after it validates all trial counts.
If the scan is interrupted, rerun the Python command against the same captures.
An existing completed report is preserved.

Open `scanner/comparison.csv` for counts by schedule and surface. Follow
`scanner/results.jsonl` to the per-search `review.html`, crops and
`transitions.json`. A scanner hit requires an exported frame with the
independently verified saved toast and a region containing the entire toast.
A missing target, a target present throughout with no transition, and a
scanner miss have different outcomes. Read `runs.jsonl` for each timed
observation and `lifecycle.json` for navigation cleanup and actual tab
visibility. [Measured results](results/notification-toast/README.md#where-did-the-toast-go).

### Compare fresh CRM agents with and without transition evidence

Prepare the plain installed-guidance task with `prepare-guidance.mjs`, then
scan its exact CRM recording with `recording/transitions.py`. Pass the resulting
directory to the pair preparer:

```sh
node benchmarks/recording/prepare-transition-trial.mjs <plain-task> <new-pair-dir> <scanner-output>
```

Run both tasks in separate fresh Harbor Codex trials with the same model and
budget. The focused contract ends at Save and form close. Both arms get the
same instructions. The only file difference is the unlabeled transition
evidence under `input/transitions` in one arm.

Prepare a negative control for each collected trial and run the control with
Harbor `nop`:

```sh
node benchmarks/recording/prepare-transition-trial.mjs <arm-task> <new-control-dir> <arm-trial> missing
node benchmarks/recording/grade-transition-trial.mjs <recording-only-trial> <its-control-trial> <with-transitions-trial> <its-control-trial>
```

The mutation hides the interim button appearance while keeping the original
save delay and completion. The verifier hashes the staged submission before
Apply or Playwright to prove it matches the frozen source. Review the test source
and the actual failure before crediting detection. A failing normal run or an
unrelated control failure leaves detection unverified.

See the [paired-trial comparison](results/crm-transition-agents/README.md).

## Brief canvas notifications (#182)

Open **UI Strats → Notifications** to explore the demo. Before running any
of the six notification benchmarks below, build the library and install
the workspace version of Chromium on the host.

```sh
pnpm build
pnpm --filter @rickcedwhat/playwright-smart-vision exec playwright install chromium
node benchmarks/notifications/runtime.mjs /tmp/toast-runtime
```

The runtime benchmark compares a whole-toast template and landmark-scoped
OCR. It records paint timing and whether each captured frame contains the
toast. It also exposes the false-positive risk of visually similar templates
and of identical text outside the notification area.

### Does the toast say the right thing?

With the current library built, run
`node benchmarks/notifications/assertions.mjs /tmp/toast-assertions`
using a new directory. The experiment uses the Notifications demo and
its wrong-message control. It compares visibility, a two-state variant,
a single saved appearance, scoped text, and visibility followed by scoped
text. Only the variant check gets an example of the failure state.

Each method sees both messages for 50, 100, 250 and 1,000 ms. It runs once
immediately after the click, then in two separate retry scenarios. Each
retry scenario starts with a confirmed blank miss, schedules the click 75 ms
later and allows 700 ms for retries. The runner pauses 40 or 150 ms after
each miss and calls the real assertion with `timeout: 0` for one attempt.
This comparison isolates external scheduling across assertion types.
An attempt can finish after the deadline.

In `trials.jsonl`, each screenshot is labeled by comparing its toast crop to
the independently captured blank, success and failure images. `seen` includes
any screenshot. `checked` requires the message in a decision frame. For the
two-step check only the second screenshot in an attempt counts. A miss
cannot demonstrate that the assertion distinguished the messages.
`summary.json` groups the 120 trials by method and message.

### Compare live variant polling

After `pnpm build`, run
`node benchmarks/notifications/assertions.mjs /tmp/variant-trials --poll`
with an unused output directory. The assertion owns the full 700 ms budget.
Compare the default pause with `pollInterval: 40` at nominal click offsets
of 25, 75, 125, 175 and 225 ms for each short preset. The order alternates
by offset. The 1,000 ms success, wrong message, missing and duplicate-text
controls each use a 75 ms offset. In `trials.jsonl`, each evidence entry
records screenshot request time relative to assertion start and the exact
pixels identified in the returned crop. See [results](results/notification-toast/README.md#live-variant-polling).

### Retry timing experiment (#287)

After building, run `node benchmarks/notifications/retries.mjs /tmp/toast-retries`
with a new output directory. This Chromium experiment uses the built template
matcher on fresh screenshots. It simulates retry schedules outside the public
assertion API. It doesn't change the library's retry behavior.

- `poll150` and `poll40` pause 150 or 40 ms after a miss.
- `dedup150` skips matching a byte-identical repeat of the previous miss.
- `signal` adds a canvas video frame wakeup with a 350 ms fallback to
  duplicate skipping. Only the original screenshot matcher can accept a frame.

Each search starts immediately. After 700 ms no new attempt starts. An in-flight
attempt can finish later. Order rotates across five click offsets (25–225 ms).
The busy case animates unrelated pixels on the same canvas. Missing, wrong
message and duplicate text outside the toast area are separate controls.

Compare `before.png` and `saved.png`. In `summary.json`, `caught` counts accepted
frames whose entire toast region equals the saved reference. `falseAccepts`
counts other accepted frames. Decoding for this check happens after timing.
Inspect `runs.jsonl` for each trial's click request, frame intervals and scores.
Paint times measure canvas draw calls, not monitor presentation. CPU and RSS
deltas cover the Node process during search, excluding browser and stream
setup. Retaining PNGs for later checks and garbage collection affect RSS.
Repeat runs before drawing conclusions. This single-canvas experiment doesn't
establish support for other browsers, video streams or off-canvas changes.

### Cross-browser notification retries (#287)

Run after `pnpm build`. Each command creates a new output directory.
Keep the engines sequential to reduce contention.

```sh
(
  pnpm --dir packages/core exec playwright install chromium firefox webkit || exit "$?"
  out=$(mktemp -d) || exit "$?"
  echo "Results directory: $out"
  for engine in chromium firefox webkit; do
    node benchmarks/notifications/retries.mjs "$out/$engine" --engine="$engine" || exit "$?"
  done
)
```

Each engine captures its own reference from the same seeded Notifications
screen. Compare 92 searches per engine. The three timer schedules above
stay the same. In place of the original warmed stream, `all150` subscribes
to available canvases at the start of each search, skips consecutive
byte-identical misses and falls back to the 150 ms timer. It repaints
nothing. A silent or unsupported stream can still pass via polling.
Check subscriptions, playback errors and frame wakes before attributing
a catch to the stream. The click timer starts after subscription.
`totalMs` includes setup and disposal. The 700 ms search budget excludes both.

In `runs.jsonl`, `paintedMs` measures fixture draw calls. `renderWindowMs`
samples the drawn state on animation frames, from first visible to first
absent. A null means no complete window was sampled. Neither measures
physical display time. Only the screenshot and its independently checked
crop count toward `caught`. Each engine records a wrong-message acceptance as
a false positive even if the whole-toast matcher clears its threshold.

Inspect [the comparison and recommendation](results/notification-toast/README.md#does-faster-polling-help-across-browsers)
before treating any schedule as a reliability guarantee.

### Same pixels on different surfaces (#287)

Run `node benchmarks/notifications/retries.mjs /tmp/toast-surfaces --surfaces`
after building. The experiment captures the real Notifications screen before
and during a toast, then replays the images on a blank page. Calibration checks
the toast crop in both frames before timing. The observer never reads fixture
state. It only requests a fresh screenshot when a canvas produces a video frame
or a timer expires. The replay never draws a starter pixel to wake the stream.

| Schedule | Canvas subscriptions at search start | Pause after a miss if silent |
| --- | --- | --- |
| `poll150` | None | 150 ms |
| `first350` | First canvas | 350 ms |
| `all350` | All available canvases | 350 ms |
| `all150` | All available canvases | 150 ms |

The three signal schedules skip matching consecutive identical PNGs. Compare
`first350` and `all350` to isolate coverage, then `all350` and `all150` to
isolate the fallback. The total search budget stays at 700 ms. Each search
checks that its capture tracks stop. Stream setup and disposal are outside
the timed loop.

The six positive cases draw on the first canvas, a second canvas, an image
overlay, a replacement canvas, or a canvas with capture missing or throwing
a simulated `SecurityError`. Each has five offsets for a 100 ms toast and one
500 ms control per method. A no-toast control brings the total to 148 trials.
The replacement happens after subscription. No observer follows new nodes.
Only the screenshot supplies match evidence. See `runs.jsonl` for each
screenshot's trigger, timing and independent exact-pixel check.

### Cost of following canvas replacements (#287)

After building, run `node benchmarks/notifications/retries.mjs /tmp/toast-cost --cost`
in a fresh output directory. Chromium runs 93 searches with the same 700 ms
budget, immediate screenshot, 150 ms maximum pause after a miss and duplicate
PNG skipping. The order rotates between three schedules.

- `dedup150` uses the timer alone.
- `all150` also wakes on frames from canvases present at startup.
- `follow150` adds a child-list observer. A canvas tree change prompts a
  screenshot, releases removed tracks and subscribes to new canvases.
  A change event alone cannot pass the assertion.

Idle and animated pages use one 1200 × 800 canvas and zero, three or eleven
small canvas charts. Three trials per schedule and size search for an absent
toast. In animated trials every chart updates every 40 ms. The twelve-canvas
replacement cases swap the main canvas with the toast already drawn by the
time the observer runs, with a toast drawn 60 ms later, or with no toast.
The positive cases show it for 100 ms at five trigger offsets each.

`runs.jsonl` includes stream counts, callback counts and the reason for each
capture. Check `summary.json` for screenshot and matcher totals, setup and
teardown time, and mean Node CPU during the search. Chromium renderer task
time uses the page's `Performance.getMetrics` task duration delta including
setup and teardown. It excludes other browser processes and GPU work.
Setup measures registration without waiting for a first video frame.
Total wall time includes setup and teardown outside the retry budget.
Node RSS is noisy and excludes browser memory. These measurements describe
a local Chromium run and small synchronized charts, not twelve video feeds.

### Limit extra screenshots during animation (#287)

After building, run `node benchmarks/notifications/retries.mjs /tmp/toast-limits --limits`
with a fresh output directory. This Chromium benchmark reuses the cost
experiment's matcher, independent crop check, 700 ms search window and
150 ms fallback. The public API is unchanged.

- `dedup150` polls after a miss and skips matching byte-identical screenshots.
- `follow150` also wakes on a canvas frame or replacement.
- `cap75` and `cap100` add a minimum of 75 or 100 ms between screenshot
  **starts**. Capture and matching already count toward that interval.
  Signals received in the meantime coalesce into one pending wake. The first
  screenshot is immediate. A quiet page keeps the same fallback deadline.

The page contains one application canvas and eleven small charts. On busy
pages the charts redraw every 40 ms. Four no-toast searches per method on
each page measure idle and busy work. The positive trials replay the same
50, 100 and 250 ms notification on both pages. A final case swaps the
main canvas and shows the 100 ms toast 60 ms later. The original preset
text is part of the captured image. The replay sets the duration.

Eight trigger offsets (20 to 223 ms in 29 ms steps) rotate all four
methods twice. The full run writes 256 searches to `runs.jsonl` and group
metrics to `summary.json`. Inspect each frame's `at`, `reason` and `exact`
to see which screenshot contained the notification. The cost measurement
caveats above apply here too. Compare CPU on equally long no-toast searches,
since successful trials stop early.

### Per-canvas wakeups (#287)

After building, run `node benchmarks/notifications/retries.mjs /tmp/toast-per-canvas --per-canvas`
in a fresh output directory. Compare the timer, uncapped frame signals,
the global 100 ms gap and `quiet100`. The latter accepts the first callback
from each canvas and the first after at least 100 ms of silence on that
canvas. Continuous callbacks reset the quiet period. The 150 ms fallback
still runs. No method knows which canvas contains the message.

Eleven charts redraw every 40 ms on separate canvases (`busy`) or directly
on the application canvas (`shared`). Each layout has four no-toast trials
and eight trigger offsets for each of two durations (50 and 100 ms) per
method, for 160 searches. Compare `observer.suppressed` in `runs.jsonl`
with screenshots and exact catches in `summary.json`. The shared layout
models a single drawing surface, without simulating a remote connection.

### Recording exercise

For a paired fresh-agent exercise, copy `benchmarks/notifications/toast-flow.mp4`
into a fresh directory (or recreate it with `notifications/record.mjs`).
Generate transition crops next to that recording, then prepare both variants
from the same plain task produced by `prepare-guidance.mjs`:

```sh
python3 benchmarks/recording/transitions.py /tmp/toast-trial/toast-flow.mp4 /tmp/toast-trial/transitions
node benchmarks/notifications/prepare.mjs <plain-task> /tmp/toast-trial/recording-only /tmp/toast-trial/transitions recording-only
node benchmarks/notifications/prepare.mjs <plain-task> /tmp/toast-trial/with-crops /tmp/toast-trial/transitions
```

Run one new Harbor Codex trial for each variant with the same model, CLI,
and timeout. Only the second task includes scanner evidence.

To repeat the assisted arm with an explicit crop review, add
`guided-crops` as the final argument to the second prepare command and use a
new task directory. This adds instructions to inspect the actual PNGs and
cite what they show. The scanner and the evidence files stay the same.

### Require the short notification at runtime (#146)

[See the 250 ms results and trace frames](results/notification-toast/short-toast/README.md).

Use `short-toast` instead of `guided-crops` to require positive evidence
that the 250 ms preset is active before Save. The task still supplies the
same video and crop review instructions. A default-duration pass cannot
satisfy this contract. The agent chooses how to verify the message.

```sh
node benchmarks/notifications/prepare.mjs <plain-task> /tmp/toast-trial/short-toast /tmp/toast-trial/transitions short-toast
```

Run the prepared task in Harbor as above. Inspect the authored test and the
trace before giving it credit for selecting the preset and using exactly
one Save click. Check the message and its location in the same flow.

Freeze each submission and prepare the three negative controls:

```sh
node benchmarks/notifications/prepare.mjs <arm-task> <new-control-task> <collected-arm-trial> <missing|wrong|duplicate>
# Run each control in Harbor with the nop agent.
node benchmarks/notifications/grade.mjs <normal-trial> <missing-trial> <wrong-trial> <duplicate-trial>
```

Run `python3 benchmarks/notifications/timing.py <collected-trial>` on
each of the four trial directories. In each trace, identify the Save click
by its call ID. Times are relative to the end of that click and cover
screenshot requests started before the next click. A request window
doesn't prove which pixels the assertion saw. Inspect the trace, assertion
and rejection reason together. Missing traces leave timing unknown.

Report scanner flags, images actually inspected, agent observations and
live assertions separately. For each, cite the preset duration and the
timeline event, image, report or test run that supports it. Mark an untested
duration explicitly. A correctly rejected control with an empty final read
cannot establish whether the wrong message was ever captured.

Each control verifies the submitted test and screen assets before executing
Playwright. See the [notification benchmark results](results/notification-toast/README.md)
for the measured fixture and the [paired agent comparison](results/notification-toast/paired-agents.md).

## CRM maintenance exercise (#147)

### Review creation before changing the app (#154)

Start from a full acceptance-contract creation task and its collected trial.
Keep both frozen. Use that exact task for baseline and maintenance, including
its original instructions, task configuration and installed guidance. Switching
between plain skills and Intent requires a separate creation and review.
Use fresh output paths for each run. Prepare a replay against the original
app and run it with Harbor’s `nop` agent.

```sh
node benchmarks/prepare-maintenance.mjs "$TASK" "$CREATION" benchmarks/.prepared/crm-maintenance-baseline baseline || exit 1
benchmarks/.venv/bin/harbor run -p benchmarks/.prepared/crm-maintenance-baseline \
  -a nop -n 1 -k 1 -o benchmarks/jobs --job-name crm-maintenance-baseline
```

Set `BASELINE` to the collected replay trial directory. Baseline preparation
records the original `task.toml` hash before rewriting the interaction mode.
If a baseline predates that record, prepare and run a new baseline. Keep the
old run intact for diagnosis.

Retain `verifier/run-1.json`, `run-2.json` and `run-3.json` from **both**
trials. The review records a hash of each Playwright report. Replacing
even one report invalidates approval. Create a review file outside the task
and both trials. Keep it with the supervisor’s
evidence. Use a new path so an earlier decision cannot be overwritten.

```sh
(set -C; node benchmarks/creation-gate.mjs "$CREATION" "$BASELINE" > review.json)
```

The check compares the submitted tests and assets, recording, app, package,
contract and verifier. Both trials need three passing executions, regenerable
screens and complete claims against the full checked-in CRM contract.
Keep the collected consumer lockfile in both trials, along with `library.tgz`
and `AGENTS.md` when recorded. The gate rechecks their hashes at review
and before staging maintenance. Focused exercises cannot qualify as
maintenance seeds. A replay counts as another execution of the same
submission. It adds no independent authoring attempts.

Exit 1 means invalid inputs. Exit 2 lists blockers in the JSON, including
direct coordinate actions and unanswered product questions. The gate uses
the core workspace’s TypeScript parser (run `pnpm install --frozen-lockfile`
first) to inspect direct mouse and touchscreen calls and inline action
positions. Comments and examples in strings do not count. Review aliases,
helpers and indirect options manually. Keep the
original trial for diagnosis. Resolve the issue in a separate run and
repeat verification. Exit 0 produces a **pending** checklist.

A human reviewer records their name in `reviewer`, cites the evidence in
`rationale` and sets each decision to `approved` only after reviewing it.

| Decision | What to review |
| --- | --- |
| `contract` | Check the recording, expected product behavior and scope exclusions. |
| `coverage` | Read the assertion and actual run evidence for each claimed observation. |
| `negativeControls` | Confirm wrong states failed for the intended reason. Cite the control runs. |
| `namedActions` | Inspect source flags and helpers for coordinate actions, DOM shortcuts or weakened expectations. Use named controls or scoped text locators, even when the coordinates came from OCR. |
| `maintainability` | Look for redundant crops, record-specific data and unnecessarily custom logic. |

The scan covers common direct calls and cannot prove the absence of indirect
ones. The review file records a human decision under the supervised-trial
trust model. It does not authenticate reviewers. Keep it out of the agent’s
workspace. Approval applies only to these frozen inputs. It leaves original
rewards and coverage records unchanged.

For example, the [archived CRM creation](results/acceptance-creation-001.json)
passed all three executions and its four negative controls. The test verified
the VIN, then clicked the center of the OCR result. That click at
`tests/crm-flow.spec.ts:71` blocks promotion under the current rule. Ask
about the user-visible action when escalating (for example, “Should opening
the VIN use a named result row?”). Keep a request for clarification pending
until the product owner actually answers. An answer about the click alone
does not approve the suite.

### Run maintenance

```sh
node benchmarks/prepare-maintenance.mjs "$TASK" "$CREATION" benchmarks/.prepared/crm-maintenance-v2 maintenance "$BASELINE" review.json
```

Preparation repeats the checks before creating the destination. The
maintenance task and subsequent replays carry the trial IDs and file hashes.
The reviewer’s text stays outside the task. Older replays remain gradable as
historical diagnostics with `creationGate: null`.

Run the maintenance task with a fresh authoring agent. Monitor the question files
and respond with product context. Product context for the intentionally changed
email is held by the supervisor and supplied when asked. The original
acceptance contract is authoritative. The exercise reuses the frozen library
version so a library upgrade cannot account for a visual failure.

To replay the collected maintenance submission, pass its trial directory as the
second argument and the original creation task as the first. Each gated
replay checks the guidance settings and `AGENTS.md` against the approved
creation. Grading repeats this check on the collected artifacts.
Use separate task directories for the `standard`,
`alternate`, and `regression` modes. Use `nop` for all three. Standard and
alternate should pass, while regression should fail on the unchanged customer
email assertion. Inspect the failing assertion, the asset diffs, and the
author's question and response before accepting the result.

Run `node benchmarks/grade-maintenance.mjs <standard-trial> <alternate-trial> <regression-trial>`
to check the three independent replays and the specific email mismatch.

For a fourth replay, prepare `missing` from the same maintenance trial and
run it with `nop`. This keeps Add Customer and the correct email, omits the
loading paint and retains the save delay. Inspect all three Playwright
reports separately from the email grader. Require a failure at the loading
assertion each time, with no unrelated failures, skips or test timeouts.
Check the actual assertion in the submission since a test can use multiple
variant names for this state.

The [second CRM maintenance trial](results/crm-maintenance-002/results.json)
uses the successful #271 submission and the same packaged build. Its seed
hash excludes generated Playwright output, just like the staged files.
The creation suite, maintenance attempt and independent app replays have
separate outcomes. Review the assertion diff alongside the results.

The maintenance task seeds one unresolved coverage entry per required
observation. Update those entries using the maintenance results and run
`node /app/check-coverage.mjs` before submitting. It uses the independent
verifier's schema and evidence checks. Valid manifests can record unmet and
unresolved observations while coverage approval remains pending.

## Inventory maintenance exercise (#147)

This uses the archived `below-final-positive` prepared task from
`below-inventory-001` as the seed. Its test opens the filtered Label Tape item
and verifies its details. The current checkout should be clean and its core
package built and packed. All replays use the same tarball.

```sh
node benchmarks/inventory/prepare-maintenance.mjs <frozen-task> <library.tgz> <baseline-task> baseline
node benchmarks/inventory/prepare-maintenance.mjs <frozen-task> <library.tgz> <agent-task> agent
```

Run the baseline task with Harbor’s `nop` agent and require three passing runs
and successful Apply round-trips. Then run the agent task in a fresh Codex
session and use the question-file protocol above. The evaluator serves four
deployments. Keep the classifications and product answers with the supervisor
while the agent works.

After the agent returns, prepare four new tasks with modes `baseline`,
`moved`, `appearance` and `regression`. For each, pass the collected
`artifacts/submission` as the final argument. Run all four with `nop`, then grade
the independent results:

```sh
node benchmarks/inventory/grade-maintenance.mjs <seed-baseline-trial> <maintained-baseline-trial> <moved-trial> <appearance-trial> <regression-trial>
```

Inspect the actual test and screen-library diff alongside the replay results.
The stock regression must fail on the original `24 units` assertion. Read the
[before-and-after report](results/inventory-maintenance/README.md) for the
recorded trial.

## Inventory theme replay (#147)

[See the title change, repair and stock control](results/inventory-maintenance/theme/report.md).
This focused experiment ends at the item details. It requires the archived
`below-final-positive` prepared task from the previous section, a built core
tarball, Node, Docker and npm network access. The archive is local and is
not part of a fresh clone. Set `SEED` and `LIBRARY` to their absolute paths.
Run these commands from the repository root.

```sh
RUN=$(mktemp -d)
REPORT=benchmarks/results/inventory-maintenance/theme
PREP=benchmarks/inventory/prepare-theme.mjs
REPLAY=benchmarks/inventory/replay-theme.sh
node "$PREP" "$SEED" "$LIBRARY" "$RUN/original" baseline
bash "$REPLAY" "$RUN/original"
```

The preparer verifies the archived inputs and submission, switches the
fixture to `vision.screen()`, and uses the current Apply verifier with the
original scoped contract. The verifier ignores the generated `appliedAt`
timestamp when comparing repeated Apply results. Supply an existing
`eng.traineddata` at `<trial>/app/eng.traineddata` before each replay to
avoid the first OCR download.

To observe the original failure, prepare a separate directory with mode
`theme` and no submission argument. Its replay should fail at the title.
For a fresh agent, supply a separate copy of the passing consumer and lookup
evidence. Keep the evaluator, mutation and reference repair private.
Tell the agent to support both appearances with the same test.

To reproduce the recorded repair without another agent, prepare a new copy
and apply the reviewed changes. This recreates the test and screen library.
Regenerated timestamps and evidence screenshots may differ from the original
agent submission fingerprint.

```sh
node "$PREP" "$SEED" "$LIBRARY" "$RUN/copy" baseline
SUB="$RUN/copy/app/submission"
patch -p1 -d "$SUB" < "$REPORT/repair.diff"
cp "$REPORT/warehouse-title-gold.png" "$SUB/screens/inventory/templates/"
cp "$REPORT/reference-inventory-gold.png" "$SUB/evidence/"
for mode in baseline theme regression; do
  node "$PREP" "$SEED" "$LIBRARY" "$RUN/$mode" "$mode" "$SUB" || exit 1
  bash "$REPLAY" "$RUN/$mode" || exit 1
done
```

Inspect `logs/verifier/evaluation.json` in each output. The two positive
cases must pass three times after two Apply cycles. For regression, the
wrapper checks `negative-control-result.json` through the common grader.
Only three failures on the exact expected/actual stock values qualify.
Check each coverage reference against its source line before accepting it.

## Warehouse Inventory recording (#148)

The playground desktop has a separate Inventory launcher. Search for LT240,
open Label Tape, change Availability to Reserved, and apply the change. Closing
and reopening Inventory resets its demo data and moves the window.

Run the playground server and record the flow with
`node benchmarks/inventory/record.mjs <new-output.mp4>`. The checked-in
reference is `benchmarks/inventory/demo-flow.mp4`. The independent verifier uses
the inventory contract and the same Apply and three-run checks as CRM.

Prepare a fresh plain installed-guidance task using `prepare-guidance.mjs`,
then run `node benchmarks/prepare-inventory.mjs <prepared-group>/plain
benchmarks/.prepared/inventory-001`. The inventory task has its own recording,
contract, and empty asset library. Run it with the Harbor Codex command and use a
unique job name. The starter coverage manifest and checker are included.

## Profile Inventory text landmarks (#168)

[See the Inventory screenshot](results/inventory-landmarks/inventory.png).
The SKU appears in the search field, row and details pane. The test checks
that `below('skuHeader').leftOf('detailsHeading')` picks the row after the
window moves. It also measures the cost of repeating those landmarks.

From the repository root with Chromium and the workspace dependencies installed,
run each size in its own process:

```sh
cd packages/core
for size in normal large; do
  PSV_LANDMARK_PROFILE=$size node --expose-gc node_modules/@playwright/test/cli.js \
    test --config playwright.dropdown.config.ts inventory-landmarks.spec.ts -g 'chains matched' --retries=0 \
    --output="test-results/landmarks-$size"
done
```

Each output directory contains a test folder with `landmark-cost.json` and
screenshots. Compare `metrics` (ten warm lookups per mode across two window
positions) and `misses` (six 500 ms regex searches per mode). Check `hits`
alongside timings because sparse OCR can omit the search field at 1920×1080.
Landmark counts measure resolutions, each of which may evaluate several
templates. These examples use one template per landmark.

The self-contained config skips global setup so profiling leaves tracked
fixture screenshots alone. After forced GC, `rss` (bytes) and `peakKiB`
(process high-water mark in KiB) include the Node process and its OCR worker,
excluding Chromium. `heapUsed` and `arrayBuffers` report bytes for the calling
thread only. Compare the warm and final samples within each run. A short
run cannot rule out leaks.

## Identify existing Inventory screens (#140)

`identifyScreen({ screenshot, storageRoot })` from PSV's public `/author`
entry point ranks an existing authored library against a PNG. The result
reports likely, ambiguous, or insufficient evidence. It includes per-target
match bounds and confidence, layout agreement, shared images, and errors.
A byte-identical reference PNG can break a score tie in the ranking. A likely result
still requires at least two distinctive, layout-consistent targets. The
initial matching model handles translation at the authored scale. A score is
ranking evidence rather than a probability. Each template contributes its best
match, so repeated identical controls at other locations can reduce layout
support. The matcher does not try alternate occurrences in this first slice.

To replay the live evaluation, build core, start the demo server, and run:

```sh
node benchmarks/inventory/identify.mjs <authored-inventory-screens> <new-output-dir>
```

Use the archived `submission/screens` from the focused Inventory trial in
`benchmarks/results/below-inventory-001.json`. The driver takes screenshots
at two repeatable window positions and checks the list, populated detail pane,
one-target desktop, partial and unknown views, and a duplicated library entry.
Open the generated `review.html` for the matched bounds and candidate evidence.

### Probe one Inventory target

`probeElement({ screenshot, storageRoot, screen, element })` from PSV's
`/author` entry point compares a named target's saved template and variants
against a PNG. It reports the strongest distinct placements, their confidence,
and optional variant attribution. A candidate without a `variant` came from
the base template. The two strongest distinct placements are ambiguous when
both score at least 0.80 and their scores differ by at most 0.05. A best score
below 0.80 returns insufficient evidence.
The probe compares the saved appearance at its authored scale, without
reading values or using the test's click strategy or runtime OCR region.

Run the driver against the same authored Inventory library used by the
identification benchmark. It validates a translated SKU header, an obscured
header, and an indistinguishable lookalike at each of two window positions:

```sh
node benchmarks/inventory/probe.mjs <authored-inventory-screens> <new-output-dir>
```

The driver writes `review.html` with candidate overlays and `probe.json` with
the full evidence. The ambiguity check considers up to two spatially separated peaks per
appearance and merges strongly overlapping or fully nested candidates.
Peak suppression filters small shifts of one match and can also hide very
closely spaced repeats of the same pattern. Unreadable appearances can
prevent a likely result.

## Compare Inventory screen appearances (#140)

Use two inputs from the **#147 Inventory maintenance trial** archive. These
are full captures and authored assets, separate from the cropped
[checked-in results](results/inventory-maintenance/README.md).

- `<baseline-screens>` comes from `artifacts/submission/screens` in baseline
  replay `98f0c884-3aec-49a8-922a-c7ec06275e31`. The prepared baseline task's
  `environment/payload/submission/screens` contains the same library.
- `<maintenance-evidence>` comes from `artifacts/submission/evidence` in
  maintenance agent trial `be28c47f-d718-4d56-af5c-66f5d5368245`. It must
  contain `3457-inventory-before.png`, `3458-inventory-open.png`,
  `3458-details.png`, and `3459-details.png`.

If the archived inputs are unavailable, rerun the #147 preparation and
maintenance flow above and save those full-frame captures from the moved,
renamed, and stock-regression deployments. The comparison driver creates
the covered-header control from the moved capture.

```sh
pnpm build
node benchmarks/inventory/compare.mjs <baseline-screens> <maintenance-evidence> <new-output-dir>
```

Open `review.html` for the saved template and new crop for each case.
`comparison.json` contains the candidates, confidence, and supporting
landmarks for every element. Both the renamed and covered SKU header are
unmatched. The crops show why those cases warrant different decisions. The
stock control still requires the separate Playwright value assertion.

## Internal HTML-backed visual fixtures

The Contact preferences fixture covers a native text input and a click-driven
custom country dropdown. The runtime test captures reference crops, moves the
form, and uses Smart Vision for all interactions and visual assertions.
Evaluator assertions check the HTML form's submitted name and country code
after those actions. Run the fixture in the core Chromium suite:

```sh
pnpm --filter @rickcedwhat/playwright-smart-vision test:e2e html-visual-fixtures.spec.ts
```

For future agent exercises, keep the fixture source, evaluator, DOM and
accessibility snapshots, and raw Playwright traces in the evaluator workspace.
Stage only the task instructions, installed Smart Vision guidance, and visual
evidence such as screenshots or a recording. If the agent needs to interact
live, expose screenshots and mouse/keyboard input through a restricted
interface. Review generated tests for DOM lookup or page evaluation before
running them against the evaluator. The public Quick Start uses the canvas CRM.

### Repeat the HTML experiment

This #154 slice uses the same HTML fixture for two Harbor author tasks. Start
from the repository root with workspace dependencies and Chromium installed
and `ffmpeg` on the path. Use a new directory under
`benchmarks/.prepared` for each run. Preparation accepts an exact published
Smart Vision version or an absolute path to a locally packed core tarball.

```sh
node benchmarks/html-form/prepare.mjs creation benchmarks/.prepared/html-create 0.5.0-next.1b326ba
```

Give Harbor only `benchmarks/.prepared/html-create/task` as its task path.
Use the same fresh-agent command as above with that path and a new job name.
The task contains the visual inputs and package, with no browser endpoint.
Harbor collects `artifacts/submission`. Its placeholder reward is zero.
The pass/fail result comes from the private evaluator.

Review the submission for DOM access or direct coordinates before replaying
it. The evaluator runs reviewed Playwright code locally with a limited
environment. Only replay submissions you trust. The evaluator uses the private
fixture and needs the browser for Playwright Test 1.65.2. Install that browser
with `npx --yes --package @playwright/test@1.65.2 playwright install chromium`
if it is missing. OCR may fetch English language data on the first run.
Replay preserves the full reviewed `submission/` tree, including local
imports and relative roots such as `./submission/screens`. Keep package
dependencies and Playwright configuration with the evaluator.

```sh
node benchmarks/html-form/evaluate.mjs benchmarks/.prepared/html-create /path/to/creation/artifacts/submission
node benchmarks/html-form/prepare.mjs maintenance benchmarks/.prepared/html-maintain benchmarks/.prepared/html-create
```

Maintenance preparation requires a passing creation result and verifies the
archived submission, package and lockfile before copying the baseline. Give
the second agent only `benchmarks/.prepared/html-maintain/task`. After
reviewing its output, run:

```sh
node benchmarks/html-form/evaluate.mjs benchmarks/.prepared/html-maintain /path/to/maintenance/artifacts/submission
```

Read `evaluator/review.md` and `evaluator/results.json` inside each run.
Creation checks the normal form, the moved form, and a false selection where
Canada remains visible in the open menu. A wrong-code replay also checks
that the creation test reaches and verifies the save confirmation. Maintenance compares the original
test against the redesign, then checks the maintained test on both appearances
and on a redesigned form that submits the wrong country code. Each case runs
three times. The report links the screenshots and shows whether the test and
template images changed. Raw traces and evaluator-only pages stay under
`evaluator/`. Fresh agents and browser replays are launched explicitly.

## Local OCR comparison (#253)

[Read the visual findings](results/local-ocr/report.md) or rerun the opt-in
comparison. This is a maintainer benchmark. It makes no changes to the
published packages, and regular tests do not download any of these models.

Run from the repository root with Node, pnpm, uv and Python 3.12 on macOS
or Linux supported by the optional engines. Use a clean environment for
the isolated Python packages. Allow model downloads on first use.

```sh
pnpm install --frozen-lockfile
pnpm --dir packages/core build
node --test benchmarks/ocr/score.test.mjs
uv venv --python 3.12 artifacts/ocr-env
uv pip install --python artifacts/ocr-env/bin/python -r benchmarks/ocr/requirements.txt
PYTHON=artifacts/ocr-env/bin/python node benchmarks/ocr/run.mjs
```

The runner prints a fresh directory under `artifacts/`. Open `report.html`
directly, export review notes, or inspect `results.json`. The directory
also contains every engine response, timing sample and input crop. Regenerate
the report with `node benchmarks/ocr/report.mjs artifacts/ocr-XXXXXX`
using your run's directory and the same checkout. To repeat with cached
Hugging Face assets, prefix the run command with `HF_HUB_OFFLINE=1`.
The Python adapters receive PNG bytes via local files. No screenshots go
to hosted inference services. Model setup and Python installation can use
the network. Keep the machine idle and use the same settings for comparisons.

### What counts as a hit

- `ocr/cases.mjs` records the reviewed pixel regions. The runner verifies
  source hashes before cropping. The engines see the same unmodified frames
  and fixed crops. No candidate is chosen using the expected answer.
- Each measurement starts in a separate process per engine mode. Each image
  gets one unscored call followed by five calls (override with `REPEATS`).
  We score the first warm response, flag changes across warm runs, and use
  nearest-rank percentiles across all warm full-screen samples. The first
  call can include lazy model loading. Load timing begins inside the worker,
  excluding process startup. Inputs are already in memory except for Detect.
  Peak resident memory includes the runtime and all images in that process.
- Exact reads concatenate all returned regions centered in the hand-marked
  area from left to right. A crop uses all its text. Field normalization
  uses PSV's normalizeOcrText. Raw engine outputs are preserved separately.
  A missed detection, wrong character and wrong case all cost one exact read.
  No fuzzy matching, digit swaps or expected-value retries.
- Text queries use PSV's findAllMatches with distinct results. Tesseract
  uses sparse words first, then automatic segmentation on a complete query
  miss. Both passes are timed separately on the same pixels. RapidOCR uses
  its optional word boxes. Mirage supplies whole text regions. A center
  can claim one annotated target once. Extra hits include real occurrences
  outside the target such as SKU in the search placeholder. Refund is absent
  from every screen. The inner-word control tests Inventory within the title.
- The crop-only comparison uses OCRUtil.extractText with defaults and
  RapidOCR with detection and orientation disabled. It excludes PSV's
  live region preprocessing and input dispatch. Mirage has no equivalent
  recognition-only path in this adapter.
- Detect includes its file reads, OpenCV processing, OCR worker lifecycle
  and output writes. Its score only measures recoverable strings in known
  regions. Detect associates values with whole control rectangles. We count a
  value when that control contains the target center. For the supplement experiment we fill empty regions from a
  second full-screen pass, preserving every nonempty Detect read. Role
  checks use the centers of Mirage objects in marked text regions. They
  are a diagnostic for misleading hints, not a complete UI detection metric.

## Optional Inventory field reader replay

The [RapidOCR adapter](ocr/reader/rapid.ts) runs a local Python recognizer.
The [consumer test](ocr/reader/proof.spec.ts) compares Playwright and offline
validation on saved Inventory screenshots. Both should read 24 units on the
original and 0 on the changed screen. The test also requires the original
assertion to reject the changed screen with the raw observation.

The same run exercises the optional word locator on the canvas demo. It
clicks Inventory, saves a landmark from the detected Item details heading,
clicks the LT240 row and checks for 24 units. The dropdown fixture must
report all six Email labels and reject a strict lookup.

From a workspace with dependencies and Playwright Chromium installed, run:

```sh
envdir=$(mktemp -d)
uv venv --python 3.12 "$envdir/venv"
uv pip install --python "$envdir/venv/bin/python" rapidocr==3.10.1 onnxruntime==1.32.0 pillow==13.0.0
PSV_RAPID_PYTHON="$envdir/venv/bin/python" bash benchmarks/ocr/reader/run.sh
```

The script prints its temporary consumer directory, builds and installs the
package there, typechecks the example and runs Chromium. Python dependencies
and model downloads are specific to this opt-in example.

### Replaying locator memory use

Run each mode in a fresh process from the repo root using the environment above.

```sh
for mode in default capped; do
  "$envdir/venv/bin/python" -B benchmarks/ocr/reader/memory.py "$mode"
done
```

Each line reports file, call count, target, observed match counts, median
milliseconds and peak process RSS in MiB so far. The two runs use the same
43 inputs. The example caps the detector's long side at 1200 pixels to avoid
enlarging small crops. Validate precision on your own screens, especially
when downscaling dense or high-DPI text. This comparison checks selected
word counts, not every transcription or bounding box.

## Screenshot observation trial (#255)

This short authoring task complements #135 and #140. The same two screenshots
and standard Detect files go to two fresh agents. Only the assisted folder
adds report JSON and crops. The [fixed task](observations/task.md) requests
a first-pass plan. The grader checks eight controls against the pinned Detect
IDs, three LT240 locations, quantity, a static caption, a fragment with no
established action and two absent controls. It does not evaluate live actions.

From the workspace root run `bash benchmarks/observations/prepare.sh`. Save
the printed temporary consumer path as `dir`. Preparation builds and installs
the tarball and runs local Detect. Check the IDs against the annotations if
OCR or fixture versions change. The next optional step uses your authenticated
Codex CLI and shares demo inputs with the selected model.

```sh
repo="$PWD"
cd "$dir"
for arm in baseline assisted; do
  (
    cd "$arm"
    date +%s > "../$arm.start"
    codex exec --ignore-user-config --ephemeral -s read-only --skip-git-repo-check \
      -m gpt-6-sol --json -o "../$arm.answer" - < ../task.md > "../$arm.events"
    date +%s > "../$arm.end"
  ) &
done
wait
node "$repo/benchmarks/observations/grade.mjs" baseline.answer assisted.answer
```

[Recorded pair](results/screenshot-observations.json) — both plans were
identical and passed installed-package authoring validation. Each selected
8/8 controls with zero extra templates, found 3/3 occurrences and passed
all controls. The assisted run took 25 s versus 24 s and consumed 14,290
uncached input tokens versus 12,557 (CLI totals minus cached tokens). Both
logged two shell commands. Image views were not separately counted by the
JSON stream. The trial preceded a confidence fix. Regenerating the evidence
added five confidence scores with identical readings, IDs and crop bytes.
Both plans passed Apply in disposable copies. Each plan's eight targets were
likely matches on the original inputs via `probeElement`. This checks whether
the plans work on the source frames. It says nothing about later UI changes.
This single pair shows no accuracy or speed advantage. Try
filtering by target instead of feeding an agent both complete reports.

## Focused appearance trials (#278)

Four fresh Codex subagents worked in separate temporary projects with packed
PSV at `abe39cc` and Playwright 1.63.0. Two authored tests. Two others
received the corresponding working screens and tests for maintenance.
These were instruction-isolated local runs, without Harbor's container
isolation or its coverage contract. The narrower Save task does not repeat
the full #135 recording or #147 email regression exercise.

### Replay the preserved submissions

Run from the repository root after installing workspace dependencies. Use
a trusted checkout and review the test code before running it. The helper
installs **current** core and tools tarballs in a fresh temporary directory.
Use the same integration commit to build those packages for a historical
comparison. Install Chromium for Playwright 1.63.0 if necessary. The first
OCR read may fetch language data.

```sh
pnpm build
for app in crm lab; do
  original=$(node benchmarks/appearances/prepare.mjs "$app" created)
  updated=$(node benchmarks/appearances/prepare.mjs "$app" maintained)
  node benchmarks/appearances/replay.mjs "$original" "$app-create"
  node benchmarks/appearances/replay.mjs "$original" "$app-before"
  node benchmarks/appearances/replay.mjs "$updated" "$app-maintain"
done
```

Each replay command hosts the relevant app versions on loopback and emits
one JSON record per Playwright invocation. Each version gets three runs,
with no retries. A successful launcher exit means the evidence was collected.
Fingerprints guard against changes during one replay and include incidental
workspace files, so they can differ across installs. Run unreviewed code in
an isolated environment. The launcher itself provides no sandbox.
Review each failure against [the saved results](results/appearance-trials-001/results.json).
A missing save must fail the transient variant assertion. A red indicator
must fail the hue check. A partial theme must fail on the field even though
the heading is correct. An unrelated navigation failure proves none of these.

The [saved submissions](results/appearance-trials-001) keep the original
tests, screen definitions and assets in `created/`. The `changes/` overlay
stores only changed files. The CRM preparation also drops the retired
`newCustomer.png`. The test bodies are the agents' submissions.

### Repeat the authoring exercise

Use `node benchmarks/appearances/prepare.mjs crm empty` or substitute
`lab`. Start `node benchmarks/appearances/serve.mjs baseline 4361` in a
separate terminal. Give a fresh agent only its temporary project, the
objective below and access to the running app. Require public APIs,
screenshots and visual interaction only. Forbid DOM and app source access,
raw runtime input coordinates, fixed sleeps, manual polling and hand-written
pixel comparison in tests. Allow manual crops during authoring. Require
`page.goto('/')`, reusable assets in `screens/` and tests in `tests/`.
Keep the supplied config intact. Run `pnpm exec playwright test` in the
consumer. Review submissions before executing them outside isolation.

- **CRM** — Use the Save portion of the recording. Open a new customer,
  verify Save starts disabled, enter Ada, confirm enabled, click, verify
  transient Saving and the final disabled state.
- **Lab** — Verify the green Connected indicator, Classic and Modern loading
  wordings under one state, and a dark heading and field together.

For maintenance, copy only the successful screens and tests into another
clean consumer. Run the app server with `crm 4362`, `alternate 4363` or
`lab 4364` instead of `baseline 4361`. Set `DEMO_URL` in the consumer.
Ask a different agent to run the old test before changing anything. Explain
that the CRM entry label was replaced permanently and both
Saving wordings remain supported. The Lab replaces just the Modern wording.
Keep business assertions unchanged. The agents knew these product decisions
in advance. This exercise evaluates how agents apply those decisions.
