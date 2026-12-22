# Documentation site

From this directory with Node 22, run `npm ci` and `npm run dev`. Open
<http://127.0.0.1:4190/playwright-smart-vision/>. Run `npm run build` after
edits and refresh. The server reads generated files from `dist/`.

Edit the homepage and simulation in `public/`. Edit the guides in their
original Markdown files. The page list in `build.mjs` controls navigation
and which source links stay on the site. Other repository links open GitHub.
Use relative links so the site works under the project path.

Run `npx playwright install chromium` once, then `npm test`. The browser
checks exercise the simulation, links and layouts. The separate
**Verify published Quick Starts** workflow runs actual consumer projects.

## Publish

After review and merge, select **GitHub Actions** as the repository's
Pages source. Run **Documentation site** manually on `main` for each
release. Pull requests only run checks. Only the generated site is uploaded.
