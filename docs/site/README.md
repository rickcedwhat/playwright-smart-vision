# Documentation site

## Interactive example

From the repository root with Node 22 installed, run

```sh
cd docs/site
npm ci
npm run dev
```

Leave the server running. Open the [customer form](http://127.0.0.1:4190/playwright-smart-vision/)
and select **Run test**.

## Playground

[Start the local server](#interactive-example), then open the
[playground](http://127.0.0.1:4190/playwright-smart-vision/?playground).
Try **Move window** or skip the Saving state and run the test again.

## Edit the site

Run `npm run build` after edits and refresh. The server reads generated files from `dist/`.

Edit the homepage and simulation in `public/`. Edit the guides in their
original Markdown files. The page list in `build.mjs` controls navigation
and which source links stay on the site. Other repository links open GitHub.
Use relative links so the site works under the project path.

Run `npx playwright install chromium` once, then `npm test`. The browser
checks exercise the simulation, links and layouts. The separate
**Verify published Quick Starts** workflow runs actual consumer projects.

## Review a docs change

Open a PR from a branch in this repository. Once the checks and deployment
succeed, look for the **Docs preview** comment. It links to the full site
and lists pages whose HTML or referenced assets changed. Choose **Side by
side** to compare a page with production. Scroll either pane or turn off
**Sync scroll** to inspect them independently. New and deleted pages only
link to the version that exists.

Each successful update replaces the same preview and edits the same comment.
A failed check leaves the last good preview in place. Check the commit in
the comment. Closing or merging the PR removes the preview. Forks run the
checks without publishing to the shared origin.

## Publish

A repository admin selects **GitHub Actions** under **Settings / Pages / Source**
once. The first push to `main` that changes docs publishes the production
site. Run **Documentation site** manually on `main` to publish again after
setup or to recover a failed deployment.

**Documentation site** builds and tests without write access. **Publish
docs and previews** runs from the default branch and deploys the combined
site. The generated `gh-pages` branch preserves previews at
`pr-preview/pr-<number>/` between deployments. Keep the Pages source set
to **GitHub Actions**. The publisher uses the built-in token and the
`github-pages` environment. Only put public data in these builds.
