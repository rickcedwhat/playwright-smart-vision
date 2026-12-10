# Playwright Smart Vision

Visual matching and OCR assertions for Playwright canvas/remote-desktop testing.

## Quick Start

[Run the canvas CRM walkthrough](https://github.com/rickcedwhat/playwright-smart-vision/blob/main/docs/canvas-quickstart.md)
to author a template and run your first visual test in a clean npm project.

[Add Smart Vision to an existing project](https://github.com/rickcedwhat/playwright-smart-vision/blob/main/docs/existing-project-quickstart.md)
to use it with your own app and review the first test in Template Manager.

## Installed-version agent guidance

The package ships ordinary Agent Skills alongside its runtime. Read only the skill relevant to the task:

- [Write tests](skills/psv-test-writing/SKILL.md): fixture setup, action recipes, named parts, selected values and assertions.
- [Author screens](skills/psv-authoring/SKILL.md): screenshots/recordings, Detect, canonical first-pass files and Apply.
- [Debug and maintain](skills/psv-debugging/SKILL.md): template/read/action failures and reviewable repairs.

These files travel with the installed npm version. They are documentation, not an automatically installed agent integration. A project can point its AGENTS.md or other agent configuration at the relevant installed file after reviewing it. Paths and registration conventions depend on the chosen agent; simply adding files under node_modules does not prove native auto-discovery.

The same files are compatible with optional TanStack Intent discovery. PSV's visual tests do not require Intent or model credentials. See the [guidance evaluation](https://github.com/rickcedwhat/playwright-smart-vision/blob/main/docs/agent-guidance-evaluation.md) for the tested setup and limits.

Source and full documentation: https://github.com/rickcedwhat/playwright-smart-vision
