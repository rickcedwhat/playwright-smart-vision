# Initial adoption evidence

`adoption-001.json` is a compact, checked-in summary of the first authenticated Harbor agent trial. Full generated assets, transcripts, traces, screenshots, human review and reports remain in ignored `benchmarks/jobs/` locally.

The harness worked; this agent attempt did not complete the flow. It reached the 15-minute deadline with seven canonical screen definitions and 51 logical targets. All seven passed authoring validation and repeated Apply preservation. All three independent executions failed at `getByText('Save')`, and a separate regrade reproduced the exact evaluation with three more failures and no new authoring agent.

The failure screenshot visibly contains Save. A post-run probe of the saved OCR screenshot produced no Save word candidate. The suite also lacks explicit pre-edit/post-edit/post-save disabled/enabled state assertions, uses a limited blue-pixel checkbox helper, and did not produce its required report before timing out. These are reasons to preserve a failed baseline, not report a successful test-writing benchmark. Different template counts are acceptable; count alone is not a correctness criterion.

The output demonstrates that the merged safe-Apply work (#153) supports real newly authored assets without restoration sidecars. It does not prove full recording coverage, robustness across themes/apps, or a working maintenance pass.

Before the next loop, improve state-variant guidance, give the agent an explicit deadline/progressive-reporting requirement, and make user-question handoff workable. Keep assisted recovery distinct from this unassisted baseline. Track the OCR failure in #156 and use #143 for versioned authoring guidance; maintenance (#147) remains gated on a successful creation pass. Interactive ACP mode with subscription auth and server-backed review feedback (#150) are still unproven/deferred.

## Acceptance-contract regression evidence (#160)

`acceptance-contract-local-controls.json` records no-agent replays of the frozen dropdown-creation submission, rather than new authoring attempts. The correct suite passed 3/3, but its missing coverage manifest kept the new acceptance status incomplete. Leaving email selected rejected 3/3 at the expected-phone assertion. Entering an incorrect Ada phone area still passed 3/3 because the old suite did not assert it. That deliberately retained false positive demonstrates why execution success is separate from coverage approval.

The exact independent mutations are in `benchmarks/controls/crm-previous-submission/`. Full prepared tasks, positive/negative jobs and the interim reviewer report are archived locally under `artifacts/harbor-benchmark/acceptance-contract-001/`. This evidence is distinct from the subsequent fresh contract-based creation trial; neither is Cedrick's coverage approval.

`acceptance-creation-001.json` and its reviewer briefing record the subsequent fresh supervised trial: five canonical screens, 26 named targets, all 16 required observations audited, and three independent passes. Four intended wrong-state controls each rejected 3/3. An additional fill-based birthdate diagnostic produced 00 rather than its intended 04, was rejected by the strict grader, and is retained separately; the corrected explicit-keyboard control produced 04 and rejected 3/3. This gives #159 a real prefilled-field replacement case. Cedrick's contract/coverage approval remains pending; no persistence or general maintenance result is claimed.
