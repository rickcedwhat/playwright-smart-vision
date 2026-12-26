import { readFileSync, writeFileSync, copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { posix as path } from 'node:path';
import { Marked } from 'marked';
import GithubSlugger from 'github-slugger';
import hljs from 'highlight.js';

const repo = 'https://github.com/rickcedwhat/playwright-smart-vision/blob/main/';
const site = 'https://rickcedwhat.github.io/playwright-smart-vision/';
const groups = { 0: 'Get started', 3: 'Guides', 8: 'Reference' };
const pages = [
  ['guide', 'Is it a good fit?', 'docs/guide.md'],
  ['canvas', 'Try the sample CRM', 'docs/canvas-quickstart.md'],
  ['existing', 'Use your own project', 'docs/existing-project-quickstart.md'],
  ['customer', 'Customer walkthrough', 'docs/customer-walkthrough.md'],
  ['records', 'Two customers', 'docs/two-customers.md'],
  ['templates', 'Template Manager', 'docs/template-manager.md'],
  ['lab', 'Appearance Lab', 'docs/appearance-quickstart.md'],
  [
    'variants',
    'States and appearances',
    'packages/core/skills/psv-test-writing/references/appearances.md',
  ],
  ['api', 'API and troubleshooting', 'packages/core/README.md'],
];
mkdirSync('dist', { recursive: true });
function link(href, source = '') {
  // Keep navigation inside the same deployment, including nested PR previews.
  if (href.startsWith(site)) return './' + href.slice(site.length);
  if (href.startsWith(repo)) return link(href.slice(repo.length));
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const file = href.split(/[?#]/, 1)[0];
  const suffix = href.slice(file.length);
  const target = path.join(path.dirname(source), file);
  if (target.startsWith('../') || !existsSync('../../' + target)) throw Error('Missing file ' + target);
  const page = pages.find(([, , src]) => src === target);
  let out = repo + target;
  if (page) out = page[0] + '.html';
  if (/\.(png|mp4|vtt)$/.test(target)) {
    // Keep dotted template names in the library and flat, preview-safe names on the site.
    const { name, ext, base } = path.parse(target);
    out = path.dirname(target).endsWith('/screens/lab/templates') ? 'lab-' + name.replaceAll('.', '-') + ext : base;
    copyFileSync('../../' + target, 'dist/' + out);
  }
  return out + suffix;
}
for (const file of ['art.js', 'customer.js', 'demo.js', 'style.css', 'guide.css', 'guide.js'])
  copyFileSync('public/' + file, 'dist/' + file);
const home = readFileSync('public/index.html', 'utf8').replace(
  /data-file="([^"]+)"/g,
  (_, file) => 'href="' + link(file) + '"',
);
writeFileSync('dist/index.html', home);
const header = home
  .slice(home.indexOf('<body>'), home.indexOf('<main>'))
  .replace('href="?playground"', 'href="./?playground"')
  .replace('href="#workflow"', 'href="./#workflow"');
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
for (const [index, [slug, label, src]] of pages.entries()) {
  const slugger = new GithubSlugger();
  const toc = [];
  const md = new Marked({
    renderer: {
      heading({ tokens, depth, text }) {
        const id = slugger.slug(text);
        const title = this.parser.parseInline(tokens);
        if (depth === 2) toc.push(`<a href="#${id}">${title}</a>`);
        return `<h${depth} id="${id}">${title}</h${depth}>`;
      },
      link(token) {
        // A linked screenshot stays usable on GitHub and becomes a player here.
        const poster = token.tokens[0];
        if (token.href.endsWith('.mp4') && poster?.type === 'image') {
          const video = link(token.href, src);
          const captions = link(token.href.replace(/\.mp4$/, '.vtt'), src);
          const label = escape(poster.text).replaceAll('"', '&quot;');
          return `<video controls playsinline preload="none" poster="${link(poster.href, src)}" aria-label="${label}" src="${video}">
            <track kind="captions" src="${captions}" srclang="en" label="English">
            ${label}</video>`;
        }
        token.href = link(token.href, src);
        return false;
      },
      image(token) {
        token.href = link(token.href, src);
        return false;
      },
      code({ text, lang }) {
        const language = lang || 'text';
        const code = hljs.getLanguage(language)
          ? hljs.highlight(text, { language }).value
          : escape(text);
        return `<div class="snippet"><pre tabindex="0"><code>${code}</code></pre></div>`;
      },
    },
  });
  const content = md.parse(readFileSync('../../' + src, 'utf8'));
  const menu = pages
    .map(
      ([id, name], i) =>
        `${groups[i] ? '<strong>' + groups[i] + '</strong>' : ''}<a href="${id}.html" ${id === slug ? 'aria-current="page"' : ''}>${name}</a>`,
    )
    .join('');
  const next = pages[index + 1];
  writeFileSync(
    'dist/' + slug + '.html',
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${label} · Playwright Smart Vision</title>
<link rel="stylesheet" href="style.css"><link rel="stylesheet" href="guide.css">
<script defer src="guide.js"></script></head>
${header}
<main class="reader">
<aside aria-label="Documentation">${menu}</aside>
<details class="contents"><summary>Documentation</summary>${menu}<strong>On this page</strong>${toc.join('')}</details>
<article><div class="section">Playwright Smart Vision &nbsp; / &nbsp; ${label}</div>
${content}
<footer><a href="${repo + src}">View source on GitHub</a>${next ? `<a href="${next[0]}.html">Next · ${next[1]}</a>` : ''}</footer>
</article>
<aside aria-label="On this page"><strong>On this page</strong>${toc.join('')}</aside>
</main></body></html>`,
  );
}
