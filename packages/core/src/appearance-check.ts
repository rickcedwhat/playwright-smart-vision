import type { ScaledAssets } from './screen-scale.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { ElementResult } from './types.js';
import type { ScreenConfig } from './screen-config.js';
import { appearanceSummary } from './template-evidence.js';

export const appearanceFrame = Symbol('appearanceFrame');
export type AppearanceFrame = { result: ElementResult; image: Buffer; references?: ScaledAssets | undefined };

export interface AppearanceCheck {
  error?: string;
  expected?: Buffer;
  actual?: Buffer;
}

export function assertAppearanceName(name: string) {
  if (typeof name !== 'string' || !name.trim() || /[/\\]/.test(name)) {
    throw new TypeError('Use an appearance name or PNG filename without a directory.');
  }
}

// loading.modern.png → modern. A filename always means an exact basename.
function selects(file: string, name: string) {
  const basename = path.basename(file);
  if (/\.png$/i.test(name)) return basename === name;
  return basename.replace(/\.png$/i, '').split('.').at(-1) === name;
}

export function themeTargets(screen: ScreenConfig, theme: string) {
  const group = screen.themes && Object.hasOwn(screen.themes, theme) && screen.themes[theme];
  if (!theme.trim() || !group || typeof group !== 'object' || Array.isArray(group) || !Object.keys(group).length) {
    throw new Error(`Theme "${theme}" requires at least one configured landmark.`);
  }
  return Object.entries(group).map(([name, appearance]) => {
    assertAppearanceName(appearance);
    const elements = screen.elementConfigs.filter(element => element.name === name);
    const config = elements[0];
    if (elements.length !== 1 || !config || config.customMatcher) {
      throw new Error(`Theme "${theme}" needs a unique template-backed element "${name}".`);
    }
    const files = config.templatePath ? [config.templatePath].flat()
      : Object.values(config.variants ?? {}).flatMap(value => [value.template].flat());
    if (files.filter(file => selects(file, appearance)).length !== 1) {
      throw new Error(`Theme "${theme}" needs a unique appearance "${appearance}" for "${name}".`);
    }
    return { config, appearance };
  });
}

export function matchedCrop({ result, image }: AppearanceFrame, decoded?: ReturnType<typeof PNG.sync.read>) {
  const { location } = result;
  const frame = decoded ?? PNG.sync.read(image);
  const { x, y, width, height } = location;
  if (![x, y, width, height].every(Number.isInteger) || width <= 0 || height <= 0 ||
      x < 0 || y < 0 || x + width > frame.width || y + height > frame.height) {
    return undefined;
  }
  const actual = new PNG({ width, height });
  PNG.bitblt(frame, actual, x, y, width, height, 0, 0);
  return actual;
}

/** Verify the located crop, never search for a better color match elsewhere. */
export function checkAppearance({ result, image, references }: AppearanceFrame, filename: string, decoded?: ReturnType<typeof PNG.sync.read>): AppearanceCheck {
  const { appearance, name } = result;
  const prefix = `Element "${name}" expected appearance "${filename}".`;
  if (!appearance) return { error: prefix + ' No template evidence.' };
  const choices = appearance.candidates.filter(candidate => selects(candidate.file, filename));
  if (choices.length !== 1) {
    throw new Error(prefix + (choices.length ? ' Use a unique template filename.' : ' No configured template has this filename.'));
  }
  const choice = choices[0]!;
  const bytes = readFileSync(choice.file);
  const reference = PNG.sync.read(references?.image(choice.file, bytes) ?? bytes);
  // Attach only the decoded image, never ancillary chunks from the source file.
  const expected = () => PNG.sync.write(reference);
  const matched = appearance.matched;
  if (!matched || result.variantRejection || result.valueState === 'unavailable') {
    const reason = result.variantRejection ?? result.unavailableReason ?? '';
    return { expected: expected(), error: `${prefix} ${reason} ${appearanceSummary(result)}` };
  }

  const actual = matchedCrop({ result, image }, decoded);
  if (!actual) return { expected: expected(), error: prefix + ' Matched bounds are outside the screenshot.' };
  const { width, height } = actual;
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
