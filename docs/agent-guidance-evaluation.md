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

The example checker caught a real declaration bug: `createFixture()`'s return type omitted Playwright's built-in fixtures. Valid `{ page, context, browserName, screen }` usage failed typechecking despite running at runtime. This PR corrects the return type; it does not weaken the example or suppress the error.

The publish workflow already creates `-next.<sha>` package versions when needed. Its new guidance step runs **after** that version update and stamps `metadata.library_version` to the actual release version, then validates. Stable version bumps should use `pnpm skills:stamp` after reviewing affected guidance. Stamping proves version identity, not semantic accuracy.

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
