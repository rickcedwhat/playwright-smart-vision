import { expect, test } from '@playwright/test';
import { ensureCvReady, getCv, VisionUtil } from '../src/utils/vision.js';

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
