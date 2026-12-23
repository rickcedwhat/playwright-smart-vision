import {
  copyFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

function pages(root) {
  return readdirSync(root).filter((name) => /^[a-z0-9-]+\.html$/.test(name));
}
function differs(before, after, name) {
  return (
    !existsSync(join(before, name)) ||
    !existsSync(join(after, name)) ||
    !readFileSync(join(before, name)).equals(readFileSync(join(after, name)))
  );
}
export function changedPages(root, preview) {
  const names = new Set([...pages(root), ...pages(preview)]);
  const assets = new Set(
    [...readdirSync(root), ...readdirSync(preview)].filter((name) =>
      /\.(js|css|png|mp4|vtt)$/.test(name),
    ),
  );
  const changed = [...assets].filter((name) => differs(root, preview, name));
  const rows = [];
  for (const file of [...names].sort()) {
    const current = existsSync(join(root, file)),
      proposed = existsSync(join(preview, file));
    const html = proposed ? readFileSync(join(preview, file), 'utf8') : '';
    if (
      differs(root, preview, file) ||
      changed.some((asset) => html.includes('"' + asset) || html.includes('"./' + asset))
    ) {
      rows.push({ file, current, proposed });
    }
  }
  return rows;
}
export function stage(root, incoming, action, pr) {
  if (!['production', 'preview', 'remove'].includes(action)) throw Error('Unknown action');
  const production = action === 'production';
  if (!production && !/^[1-9]\d*$/.test(pr)) throw Error('Invalid preview number');
  const dest = production ? root : join(root, 'pr-preview', 'pr-' + pr);
  if (production) {
    for (const file of readdirSync(root)) {
      if (file !== '.git' && file !== 'pr-preview') rmSync(join(root, file), { recursive: true });
    }
  } else {
    rmSync(dest, { recursive: true, force: true });
    if (action === 'remove') return [];
    mkdirSync(dest, { recursive: true });
  }
  // The static build is flat. Reject links, directories and repository metadata.
  for (const entry of readdirSync(incoming, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[-\w]+\.(html|css|js|png|mp4|vtt)$/.test(entry.name))
      throw Error('Unexpected site entry: ' + entry.name);
    copyFileSync(join(incoming, entry.name), join(dest, entry.name));
  }
  if (!existsSync(join(dest, 'index.html'))) throw Error('Missing homepage');
  if (!production) return refreshComparison(root, dest);

  const previews = join(root, 'pr-preview');
  if (existsSync(previews)) {
    for (const entry of readdirSync(previews, { withFileTypes: true })) {
      if (entry.isDirectory() && /^pr-[1-9]\d*$/.test(entry.name)) {
        refreshComparison(root, join(previews, entry.name));
      }
    }
  }
  return [];
}

function refreshComparison(root, dest) {
  const rows = changedPages(root, dest).filter(({ file }) => file !== 'compare.html');
  const compare = readFileSync(new URL('./compare.html', import.meta.url), 'utf8');
  const common = pages(dest).filter((file) => existsSync(join(root, file)));
  const files = [
    ...new Set([...rows.filter((r) => r.current && r.proposed).map((r) => r.file), ...common]),
  ];
  writeFileSync(
    join(dest, 'compare.html'),
    compare.replace(/\[['"]__PAGES__['"]\]/, JSON.stringify(files)),
  );
  return rows;
}
export function message(site, pr, sha, rows) {
  const base = site.replace(/\/?$/, '/');
  const preview = base + 'pr-preview/pr-' + pr + '/';
  const lines = [
    '<!-- psv-docs-preview -->',
    '## Docs preview',
    '',
    `[Browse the preview](${preview}) · Built from \`${sha.slice(0, 7)}\``,
    '',
  ];
  if (!rows.length) lines.push('No rendered page changes detected.');
  else {
    lines.push('| Page | Current | Preview | Compare |', '| --- | --- | --- | --- |');
    for (const { file, current, proposed } of rows) {
      const name = file === 'index.html' ? 'Homepage' : file.slice(0, -5);
      lines.push(
        `| ${name} | ${current ? '[View](' + base + file + ')' : 'New'} | ${proposed ? '[Preview](' + preview + file + ')' : 'Removed'} | ${current && proposed ? '[Side by side](' + preview + 'compare.html#' + file + ')' : '—'} |`,
      );
    }
  }
  if (rows.some((r) => r.current && r.proposed) || !rows.length)
    lines.push('', `[Compare all pages](${preview}compare.html)`);
  return lines.join('\n');
}
