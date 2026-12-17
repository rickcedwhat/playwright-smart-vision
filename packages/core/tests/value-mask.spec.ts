import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { createOcrExtractor, ElementType } from '../src/index.js';
import { cleanupOCR } from '../src/utils/ocr.js';
import { scaleScreen } from '../src/screen-scale.js';
import { ensureCvReady, getCv, resizeReference, VisionUtil } from '../src/utils/vision.js';

test.beforeAll(async () => { await ensureCvReady(); });

test('ignores the entire value including its boundary, and follows the remaining detail', () => {
  const cv = getCv();
  const vision = new VisionUtil();
  const needle = new cv.Mat(24, 36, cv.CV_8UC1);
  const image = new cv.Mat(70, 120, cv.CV_8UC1);
  const rect = { x: 5, y: 10, width: 29, height: 13 };
  try {
    needle.data.fill(255);
    image.data.fill(255);
    // Data only within the hole cannot identify a field.
    const value = vision.extractROI(needle, rect);
    try { value.setTo(new cv.Scalar(0)); } finally { value.delete(); }
    expect(vision.matchOutsideValue(image, needle, rect)).toBeUndefined();
    for (const i of [74, 95, 118, 119, 143, 167, 216]) needle.data[i] = 0;
    const origin = { x: 70, y: 35 };
    const target = vision.extractROI(image, { ...origin, width: needle.cols, height: needle.rows });
    try {
      needle.copyTo(target);
      const other = vision.extractROI(target, rect);
      try { other.setTo(new cv.Scalar(255)); } finally { other.delete(); }
    } finally { target.delete(); }
    const match = vision.matchOutsideValue(image, needle, rect);
    expect(match?.location).toEqual(origin);
    expect(match?.confidence).toBeCloseTo(1, 4);
    image.data.fill(255);
    expect(vision.matchOutsideValue(image, needle, rect)?.confidence ?? 0).toBeLessThan(0.7);
  } finally {
    image.delete();
    needle.delete();
  }
});

const value = { x: 10, y: 6, width: 14, height: 12 };
function sample(ink: number, landmark = true) {
  const png = new PNG({ width: 32, height: 24 });
  png.data.fill(255);
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = 4 * (y * png.width + x);
      if (landmark && ((x === 2 && y >= 2 && y <= 7) || (y === 7 && x >= 2 && x <= 6))) {
        png.data.fill(128, i, i + 3);
      }
      if (x >= value.x && x < value.x + value.width && y >= value.y && y < value.y + value.height && y % 2 === 0) {
        png.data.fill(ink, i, i + 3);
      }
    }
  }
  return PNG.sync.write(png);
}

test('an accepted hint outranks an exact masked match in either order', async ({}, info) => {
  const hint = info.outputPath('hint.png');
  const plain = info.outputPath('plain.png');
  const screenshot = info.outputPath('screen.png');
  writeFileSync(hint, sample(0));
  writeFileSync(plain, sample(255));
  writeFileSync(screenshot, sample(30));
  const extractor = await createOcrExtractor();
  try {
    await extractor.loadForms(plain, screenshot);
    for (const templatePath of [[plain, hint], [hint, plain]]) {
      const result = await extractor.extractElements([{
        name: 'name', type: ElementType.FIELD, templatePath, ocrSource: 'live',
        ocrRect: value, valueMask: { placeholder: 'hint.png' },
      }]);
      const field = result.elements[0]!;
      expect(field.appearance?.matched?.file).toBe(hint);
      expect(field.appearance?.matched?.confidence).toBeLessThan(1);
      expect(field.isEmpty).toBe(true);
      expect(field.value).toBe('');
    }
  } finally { extractor.cleanup(); await cleanupOCR(); }
});

test('interpolated value edges never contribute to the scaled landmark', async ({}, info) => {
  const templatePath = info.outputPath('field.png');
  writeFileSync(templatePath, sample(0));
  const extractor = await createOcrExtractor();
  try {
    for (const scale of [0.75, 1, 1.25, 1.6, 2.5]) {
      const config = scaleScreen({
        name: 'profile', blankScreenPath: templatePath, elementConfigs: [{
          name: 'name', type: ElementType.FIELD, templatePath,
          ocrSource: 'live', ocrRect: value, valueMask: true,
        }],
      }, resizeReference, scale).elementConfigs[0]!;
      const shot = info.outputPath('clear-' + scale + '.png');
      writeFileSync(shot, resizeReference(sample(255), scale, shot));
      const match = await extractor.locateOnScreenshot(shot, config);
      expect(match.confidence, String(scale)).toBeCloseTo(1, 4);
      expect(match.ocrLocation).toEqual(config.ocrRect);
      writeFileSync(shot, resizeReference(sample(0, false), scale, shot));
      expect((await extractor.locateOnScreenshot(shot, config)).confidence).toBeLessThan(0.7);
    }
  } finally { extractor.cleanup(); await cleanupOCR(); }
});
