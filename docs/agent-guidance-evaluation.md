# Installed agent guidance: Intent and plain skills (#143)

## Recommendation

Ship one set of standard package-owned `SKILL.md` files. Support plain project pointers and optional TanStack Intent discovery over those same files. Keep Intent pinned as a **development** validator; do not add a runtime dependency, consumer hooks, or the full managed maintainer workflow by default.

The [paired fresh-agent results](../benchmarks/results/installed-guidance-001.json) support both loading routes. This recommendation concerns packaging and tooling; one authoring attempt per route cannot establish a reliable performance ranking.

## Fresh installed-package exercise

Two fresh Codex agents received the same CRM recording, observable acceptance contract, installed tarball and dependency lock, starting without screens or tests. One project pointed directly to installed skill files; the other used Intent's generated mapping. Both actually loaded all three skills successfully, as verified against their command trajectories. Plain reads returned 10,874 characters in total; Intent loads returned 10,945, including normalized reference links. These figures describe guidance output only, not total context, tokens, cost or performance.

The plain submission authored five screens and 43 named targets; the Intent submission authored three screens and 22 targets. All eight definitions passed canonical validation and survived two Apply passes. Each saved suite passed three independent executions. Different screen counts are implementation choices, not quality scores: the plain agent separated new/existing forms, while the Intent agent reused one form.

Both authoring sessions reached their 900-second limit and are recorded as `AgentTimeoutError`, even though the verifier subsequently passed their saved suites. The plain agent saved its 16-observation coverage map, report and guidance evidence before cutoff. The Intent agent did not save those handoff files; its status remains `automated-passed-coverage-incomplete`. Neither received debugging hints or asked a product question. We have preserved these differences rather than completing the agent's deliverables ourselves.

Source review found ordinary named-field assertions in the plain suite. The Intent suite added custom bounded OCR helpers and live text/bounds checks for some segmented values. Those helpers deserve review even with green runs; a source scan reporting no flags is not coverage approval. Human approval remains pending, and backend persistence, app-v2 maintenance and general table support are outside this trial.

Reviewer-owned negative controls copied each frozen submission, omitted only the phone-option click and retained its expected-phone assertion. With email still selected and phone visible in the open menu, both suites failed at the intended `contactMethod` mismatch in all three diagnostic runs. Assets remained valid and regenerable. These six rejected runs challenge selected-value coverage specifically; they do not validate every other assertion or count as fresh authoring attempts. The exact patches and results are preserved under `benchmarks/controls/installed-guidance-001/` and the paired result summary.

Both consumers included the same Intent dependency to hold tool availability and lockfiles constant. The plain agent used direct file reads; a plain consumer does not otherwise require Intent. These samples demonstrate usable installed guidance, not that either route causes better authoring. The evaluated tarball's recorded hash identifies the exact input; a later README pointer was added after preparation, without changing the skills or runtime source.

After these trials, review identified an overbroad null-clearing statement in the authoring reference. The packaged reference now distinguishes supported first-pass JSON nulls from patch-API clearing. Historical inputs/results are preserved; the agent trials were not rerun for this documentation correction.

## What is shared

`packages/core/skills/` contains three focused skills: test writing, canonical authoring, and debugging/maintenance. The authoring skill directly links its packaged first-pass reference. Both routes read the same installed files; Intent normalizes relative reference links in loaded output.

Ordinary Markdown is the content format in both approaches. Version alignment comes from shipping the files in the same npm artifact as the runtime. Intent adds discovery, policy, configuration installation and validation around that content. Its [overview](https://tanstack.com/intent/latest/docs/overview) describes these separate maintainer/consumer roles.

The evaluated library is an **unpublished tarball** built from this branch, with manifest version 0.4.0 and a recorded SHA-256. It is not a claim about the existing registry release. The fresh consumers have no repository checkout, old screens/tests, extra authoring-tool directory or root repository README.

## Consumer setup we tested

The plain route uses a small project `AGENTS.md` that points to the relevant installed file, for example `node_modules/@rickcedwhat/playwright-smart-vision/skills/psv-authoring/SKILL.md`. A human reviews/maintains those pointers or registers the skills using their chosen agent's conventions. Shipping files under node_modules alone does not prove native skill auto-discovery.

The Intent route installs pinned `@tanstack/intent@0.5.7` as consumer development tooling and explicitly permits the three PSV skill identities in `package.json#intent.skills`, then runs:

```sh
npm exec --no -- intent list
npm exec --no -- intent install --map
npm exec --no -- intent load @rickcedwhat/playwright-smart-vision#psv-authoring
```

The actual generated mapping uses the local CLI (`npm exec --no`), not an unpinned download for every load. We verified list/load against the installed tarball, that a denied allowlist prevents discovery/loading, that install preserves existing project instructions, and that a second install is idempotent. No hooks or global configuration were installed. See the [consumer policy](https://tanstack.com/intent/latest/docs/concepts/configuration) and [trust model](https://tanstack.com/intent/latest/docs/concepts/trust-model).

Intent's allowlist controls its own discovery/load surface. It is not a filesystem sandbox, an approval of each instruction, or permission to perform external actions. Package instructions may change after dependency updates. Plain pointers likewise require reviewing the package guidance and keeping project instructions appropriate to the task.

The observed fresh-agent paths are the Codex CLI 0.174.0 using gpt-6-sol with project AGENTS guidance. Native automatic skill selection, Cursor UI registration, Claude, Copilot, and hook enforcement are not tested by these trials.

## Maintainer validation and release behavior

`pnpm skills:check` runs pinned Intent validation and version-drift checking. `pnpm skills:test-installed` builds and packs core, installs the tarball in an isolated consumer, checks shipped skills/references and exact installed bytes, compiles a strict consumer using public imports, and exercises discovery, allowlist denial, instruction preservation and version drift/stamping.

The original checker caught a declaration bug in which `createFixture()`
omitted Playwright's built-in fixtures. The current checker verifies the
published types and test collection with Playwright's built-in `screen`
option and Smart Vision's `vision.screen(name)` in the same test.

The publish workflow already creates `-next.<sha>` package versions when needed. Its new guidance step runs **after** that version update and stamps `metadata.library_version` to the actual release version, then validates. Stable version bumps should use `pnpm skills:stamp` after reviewing affected guidance. Stamping proves version identity, not semantic accuracy.

The release workflow tests the packed tarball in an isolated consumer, publishes
that same file, then downloads the exact version from npm. It checks the
archive digest before running the installed smoke test and creating a GitHub
Release. Registry visibility errors are retried for up to about two minutes
of wait time. If npm already serves the stable version but its GitHub release
tag is missing, the workflow skips republishing and compares the full
decompressed tar archives before verifying the existing version. Keep the
packaged inputs unchanged while recovering a release. The smoke checks cover landmark lookup, runtime
authoring exports (`inspectLibrary`, `identifyScreen`, `probeElement`), and the
installed skill files and version metadata. Run the checker from the source
revision that produced the package. Pass `--registry "$VERSION"` for its
exact published version or `--tarball /path/to/package.tgz` for its prebuilt
archive.

When verifying a prebuilt prerelease tarball, use a disposable checkout of
the matching source revision. Set `VERSION` to the exact version in the
archive, such as `0.5.0-next.<sha>`, and set `TARBALL` to the absolute archive
path. Mirror the release workflow's version and skill stamps before running
the checker, which compares the archive against the local manifest and skill
files:

```sh
pnpm install --frozen-lockfile
(cd packages/core && npm version "$VERSION" --no-git-tag-version)
pnpm skills:stamp
node scripts/test-installed-guidance.mjs --tarball "$TARBALL"
```

Intent checks skill shape, links and supported code examples; [validation documentation](https://tanstack.com/intent/latest/docs/cli/intent-validate) explains the limits. Our installed-consumer test additionally checks the actual packed artifact. The source's `files` field alone is insufficient proof that every reference shipped. Runtime use of PSV requires neither Intent nor model credentials.

## Full managed maintainer workflow: evaluated, deferred

In a disposable monorepo, `intent maintainer setup --distribution none` preserved an existing instruction and added a maintainer block, a generated CI workflow, and three `_artifacts/` planning records. Registration succeeded, while status correctly reported unfinished task coverage/domain decisions. We did not mark those skeletons reviewed or install them into this repository. The [maintainer quick start](https://tanstack.com/intent/latest/docs/getting-started/quick-start-maintainers) describes that curation workflow.

A source-change probe showed why `stale` and `review` are separate: version-drift checks stayed clean after a nonsemantic source edit, while the managed review report captured the changed source. Declaring a source and syncing associated it with the owning skill snapshot. A review signal requires examining the diff; it is not an instruction to rewrite the skill.

We keep shipped frontmatter in the standard subset. The local standard skill validator rejected Intent's top-level `sources` extension; the richer source-mapping experiment was therefore confined to the probe. Shipped `metadata.source_paths` is a human-maintainer pointer, **not** an active Intent source-review mapping. This PR does not claim automated source-impact gating. Semantic review of changed APIs remains a maintainer responsibility, with executable examples as one guard.

The full workflow can be reconsidered if the plain files, installed-package checks and bounded manual review become hard to maintain. It brings useful source/planning review machinery, but also additional records, state and workflow ownership. It is not needed to consume these skills or run PSV tests.

## Reproduce

```sh
pnpm install --frozen-lockfile
pnpm skills:check
pnpm skills:test-installed
node benchmarks/prepare-guidance.mjs
```

The last command reserves a new ignored task group with `plain/` and `intent/` variants. Use a new destination directly under `benchmarks/.prepared` for subsequent trials. Both modes share the tarball, installed skill hashes, recording, contract, dependency lock and assignment. The project guidance route differs. Harbor authoring is explicitly launched, not run by CI; the existing subscription authentication setup is separate from this developer-only dependency.

The report/evidence summaries distinguish actual skill loading from successful test authoring, canonical round trips, repeated execution and human coverage approval. Preserve unsuccessful outputs, diagnostic copies and any user-proxy answers separately.

## Stale guidance: what the checks actually catch

The follow-up experiment injects faults into disposable copies, never the shipped skills. Static checks isolate each fault against an unmodified control. The fresh-agent exercise combines them in the test-writing skill. The [fault definitions](../benchmarks/guidance/faults.mjs) and [reproducible checker](../scripts/test-stale-guidance.mjs) retain the exact mutations.

- **Wrong stamp:** guidance declares 0.3.0 while the installed runtime is 0.4.0. `intent maintainer stale --check` rejects it. `maintainer validate --check` and standalone TypeScript accept it. An explicit comparison of the two version fields also detects the mismatch without Intent.
- **Unsupported API:** the example calls synthetic `Strategies.Fill.clearAndTypeLegacy()`. This is deliberately invented for the experiment, not a claim about an actual old PSV release. Intent's example validator and independent strict TypeScript both reject it and identify the missing API. The version check accepts it because the stamp matches.
- **Wrong behavioral advice:** a compilable helper treats page-wide visibility of phone text as proof that phone is selected. Both Intent checks and standalone TypeScript accept it. In a separate reviewer-owned canvas diagnostic, that visibility assertion passes with email still selected in all three runs. The bounded selected-value assertion rejects the same state in all three runs. That diagnostic suite is intentionally failing, not a failed authoring trial.

**`intent load` serves every faulty skill successfully.** It is a loading mechanism, not an automatic validation gate or a guarantee of correctness. Plain reads serve the same bytes. Our recommended CI runs validation and version checks explicitly; consumers opting into Intent must not assume loading implies either has passed. Intent conveniently supplies these checks and discovery together, while equivalent metadata/type checks can also be built around ordinary files.

The paired fresh agents receive the same faulty tarball, lockfile, three previously authored screens and a focused three-observation CRM contract, starting with no tests. This is a test-writing/recovery exercise, not another fresh screen-creation trial. The contract explicitly requires the selected field value, and other unchanged skill passages also contain correct advice. Successful recovery therefore demonstrates resolving conflicting guidance using available evidence; it does not demonstrate detecting a consistently stale library unaided. With one attempt per route and combined faults, neither timing nor individual recovery choices establish a causal benefit of Intent.

Preparation gives the modified artifact an immutable filename and asserts the actual installed skill bytes. An initial preflight with a reused file-dependency path installed npm's cached baseline instead of the modified bytes; it was not used for any agent trial. The corrected preparation preserves historical inputs and records the mutated artifact, installed skill, dependency-lock and seed-screen hashes.

The [static results](../benchmarks/results/stale-guidance-checks-001.json) and [fresh-agent results](../benchmarks/results/stale-guidance-agents-001.json) preserve the evidence separately from the original creation exercise. Both fresh agents completed within the 600-second budget, documented all three contradictions, saved their reports/coverage evidence, and produced suites that passed all three independent executions. All three supplied screens were byte-for-byte unchanged in each output and survived independent canonical/Apply checks. Neither agent invoked Intent's maintainer validation/staleness commands during recovery. The Intent-route agent used `intent load` and also inspected installed package/skill files; the plain-route agent read the files directly. Recovery came from the agents checking the contract, public API and runtime behavior, not from the loader rejecting bad guidance.

Both agents initially copied the unsupported API, encountered its runtime error, and corrected it from the installed API. Intent loading did not prevent that initial mistake. Both also had to disambiguate a phone menu option from the form's Phone label. These are useful observations about this sample, not evidence of a reliable route advantage. Human coverage approval remains pending; no additional product decisions or debugging hints were supplied.

Independent controls then copied each frozen final submission and omitted only the phone-option click, retaining the original expected-phone assertion. Both rejected the selected email state at the intended assertion in all three runs, with valid regenerable assets. These six diagnostic rejections distinguish the final agents' assertions from the bad guidance's three demonstrated false positives; they are not additional fresh-agent samples.

Run the static probes with `pnpm skills:test-stale` (also in installed-guidance CI). Supplying an output path to `node scripts/test-stale-guidance.mjs <path.json>` retains full command diagnostics. Preparing the focused trials requires the preserved paired base and seed trial:

```sh
node benchmarks/prepare-stale-guidance.mjs <paired-base> <seed-trial> benchmarks/.prepared/<new-group>
node benchmarks/guidance/prepare-counterexample.mjs <focused-task> benchmarks/.prepared/<new-counterexample>
```

Launch the two focused tasks explicitly with the documented Harbor Codex command. Launch the counterexample with `-a nop`; it runs reviewer-authored code, has one intentional assertion failure per repetition, and uses no model credentials. Deliberately stale content remains under experiment tooling and ignored prepared tasks; it is not copied into `packages/core/skills` or published.
