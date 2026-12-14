import { findAllMatches } from '../../packages/core/dist/text-element.js';
import { normalizeOcrText } from '../../packages/core/dist/utils/ocr.js';
import { cases, singles } from './cases.mjs';

const word = ([text, x, y, right, bottom]) =>
  ({ text, x, y, width: right - x, height: bottom - y, confidence: 0 });
const inside = ([x,y,w,h], box) => {
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  return cx >= x && cx < x + w && cy >= y && cy < y + h;
};
const inRect = (rows, rect) => rows.filter(row => inside(rect, word(row)));
const raw = rows => rows.slice().sort((a,b) => a[1]-b[1]).map(r => r[0]).join(' ');
// Detect emits labels followed by values whose bounds span the whole control.
// A field can extend far beyond the sampled text. Assign values by target center.
export function readRegion(frame, rect) {
  if (!frame.boxes) return raw(inRect(frame.text, rect));
  const values = frame.boxes.filter(row => row[0]);
  const labels = frame.text.slice(0, frame.text.length - values.length);
  const [x, y, width, height] = rect;
  const controls = values.filter(([, left, top, right, bottom]) =>
    inside([left, top, right-left, bottom-top], { x, y, width, height }));
  return raw([...inRect(labels, rect), ...controls]);
}
export function lookup(frame, query) {
  // Reuse PSV phrase matching. Preserve line-level regions as single regions.
  const matches = rows => findAllMatches(rows.map(word), query, { distinct: true }).map(m => m.location);
  const first = matches(frame.words ?? frame.text);
  return first.length || !frame.auto ? first : matches(frame.auto);
}
export function hits(boxes, rects) {
  const remaining = [...rects];
  let extra = 0;
  for (const box of boxes) {
    const index = remaining.findIndex(rect => inside(rect, box));
    if (index < 0) extra++;
    else remaining.splice(index, 1);
  }
  return { found: rects.length - remaining.length, expected: rects.length, extra };
}

const quantile = (values, q) => values.sort((a,b) => a-b)[Math.ceil(values.length*q)-1];
const timing = times => ({ n: times.length, median: quantile(times,.5), p95: quantile(times,.95) });
export function score({ frames, ...metadata }) {
  const first = id => frames[id][1][1];
  const full = cases.flatMap(([id]) => frames[id].slice(1));
  const all = Object.keys(frames);
  const queries = [], reads = [];
  for (const [id, , targets] of cases) {
    const frame = first(id);
    if (!frame.boxes) for (const query of new Set(targets.map(t => t[1]))) {
      const rects = targets.filter(t => t[1] === query).map(t => t[2]);
      const boxes = lookup(frame, query);
      queries.push({ id, query, ...hits(boxes, rects), boxes });
    }
    for (const [key, expected, rect, role] of targets) {
      const crop = id + '-' + key;
      reads.push({
        id: crop, expected, role, full: readRegion(frame, rect),
        ...(frames[crop] && { crop: raw(first(crop).text) }),
        ...(frame.objects && { roles: inRect(frame.objects, rect).map(row => row[0]) }),
      });
    }
  }
  const scores = {};
  for (const mode of ['full', 'crop']) {
    const values = reads.filter(row => row[mode] !== undefined);
    if (values.length) scores[mode] = {
      exact: values.filter(row => row[mode] === row.expected).length,
      normalized: values.filter(row => normalizeOcrText(row[mode]) === row.expected).length,
      total: values.length,
    };
  }
  const variable = all.filter(id => {
    const observations = frames[id].slice(1).map(([, { autoMs, ...data }]) => JSON.stringify(data));
    return new Set(observations).size > 1;
  });
  return {
    ...metadata, firstCallMs: frames.crm[0][0], fullMs: timing(full.map(([ms]) => ms)),
    ...(first('crm').auto && { autoMs: timing(full.map(([, frame]) => frame.autoMs)) }),
    variable, scores, reads, queries,
    controls: first('crm').boxes ? undefined : {
      falseStockHits: lookup(first('stock0'), '24 units').length,
      absentHits: cases.map(([id]) => lookup(first(id), 'Refund').length),
      innerWithoutWordBoxes: hits(lookup({ text: first('inventory').text }, 'Inventory'), [[216,69,124,32]]),
      innerWord: hits(lookup(first('inventory'), 'Inventory'), [[216,69,124,32]]),
    },
    singles: Object.fromEntries(singles.filter(([id]) => frames[id]).map(([id]) => [id, raw(first(id).text)])),
  };
}

// Simulate adding hints in pre-marked areas. Never replace a nonempty Detect read.
export function supplement(base, provider) {
  const rows = base.map((r,i) => {
    if (r.id !== provider[i].id) throw Error('Mismatched fixtures');
    return { ...r, hint: provider[i].full };
  });
  return {
    exact: rows.filter(r => (r.full || r.hint) === r.expected).length,
    added: rows.filter(r => !r.full && r.hint).length,
    wrongHints: rows.filter(r => !r.full && r.hint && r.hint !== r.expected).map(r => r.id),
    disagreements: rows.filter(r => r.full && r.hint && r.full !== r.hint).map(r => r.id),
  };
}

export function fieldScore({ frames, ...metadata }, targets) {
  const runs = Object.values(frames).flatMap(series => series.slice(1));
  const reads = targets.map(({ id, expected }) => {
    const values = frames[id].slice(1).map(([, result]) => result.value);
    return { id, expected, raw: values[0], normalized: normalizeOcrText(values[0]),
      stable: new Set(values).size === 1 };
  });
  return {
    ...metadata, reads, warmMs: timing(runs.map(([ms]) => ms)),
    exact: reads.filter(r => r.raw === r.expected).length,
    normalized: reads.filter(r => r.normalized === r.expected).length,
    falsePass: reads.find(r => r.id === 'stock0-units')?.normalized === '24 units',
  };
}
