import path from 'node:path';
import type { ScreenValidation } from './validate-screen.js';
import type { Rect } from '../types.js';

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function box(rect: Rect, label: number, color: string) {
  const { x, y, width, height } = rect;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return '';
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" stroke="${color}" fill="none" stroke-width="2"/>
    <text x="${x + 2}" y="${Math.max(14, y - 3)}" fill="${color}" stroke="white" stroke-width="3" paint-order="stroke">${label}</text>`;
}

export function renderValidation(result: ScreenValidation, images: Array<{ width: number; height: number; bytes: Buffer } | undefined>) {
  const issues = result.issues.map(i => `<li>${i.severity} · ${escape(i.file)} — ${escape(i.message)}</li>`);
  const sections = result.captures.map(({ screenshot, targets, error }, index) => {
    const matched = targets.filter(t => t.status === 'matched').length;
    const header = `<h2 id="capture-${index}">${escape(path.basename(screenshot))} · ${error ? 'unreadable' : matched + '/' + targets.length + ' matched'}</h2>`;
    if (error) return header + '<p>' + escape(error) + '</p>';
    const { width, height, bytes } = images[index]!;
    const boxes = targets.map((t, i) => [
      ...t.candidates.map(c => box(c.bounds, i + 1, t.status === 'matched' ? '#0061ae' : '#b13908')),
      ...t.regions.map(r => box(r.bounds, i + 1, r.fits ? '#116841' : '#b13908')),
    ].join('')).join('');
    const rows = targets.map((t, i) => `<tr><td>${i + 1}</td><td>${escape(t.element)}</td>
      <td>${t.status}${t.errors.map(e => '<br>' + escape(e)).join('')}</td>
      <td>${t.candidates.map(c => c.confidence.toFixed(3)).join(', ') || '—'}</td>
      <td>${t.elapsedMs === undefined ? '—' : t.elapsedMs.toFixed(1) + ' ms'}</td></tr>`).join('');
    return `${header}<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Numbered placement candidates and read regions">
      <image href="data:image/png;base64,${bytes.toString('base64')}" width="${width}" height="${height}"/>${boxes}</svg>
      <table><thead><tr><th>#</th><th>Element</th><th>Placement and geometry</th><th>Scores</th><th>Lookup</th></tr></thead>
      <tbody>${rows}</tbody></table>`;
  });
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Screen validation</title>
<style>body{max-width:1100px;margin:32px auto;padding:0 20px;font:16px/1.5 system-ui;color:#192a39;overflow-wrap:anywhere}
h2{font-size:18px;margin-top:36px}svg,table{width:100%}table{border-collapse:collapse}th,td{padding:8px;text-align:left;vertical-align:top;border-bottom:1px solid #ddd}</style>
<h1>${escape(result.screen)} · ${result.status}</h1>
<p>Numbers connect screenshot regions to the table. Blue marks matches, green marks read regions and orange marks areas to review. No text or control state was checked.</p>
<nav>${result.captures.map(({ screenshot, targets, error }, i) => {
    const concerns = targets.filter(t => t.status !== 'matched').map(t => escape(t.element) + ' ' + t.status);
    return `<div><a href="#capture-${i}">${escape(path.basename(screenshot))}</a> · ${error ? 'unreadable' : concerns.join(', ') || 'All targets matched'}</div>`;
  }).join('')}</nav>
<ul>${issues.join('')}</ul>${sections.join('')}</html>`;
}
