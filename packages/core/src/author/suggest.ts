import type { FirstPass, FirstPassElement } from './apply.js';
import type { CaptureOptions } from './captures.js';
import type { BoxesFile } from './detect.js';
import { kebab, sectionParentName, sectionTemplateStem, unionRects } from './geometry.js';
import type { DetectedLabel } from './labels.js';
import type { ObservationReport } from './observations.js';

export interface ElementSuggestion {
  element: FirstPassElement;
  reason: string;
}

function nameFor(text: string) {
  const parts = text.trim().replace(/:$/, '').split(/[ -]+/);
  if (!/^[a-zA-Z][a-zA-Z0-9 -]*:?$/.test(text.trim()) || parts.length > 5) return '';
  return parts.map((word, i) => {
    const lower = word.toLowerCase();
    return i ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
  }).join('');
}

// Preserve Detect IDs. Extra full-frame words do not establish controls.
function fromReport(report: ObservationReport): BoxesFile {
  const frame: BoxesFile = { width: report.width, height: report.height, boxes: [], labels: [], clusters: report.clusters };
  for (const row of report.observations) {
    if (row.status === 'conflict' || row.status === 'uncertain') continue;
    const { x, y, width, height } = row.bounds;
    const rect = { id: Number(row.id.slice(1)), x, y, width, height };
    const text = row.status === 'read' ? row.detected : undefined;
    if (row.id.startsWith('b')) frame.boxes.push({ ...rect, ...(text && { value: text }) });
    if (row.id.startsWith('l') && text) frame.labels!.push({ ...rect, text });
  }
  return frame;
}

/** Review-only additions to an existing first pass. No disk access or generated templates. */
export function suggestElements(
  detected: BoxesFile | ObservationReport, current: FirstPass = { elements: [] }, { capture }: CaptureOptions = {},
): ElementSuggestion[] {
  const { boxes, labels = [], clusters = [] } = 'observations' in detected ? fromReport(detected) : detected;
  const used = new Set<number>();
  const reserved = new Set<string>();
  const usedLabels = new Set<number>();
  const absorbed = new Set<string>();
  for (const el of current.elements) {
    if (el.section) absorbed.add(el.section);
    reserved.add(kebab(el.name));
    for (const part of el.parts ?? []) reserved.add(kebab(part.name));
    if (el.capture === capture) {
      for (const part of el.parts ?? []) if (part.boxId != null) used.add(part.boxId);
      for (const id of el.boxIds) used.add(id);
      for (const id of el.labelIds ?? []) usedLabels.add(id);
    }
    if (capture) for (const id of el.captureBoxIds?.[capture] ?? []) used.add(id);
  }
  for (const section of current.sections ?? []) {
    reserved.add(kebab(section.name));
    reserved.add(absorbed.has(section.name)
      ? kebab(sectionParentName(section.name))
      : sectionTemplateStem(section.name));
    if (!capture) for (const id of section.boxIds) used.add(id);
  }
  const proposals: ElementSuggestion[] = [];
  const propose = (boxIds: number[], type: string, text: string, reason: string, label?: DetectedLabel) => {
    const name = nameFor(text);
    if (!name || reserved.has(kebab(name))) return;
    if (label && (usedLabels.has(label.id) || labels.filter(l => nameFor(l.text) === name).length !== 1)) return;
    proposals.push({ element: { name, type, boxIds: [...boxIds], ...(capture && { capture }), labelIds: label ? [label.id] : [] }, reason });
  };
  const byId = new Map(boxes.map(box => [box.id, box]));
  const group = new Map(clusters.flatMap(c => c.boxIds.map(id => [id, c.boxIds] as const)));
  const captions = labels.filter(l => (l.confidence ?? 100) >= 70 && nameFor(l.text));
  for (const box of boxes) {
    const ids = group.get(box.id) ?? [box.id];
    if (ids[0] !== box.id || ids.some(id => used.has(id) || !byId.has(id))) continue;
    const members = ids.map(id => byId.get(id)!);
    const rect = unionRects(members);
    const { x, y, width, height } = rect;
    if (height < 18 || height > 64) continue;
    const aligned = captions.filter(l => Math.abs(l.y + l.height / 2 - y - height / 2) <= height / 3);
    if (ids.length === 1 && Math.abs(width - height) <= 3 && width <= 32) {
      const right = aligned.filter(l => l.x >= x + width && l.x - x - width <= height);
      if (right.length === 1) propose(ids, 'checkbox', right[0]!.text, 'Small square beside a caption on the right.', right[0]);
      continue;
    }
    if (ids.length === 1 && box.value && /^(save|cancel|submit|sign in|log in|search|close|continue|next|back|add|delete)$/i.test(box.value)
        && width >= 2 * height && width <= 6 * height) {
      propose(ids, 'button', box.value, 'Short action caption inside a compact box.');
      continue;
    }
    if (width < height * 3 || members.some(b => b.height < height * .8 || b.width < height)) continue;
    const left = aligned.filter(l => {
      const gap = x - l.x - l.width;
      return gap >= 0 && gap <= height * 4 && l.text.trim().endsWith(':');
    });
    if (left.length === 1) {
      propose(ids, 'field', left[0]!.text, ids.length > 1 ? 'Adjacent boxes share a caption on the left.' : 'Wide box aligned with a caption on the left.', left[0]);
    } else if (!left.length && !box.value) {
      const above = captions.filter(l => l.x >= x - 6 && l.x < x + width &&
        y >= l.y + l.height && y - l.y - l.height <= height / 2);
      // Multiple headings over a wide row are evidence of a table.
      if (above.length === 1 && Math.abs(above[0]!.x - x) <= 6) {
        propose(ids, 'field', above[0]!.text, 'Wide box with one left-aligned caption above.', above[0]);
      }
    }
  }
  // Decline ambiguous names instead of manufacturing numbered duplicates.
  return proposals.filter(p => proposals.filter(other => other.element.name === p.element.name).length === 1);
}
