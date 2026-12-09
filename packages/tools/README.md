# Playwright Smart Vision Template Manager

Open a screenshot library in the same visual workspace used by the
development hub. Import reference PNGs, detect and review regions, edit saved
element options, and inspect the screen assets your tests use.

## Start in your project's screens directory

From a repository checkout:

```sh
pnpm install
pnpm build
node packages/tools/cli.mjs --dir ./screens --port 2030
```

From a project that has installed the tools package, run its `smart-vision`
binary, for example with `pnpm exec smart-vision --dir ./screens`.
Once the tools package is published, the one-off npm form is:

```sh
npx --package @rickcedwhat/playwright-smart-vision-tools smart-vision --dir ./screens
```

The CLI prints the workspace URL, screens folder, recordings folder, and
settings file. Open the URL shown in the terminal, or add `--open`.
Use Ctrl+C to stop the standalone process.

## Options and destinations

- `--help` prints usage without starting a server or creating a workspace.
- `--port` takes precedence over `PORT` and defaults to 2020. Use `0` for an
  available port when running several local instances.
- `--dir` takes precedence over `SMART_VISION_SCREENS` and resolves relative
  paths from the directory you launch in. By default, the workspace uses
  `~/.smart-vision/screens`.
- Recordings go in a `recordings` folder next to the selected screens folder.
  Settings, charset presets, and defaults live in `~/.smart-vision` unless
  you choose a different root with `SMART_VISION_HOME`.

The standalone command listens on the local machine and serves the
Template Manager workspace. Maintainers can still use `pnpm tm` from the
repository for the development hub and sample workspace.

## First edit

1. Launch against the screen library you want to edit. Use an empty directory
   if you want to try the tool without touching existing assets.
2. Use **Capture / import** to add a PNG, or select a saved screen in the sidebar.
3. Run **Detect boxes** to inspect the screenshot and use the first-pass workflow
   to name your targets. Reload to preview saved changes. Choose **Apply screen
   changes** to regenerate the templates. Opening a screen link leaves its
   existing templates in place.
4. Point your test project's Smart Vision storage configuration at the same
   screens directory.

For a clean-consumer packaging check, run `pnpm build` and then
`pnpm --filter @rickcedwhat/playwright-smart-vision-tools test:cli`. It packs and
installs both workspace packages into a temporary consumer and exercises the
installed binary.
