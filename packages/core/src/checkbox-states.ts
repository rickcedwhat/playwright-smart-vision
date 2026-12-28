import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { scaledAssets } from './screen-scale.js';
import { safeTemplatePath } from './template-path.js';
import { ValueReadConfigurationError, type ElementConfig, type Rect } from './types.js';

export const usesCheckboxStates = Symbol('uses checkbox state images');

export interface CheckboxStates {
  checked: string;
  unchecked: string;
  indeterminate?: string;
}

type State = keyof CheckboxStates;
export interface CheckboxEvidence {
  decision: State | 'unreadable';
  reason?: string;
  observed: Buffer;
  references: { state: State; image: Buffer; error: number }[];
}

export function stateFiles(states: CheckboxStates): [State, string][] {
  if (!states?.checked || !states.unchecked ||
      Object.keys(states).some(key => !['checked', 'unchecked', 'indeterminate'].includes(key)) ||
      Object.values(states).some(file => typeof file !== 'string' || !file.trim())) {
    throw new ValueReadConfigurationError('checkboxStates requires checked and unchecked PNGs and optionally indeterminate.');
  }
  const files: [State, string][] = [['checked', states.checked], ['unchecked', states.unchecked]];
  if (states.indeterminate !== undefined) files.push(['indeterminate', states.indeterminate]);
  return files;
}

export function resolveCheckboxStates(directory: string, states: CheckboxStates): CheckboxStates {
  const resolved = { ...states };
  for (const [state, file] of stateFiles(states)) resolved[state] = safeTemplatePath(directory, file);
  return resolved;
}

export function isCheckboxRegion(box: Rect | undefined): box is Rect {
  return !!box && [box.x, box.y, box.width, box.height].every(Number.isSafeInteger) &&
    box.width > 0 && box.height > 0;
}

export function validateCheckbox(config: ElementConfig) {
  if (config.type !== 'checkbox' || !isCheckboxRegion(config.ocrRect) ||
      config.customMatcher || config.parts?.length || config.animated ||
      config.valueMask !== undefined || (config.templatePath && config.variants)) {
    throw new ValueReadConfigurationError(`Element "${config.name}": checkboxStates requires a template-backed checkbox with one integer ocrRect.`);
  }
  stateFiles(config.checkboxStates!);
}

// Compare RGB directly. Normalized correlation loses solid fills, and a
// percentage of equal pixels can hide a small tick on a large background.
function rgbError(actual: PNG, expected: PNG, scale: number) {
  // Upsampling a full frame blends the surrounding border into the crop,
  // whereas upsampling the isolated reference repeats its edge pixels.
  const inset = scale > 1 ? Math.ceil((scale - 1) / 2) : 0;
  let sum = 0, count = 0;
  for (let y = inset; y < actual.height - inset; y++) {
    for (let x = inset; x < actual.width - inset; x++) {
      const offset = (y * actual.width + x) * 4;
      for (let channel = offset; channel < offset + 3; channel++) {
        sum += (actual.data[channel]! - expected.data[channel]!) ** 2;
        count++;
      }
    }
  }
  if (!count) throw new Error('No interior pixels remain at this scale.');
  return Math.sqrt(sum / count);
}

export async function classifyCheckbox(config: ElementConfig, observed: Buffer): Promise<CheckboxEvidence> {
  const actual = PNG.sync.read(observed);
  const assets = scaledAssets(config);
  const references: CheckboxEvidence['references'] = [];
  for (const [state, file] of stateFiles(config.checkboxStates!)) {
    try {
      const bytes = await readFile(file);
      const image = assets?.checkboxImage(config, file, bytes, actual) ?? bytes;
      const expected = PNG.sync.read(image);
      if (expected.width !== actual.width || expected.height !== actual.height) {
        throw new Error(`Expected ${actual.width}×${actual.height} to match ocrRect, got ${expected.width}×${expected.height}.`);
      }
      references.push({ state, image, error: rgbError(actual, expected, assets?.scale ?? 1) });
    } catch (error) {
      throw new ValueReadConfigurationError(`Element "${config.name}" checkboxStates.${state} "${file}": ${String(error)}`, { cause: error });
    }
  }
  const ranked = [...references].sort((a, b) => a.error - b.error);
  const best = ranked[0]!, next = ranked[1]!;
  // Require both a close match and separation, even for low-contrast pairs.
  const reason = next.error - best.error < 2 ? 'ambiguous scores'
    : best.error > 6 || best.error > next.error / 3 ? 'weak match' : undefined;
  return { observed, references, decision: reason ? 'unreadable' : best.state, ...(reason && { reason }) };
}

export function checkboxSummary(read: CheckboxEvidence, anchor: Rect, region: Rect) {
  const scores = read.references.map(ref => ref.state + '=' + ref.error.toFixed(2)).join(', ');
  return `Checkbox ${read.decision}${read.reason ? ' (' + read.reason + ')' : ''}. RGB RMSE: ${scores}. Anchor ${JSON.stringify(anchor)}, region ${JSON.stringify(region)}.`;
}
