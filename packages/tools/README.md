# Playwright Smart Vision Template Manager

Open a screenshot library in the same visual workspace used by the
development hub. Import reference PNGs, detect and review regions, edit saved
element options, and inspect the screen assets your tests use.

## Try the customer walkthrough

With the tools installed, start in a directory where `sample-screens` doesn't exist.

```sh
pnpm exec smart-vision example ./sample-screens
pnpm exec smart-vision --dir ./sample-screens --port 0
```

The first command copies the [recorded walkthrough](https://rickcedwhat.github.io/playwright-smart-vision/customer.html)
screen and exits. It refuses to overwrite an existing directory. The second
command opens the local server. Select **customer**, then **Elements** and
**save** to inspect the three button images. Repeat only the second command
to resume editing.

## Start in your project's screens directory

From a repository checkout:

```sh
pnpm install
pnpm build
node packages/tools/cli.mjs --dir ./screens --port 2030
```

From a project that has installed the tools package, run its `smart-vision`
binary, for example with `pnpm exec smart-vision --dir ./screens`.
Once the tools package is published, launch it without adding a project dependency:

```sh
npx --package @rickcedwhat/playwright-smart-vision-tools smart-vision --dir ./screens
```

The CLI prints the workspace URL, screens folder, recordings folder, and
settings directory. Open the URL shown in the terminal, or add `--open`.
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
3. On a new screenshot run **Detect boxes**. For a screen with saved boxes,
   use them directly. Open **Review suggestions** to inspect crops and edit
   names, types and label pairings. Check only the additions you need.
   Use **Name another box** (or **Name boxes** if nothing was suggested)
   to assign a missed control on the selected capture.
4. **Apply selected** saves the additions and regenerates templates. Cancel
   leaves the library alone. If you edited the first-pass file separately,
   reload and choose **Apply screen changes** to apply those edits.
5. Point your test project's Smart Vision storage configuration at the same
   screens directory.

For a clean-consumer packaging check, run `pnpm build` and then
`pnpm --filter @rickcedwhat/playwright-smart-vision-tools test:cli`. It packs and
installs both workspace packages into a temporary consumer and exercises the
installed binary.

## Prepare a release

Choose an exact v0 core version already available on npm that contains the
Template Manager fixes you want testers to use. Run **Prepare Template Manager
release** on `main` with that version, or run the equivalent locally from the
repository root with Node 22:

```sh
node scripts/prepare-tools-release.mjs "$CORE_VERSION" /tmp/psv-tools-release-artifact
```

Preparation pins the selected core version inside the tarball and installs
the pair into a clean consumer to test the installed CLI. It produces a
verified `.tgz` and a JSON file with the core version and archive integrity.
Use a new output directory for each rehearsal.

Before publishing, compare the SHA-512 value below with `integrity` in the
JSON file. Publish the verified archive:

```sh
TARBALL=/path/to/verified.tgz
printf 'sha512-'
openssl dgst -sha512 -binary "$TARBALL" | openssl base64 -A
printf '\n'
npm publish "$TARBALL" --ignore-scripts --access public
npm view @rickcedwhat/playwright-smart-vision-tools version
```

## Generate a screen from hand-authored templates

With the tools and matching core packages installed, point the CLI at **one
screen directory**. The command does not start a server.

```text
screens/form/
  blank.png
  templates/
    title.png
    save/
      ready.png
      loading.classic.png
      loading.modern.png
```

```sh
pnpm exec smart-vision generate ./screens/form
```

- **Edit `screen.mts`.** The CLI creates this file only when absent. It
  starts with all discovered elements. Add types, OCR options, readiness
  and availability flags here.
- **Regenerate `templates.generated.mts`.** This file exports the typed
  `templates` object. Run the same command after adding, renaming or
  removing images. Exclude the file from automatic formatting. The CLI
  refuses to overwrite edited output. If you need to recover, move the
  edited file aside, regenerate and transfer your customizations to
  `screen.mts`.

For example, customize the generated screen's `elements` and `ready` entries
to make both loading images count as disabled. Keep the other state references
so new variants appear automatically.

```ts
ready: 'title',
elements: [
  templates.title,
  {
    ...templates.save,
    variants: {
      ...templates.save.variants,
      loading: { ...templates.save.variants.loading, enabled: false },
    },
  },
],
```

Use the screen from an ESM Playwright test. The `.mjs` import resolves to
the `.mts` source in Playwright without changing your project's module type.

```ts
import { screen as form } from './screens/form/screen.mjs'

// Inside a Smart Vision fixture callback
await vision.screen(form).element('save').toHaveVariant('loading')
```

Review the generated diff and typecheck the screen after changes. If you
replace the initial `Object.values(templates)` with a hand-picked list,
new elements must be added there manually. Removing a referenced name
will surface as a TypeScript error. The command uses the core library's
`discoverTemplates` conventions and refuses Apply-managed directories.
It does not validate image contents. Run tests from the source tree or
copy the PNGs alongside the emitted modules when compiling ahead of time.

### Check a generated screen in CI

```sh
pnpm exec smart-vision validate ./screens/form
pnpm exec smart-vision validate ./screens/form --visual
```

Validation reads the PNGs and compares the generated references with today's
file layout. It exits with code 1 for errors including missing or corrupt
images, identical pixels within one element, and stale or edited references.
Restore accidentally deleted files. For intentional changes, review the diff
and rerun `generate`. Images must be non-interlaced PNGs up to 64 MiB and
32 million pixels each.

Warnings allow CI to pass. Separate controls may share an image. With
`--visual`, the CLI also checks each crop against `blank.png` for competing
locations, oversized crops and flat colors. Other states can legitimately
be absent from that screenshot.

The CLI never executes `screen.mts`. Typecheck it separately. To check
custom paths, readiness and unused PNGs in the actual definition, call
`validateScreenTemplates` from the core package's `/author` entry point.

### Review generated appearances in Template Manager

Start the manager with `pnpm exec smart-vision --dir ./screens`, select
the generated screen and choose **Manage appearances**. Each group shows
the element and, when applicable, the variant. The preview lists images
from the folder, including any that your custom `screen.mts` leaves out.

- Rename changes the appearance suffix. For example, renaming
  `save/loading.modern.png` to `updated` produces `save/loading.updated.png`.
- Remove archives the PNG beside the original under a hidden
  `.removed-…` name. Discovery ignores it. To restore it, rename the
  backup to the original filename and run `generate` again. Keep at
  least one readable image in each group.
- Both operations refresh `templates.generated.mts` and leave `screen.mts`
  untouched. Recheck manually written paths, inferred types and image
  ordering after edits. Renaming can change the order used to break ties.

Editing requires a local filesystem with hard links and current generated
references. Resolve stale references or hand edits before making changes.
Use a separate folder for Apply-managed screens. They keep their existing
variant editor and one image per state.
