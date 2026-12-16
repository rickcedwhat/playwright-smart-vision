import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { ElementResult } from './types.js';
import { appearanceSummary } from './template-evidence.js';

export const appearanceFrame = Symbol('appearanceFrame');
export type AppearanceFrame = { result: ElementResult; image: Buffer };

export interface AppearanceCheck {
  error?: string;
  expected?: Buffer;
  actual?: Buffer;
}

/** Verify the located crop, never search for a better color match elsewhere. */
export function checkAppearance({ result, image }: AppearanceFrame, filename: string): AppearanceCheck {
  const { appearance, location, name } = result;
  const prefix = `Element "${name}" expected appearance "${filename}".`;
  if (!appearance) return { error: prefix + ' No template evidence.' };
  const choices = appearance.candidates.filter(candidate => path.basename(candidate.file) === filename);
  if (choices.length !== 1) {
    throw new Error(prefix + (choices.length ? ' Use a unique template filename.' : ' No configured template has this filename.'));
  }
  const choice = choices[0]!;
  const reference = PNG.sync.read(readFileSync(choice.file));
  // Attach only the decoded image, never ancillary chunks from the source file.
  const expected = () => PNG.sync.write(reference);
  const matched = appearance.matched;
  if (!matched || result.variantRejection || result.valueState === 'unavailable') {
    const reason = result.variantRejection ?? result.unavailableReason ?? '';
    return { expected: expected(), error: `${prefix} ${reason} ${appearanceSummary(result)}` };
  }

  const frame = PNG.sync.read(image);
  const { x, y, width, height } = location;
  if (![x, y, width, height].every(Number.isInteger) || width <= 0 || height <= 0 ||
      x < 0 || y < 0 || x + width > frame.width || y + height > frame.height) {
    return { expected: expected(), error: prefix + ' Matched bounds are outside the screenshot.' };
  }
  const actual = new PNG({ width, height });
  PNG.bitblt(frame, actual, x, y, width, height, 0, 0);
  const fail = (reason: string) => ({
    expected: expected(), actual: PNG.sync.write(actual), error: `${prefix} ${reason} ${appearanceSummary(result)}`,
  });
  if (choice.variant !== matched.variant) return fail('Different variant.');
  if (width !== reference.width || height !== reference.height) {
    return fail(`Expected ${reference.width}×${reference.height}, found ${width}×${height}.`);
  }
  // Use the same eight-level allowance as value checks, independently per RGB channel.
  let differences = 0;
  for (let offset = 0; offset < actual.data.length; offset += 4) {
    for (let channel = offset; channel < offset + 3; channel++) {
      if (Math.abs(actual.data[channel]! - reference.data[channel]!) > 8) {
        differences++;
        break;
      }
    }
  }
  return differences ? fail(`${differences} of ${width * height} pixels differ in RGB.`) : {};
}
