import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { score, supplement, fieldScore } from './score.mjs';
import { cases } from './cases.mjs';

const dir = process.argv[2];
const read = name => JSON.parse(fs.readFileSync(dir + '/' + name + '.json'));
const host = read('host');
const names = ['tesseract','mirage','rapid'];
const labels = ['Tesseract.js', 'Mirage', 'RapidOCR'];
const data = Object.fromEntries([...names,'detect'].map(name => [name, score(read(name))]));
const engines = names.map(name => data[name]);
for (const engine of engines) {
  engine.hints = supplement(data.detect.reads, engine.reads);
  engine.located = engine.queries.reduce((sum,q) => sum + q.found,0);
  engine.extras = engine.queries.reduce((sum,q) => sum + q.extra,0);
}
const readers = ['field','reader'].map(name => fieldScore(read(name), data.tesseract.reads));
const roles = data.mirage.reads.filter(r => r.role);
const wrongStatic = roles.filter(r => r.role === 'static' && r.roles.some(s => ['button','text field','dropdown'].includes(s)));
const results = JSON.stringify({host, ...data, field: readers[0], reader: readers[1]}, null, 2);
// Keep per-target records on one line so changes are easy to review.
const compact = results.replace(/^      \{\n(?:        .*\n)+?      \}/gm, record =>
  '      ' + JSON.stringify(JSON.parse(record)));
fs.writeFileSync(dir + '/results.json', compact + '\n');
const rev = createHash('sha256').update(results).digest('hex');
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const image = file => 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
const cells = values => values.map(v => '<td>' + v + '</td>').join('');
const row = (caption, fn) => '<tr><th>' + caption + '</th>' + cells(engines.map(fn)) + '</tr>';
const head = first => '<tr><th>' + first + '</th>' + labels.map(l => '<th>'+l+'</th>').join('') + '</tr>';
const note = id => '<details><summary>Add a note</summary><textarea data-trial="'+id+'" data-revision="'+rev+'" data-label="'+id+'" aria-label="'+id+' notes"></textarea></details>';
const total = data.tesseract.reads.length;
const table = ids => '<div class="scroll"><table>' + head('Original pixels') + ids.map(id => {
  const values = engines.map(e => e.reads.find(r => r.id === id));
  const cell = (s, expected) => '<span class="'+(s === expected ? 'ok' : 'bad')+'">'+(esc(s) || 'missed')+'</span>';
  return '<tr><th><img alt="'+esc(values[0].expected)+'" src="'+image(dir+'/'+id+'.png')+'"><small>'+id+'</small></th>' +
    cells(values.map(v => cell(v.full,v.expected)+'<br>'+cell(v.crop,v.expected))) + '</tr>';
}).join('') + '</table></div>';
const html = fs.readFileSync('benchmarks/ocr/report.html','utf8');
const fields = readers.map((r,i) => '<tr><th>' + ['Tesseract.js','RapidOCR'][i] + '</th>' +
  cells([r.normalized+' / '+total, r.warmMs.median, r.warmMs.p95, r.peakMiB]) + '</tr>').join('');
const boxes = engines.map((engine, i) => {
  const email = engine.queries.find(q => q.query === 'Email');
  const dots = email.boxes.map(b => '<circle cx="'+(b.x+b.width/2)+'" cy="'+(b.y+b.height/2)+'" r="24" fill="none" stroke="#e53718" stroke-width="6"/>').join('');
  const screenshot = image(cases.find(([id]) => id === 'dropdowns')[1]);
  return '<figure><figcaption>'+labels[i]+' · '+email.found+'/6</figcaption>' +
    '<svg viewBox="95 180 986 410" role="img" aria-label="Email locations"><image href="'+screenshot+'" width="1200" height="800"/>'+dots+'</svg></figure>';
}).join('');
const parts = {
  fields, boxes,
  save: !data.tesseract.reads.find(r=>r.id==='crm-save').full &&
    data.tesseract.queries.find(q=>q.query==='Save').found
      ? 'Tesseract’s sparse pass missed Save here. PSV’s separate automatic retry found it.' : '',
  correct: readers[1].normalized, readerMs: readers[1].warmMs.median,
  peak: data.rapid.peakMiB, readerPeak: readers[1].peakMiB,
  misses: readers.map((r,i) => '<p>'+['Tesseract.js','RapidOCR'][i]+' · '+
    (r.reads.filter(t => t.normalized !== t.expected).map(t => esc(t.id+' → '+(t.normalized || 'missed'))).join(', ') || 'all exact')+'</p>').join(''),
  rev, cpu: esc(host.cpu), count: total, repeats: host.repeats,
  highlights: table(['stock24-units','stock0-units','stock0-detail','crm-save','inventory-title']),
  summary: head('Task') +
    row('Exact · full screen', e => e.scores.full.exact + ' / ' + total) +
    row('Exact · cropped', e => e.scores.crop.exact + ' / ' + total) +
    row('Text hit in target', e => e.located + ' / ' + total) +
    row('Extra hits outside targets', e => e.extras) +
    row('Email positions found', e => e.queries.find(q=>q.query==='Email').found + ' / 6') +
    row('Inventory inside title', e => e.controls.innerWord.found ? 'yes' : 'no') +
    row('24 units hits on zero stock', e => e.controls.falseStockHits) +
    row('Detect + blank-only hints', e => e.hints.exact + ' / ' + total),
  detect: data.detect.scores.full.exact,
  roles: wrongStatic.length + ' of ' + roles.filter(r => r.role === 'static').length,
  times: head('Per process') +
    row('Load · ms', e=>e.loadMs) + row('First CRM call · ms',e=>e.firstCallMs) +
    row('Warm median · ms',e=>e.fullMs.median) + row('Warm p95 · ms',e=>e.fullMs.p95) +
    row('Peak RSS · MiB',e=>e.peakMiB) +
    row('Model files · MiB',e=>(Object.values(e.models).reduce((a,[b])=>a+b,0)/1048576).toFixed(1)),
  auto: data.tesseract.autoMs.median, pipeline: data.detect.fullMs.median,
  notes: note('Stock'), comments: note('Provider choice'),
  pairs: head('Reference crop') + ['navy','gold','checked','unchecked'].map(key => row(key,e=>esc(e.singles[key] || 'missed'))).join(''),
  gallery: cases.map(([id,file,targets]) => '<details><summary>'+id+' · '+targets.length+' targets</summary><img class="full" alt="'+id+'" src="'+image(file)+'">'+table(targets.map(([key])=>id+'-'+key))+note(id)+'</details>').join(''),
  feedback: fs.readFileSync('benchmarks/report-feedback.js','utf8'),
};
fs.writeFileSync(dir+'/report.html', html.replace(/@@(\w+)@@/g, (_,key)=>parts[key]));
console.log(dir + '/report.html');
