import fs from 'node:fs';
import path from 'node:path';
import { cases } from './cases.mjs';
import { applicable } from './score.mjs';

const directory = process.argv[2] ?? 'paired-results';
const methods = ['full', 'scoped', 'template', 'field'];
const data = methods.map(key => JSON.parse(fs.readFileSync(path.join(directory, key + '.json'))));
const common = cases.filter(row => methods.slice(0, 3).every(method => applicable(row, method)));
const median = values => {
  values.sort((a, b) => a - b);
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
};
function counts(results) {
  const count = outcome => results.filter(r => r.outcome === outcome).length;
  return Object.fromEntries(['hit', 'miss', 'wrong-location', 'false-pass', 'rejected', 'unavailable'].map(k => [k, count(k)]));
}
console.table(cases.map(row => {
  const line = { case: row.id };
  for (const { method, results } of data) {
    const r = results.find(r => r.id === row.id);
    line[method] = !r ? '—' : r.outcome ?? JSON.stringify(r.read);
  }
  return line;
}));
console.table(data.map(({ method, results, initMs, cold, bytes }) => {
  const crops = new Set();
  for (const row of cases.filter(row => applicable(row, method))) {
    if (method === 'scoped') for (const [, anchor] of row.scope) crops.add(anchor);
    if (method === 'template') crops.add(row.target);
    if (method === 'field') crops.add(row.field);
  }
  return {
    method, ...(method === 'field' ? {} : counts(results)),
    initMs, firstMs: cold.ms, medianMs: median(results.flatMap(r => r.ms)),
    calls: results.reduce((n, r) => n + r.pages.length + r.reads, 0),
    crops: crops.size, bytes: [...crops].reduce((n, name) => n + bytes[name], 0),
  };
}));
console.log('Shared localization cases only');
console.table(data.slice(0, 3).map(({ method, results }) => {
  const subset = results.filter(r => common.some(row => row.id === r.id));
  return { method, ...counts(subset), medianMs: median(subset.flatMap(r => r.ms)) };
}));

console.log('Field evidence');
console.table(data.find(d => d.method === 'field').results.map(
  ({ id, read, regionCorrect, readCorrect, accepted, assertionCorrect }) =>
    ({ id, read, regionCorrect, readCorrect, accepted, assertionCorrect })
));
console.log('Additional controls');
console.table(data.flatMap(d => d.controls.map(({ frame, label, passed, click, reason, reads, pages }) => ({
  frame, label, passed, click, reads, pageCalls: pages.length, reason: reason?.slice(0, 95),
}))));
