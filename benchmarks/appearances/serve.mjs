import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { crmControl } from '../recording/crm-control.mjs';

function replaceOnce(source, text, replacement) {
  if (source.split(text).length !== 2) throw new Error('Expected one fixture site for ' + text);
  return source.replace(text, () => replacement);
}

export function deployments(original) {
  const crm = replaceOnce(original, "'+ New Customer'", "'+ Add Customer'");
  const alternate = replaceOnce(crm, "buttonText = 'Saving...';", "buttonText = 'Saving now';");
  const lab = replaceOnce(original, "'Saving now…'", "'Saving changes…'");
  const wrongColor = source => replaceOnce(source, "model.defect === 'Wrong color'", 'true');
  const lightField = source => replaceOnce(source, "dark && model.defect !== 'Light field'", 'false');
  const noLoading = source => replaceOnce(source, "model.state === 'Loading' && model.defect !== 'No loading'", 'false');
  return {
    baseline: original, crm, alternate, lab,
    // Match the luminance of #2056a4 while changing only the Modern loading fill.
    wrongFill: replaceOnce(original, '180, 48, unavailable ?',
      "180, 48, loading && model.copy === 'Modern' ? '#a62734' : unavailable ?"),
    stuckClassic: replaceOnce(original, "'Saving now…'", "'Saving…'"),
    missing: crmControl(original, 'missing').html,
    missingUpdated: crmControl(crm, 'missing').html,
    noLoading: noLoading(original), noLoadingUpdated: noLoading(lab),
    red: wrongColor(original), redUpdated: wrongColor(lab),
    partial: lightField(original), partialUpdated: lightField(lab),
  };
}

export function serve(port, deployment) {
  const pages = deployments(readFileSync(new URL('../../packages/demo-app/index.html', import.meta.url), 'utf8'));
  if (!Object.hasOwn(pages, deployment)) throw new Error('Unknown appearance deployment');
  return createServer((request, response) => {
    if (request.url !== '/') return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(pages[deployment]);
  }).listen(port, '127.0.0.1');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  serve(Number(process.argv[3] ?? 4361), process.argv[2] ?? 'baseline');
}
