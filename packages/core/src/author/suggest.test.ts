import { expect, it } from 'vitest';
import type { BoxesFile } from './detect.js';
import type { ObservationReport } from './observations.js';
import { suggestElements } from './suggest.js';

const field = { id: 1, x: 90, y: 50, width: 160, height: 28 };
const caption = { id: 2, x: 10, y: 56, width: 55, height: 14, text: 'Last Name:' };
const form = { width: 400, height: 240, boxes: [field], labels: [caption] };
const proposal = { name: 'lastName', type: 'field', boxIds: [1], labelIds: [2] };

it('returns independent editable first-pass elements without mutating Detect', () => {
  const source = structuredClone(form);
  const rows = suggestElements(source);
  expect(rows.map(r => r.element)).toEqual([proposal]);
  rows[0]!.element.name = 'surname';
  expect(source).toEqual(form);
  expect(suggestElements(source, { elements: [proposal] })).toEqual([]);
  expect(suggestElements(source, { elements: [{ ...proposal, boxIds: [3], name: 'last-name', labelIds: [] }] })).toEqual([]);
});

it('does not guess from a lone word, repeated label, weak OCR or a table row under two headings', () => {
  const other = { ...caption, id: 3, y: 156 };
  expect(suggestElements({ ...form, boxes: [] })).toEqual([]);
  expect(suggestElements({ ...form, labels: [caption, other] })).toEqual([]);
  expect(suggestElements({ ...form, labels: [{ ...caption, confidence: 30 }] })).toEqual([]);
  expect(suggestElements({ ...form, labels: [
    { ...caption, text: 'SKU', x: 90, y: 26 }, { ...other, text: 'Item', x: 160, y: 26 },
  ] })).toEqual([]);
});

it('keeps a segmented field together and skips partially assigned groups', () => {
  const group = { ...form, boxes: [{ ...field, width: 52 }, { ...field, id: 4, x: 148, width: 52 }],
    clusters: [{ boxIds: [1, 4] }] };
  const result = suggestElements(group);
  expect(result[0]?.element.boxIds).toEqual([1, 4]);
  expect(suggestElements(group, { elements: [{ name: 'prefix', boxIds: [4] }] })).toEqual([]);
  result[0]!.element.boxIds.push(5);
  expect(group.clusters[0]!.boxIds).toEqual([1, 4]);
});

it('requires a compact box for a button and a right-side caption for a checkbox', () => {
  const controls: BoxesFile = { ...form, boxes: [
    { ...field, width: 24, height: 24 }, { ...field, id: 4, y: 140, width: 98, value: 'Save' },
  ], labels: [{ ...caption, x: 121, text: 'Call me' }] };
  expect(suggestElements(controls).map(s => s.element)).toEqual([
    { name: 'callMe', type: 'checkbox', boxIds: [1], labelIds: [2] },
    { name: 'save', type: 'button', boxIds: [4], labelIds: [] },
  ]);
});

it('respects the ID namespace of each capture and existing capture mappings', () => {
  const login = { name: 'login', boxIds: [1] };
  const options = { capture: 'invalid' };
  expect(suggestElements(form, { elements: [login] }, options)[0]?.element).toEqual({ ...proposal, ...options });
  const mapped = { ...login, captureBoxIds: { invalid: [1] } };
  expect(suggestElements(form, { elements: [mapped] }, options)).toEqual([]);
});

it('keeps report observations read-only and declines conflicting captions', () => {
  const report: ObservationReport = {
    width: 400, height: 240, sha256: '', language: 'eng', sources: { detected: 'Detect', words: 'OCR' },
    clusters: [], crop: () => { throw new Error('no pixel reads needed'); },
    observations: [
      { id: 'b1', bounds: field, status: 'missing', words: [] },
      { id: 'l2', bounds: caption, detected: caption.text, status: 'read', words: [] },
    ],
  };
  expect(suggestElements(report)[0]?.element).toEqual(proposal);
  report.observations[1]!.status = 'conflict';
  expect(suggestElements(report)).toEqual([]);
});

it('reserves an explicit part outside its parent boxes only on its source capture', () => {
  const person = { name: 'person', boxIds: [10], parts: [{ name: 'surname', boxId: field.id }] };
  const pass = { elements: [person] };
  expect(suggestElements(form, pass)).toEqual([]);
  expect(suggestElements(form, pass, { capture: 'other' })[0]?.element.name).toBe('lastName');
});

it('reserves the generated filename of each section according to its membership', () => {
  const sections = [{ name: 'detailsSection', boxIds: [10] }];
  const elements = [{ name: 'member', section: 'detailsSection', boxIds: [10] }];
  const labeled = (text: string) => ({ ...form, labels: [{ ...caption, text }] });
  expect(suggestElements(labeled('Details:'), { sections, elements })).toEqual([]);
  expect(suggestElements(labeled('Details:'), { sections, elements: [] })).toHaveLength(1);
  const header = { sections: [{ name: 'header', boxIds: [10] }], elements: [] };
  expect(suggestElements(labeled('Section Header:'), header)).toEqual([]);
  expect(suggestElements(form, header)).toHaveLength(1);
});
