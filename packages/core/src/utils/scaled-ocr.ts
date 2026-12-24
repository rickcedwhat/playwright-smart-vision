import { PNG } from 'pngjs';
import { ensureCvReady, getCv, VisionUtil } from './vision.js';
import type { Rect } from '../types.js';
import type { OCRUtil } from './ocr.js';

// Turn light strokes on dark panels into dark strokes on white without
// inverting the dark-on-light text elsewhere on the same screenshot.
function normalizePolarity(gray: any) {
  const cv = getCv();
  const background = new cv.Mat();
  const strokes = new cv.Mat();
  // Estimate the local background over a neighborhood wider than a glyph stroke.
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(17, 17));
  try {
    cv.medianBlur(gray, background, 17);
    cv.morphologyEx(gray, strokes, cv.MORPH_TOPHAT, kernel);
    const pixels = gray.data;
    const base = background.data;
    const light = strokes.data;
    for (let i = 0; i < pixels.length; i++) {
      if (base[i] < 128) pixels[i] = 255 - light[i];
    }
  } finally {
    kernel.delete();
    strokes.delete();
    background.delete();
  }
}

/** Reuse Detect's 2× grayscale read, returning words in original screenshot pixels. */
export async function scaledWords(image: Buffer | PNG, roi: Rect, ocr: OCRUtil, canRead = () => true, polarity: 'original' | 'mixed' = 'original') {
  await ensureCvReady();
  if (!canRead()) return [];
  const cv = getCv();
  const vision = new VisionUtil();
  const scale = 2;
  const crop = new PNG({ width: roi.width, height: roi.height });
  PNG.bitblt(Buffer.isBuffer(image) ? PNG.sync.read(image) : image, crop, roi.x, roi.y, roi.width, roi.height, 0, 0);
  const color = cv.matFromImageData(crop);
  const gray = new cv.Mat();
  const scaled = new cv.Mat();
  let buffer: Buffer;
  try {
    cv.cvtColor(color, gray, cv.COLOR_RGBA2GRAY);
    if (polarity === 'mixed') normalizePolarity(gray);
    cv.resize(gray, scaled, new cv.Size(roi.width * scale, roi.height * scale), 0, 0, cv.INTER_CUBIC);
    buffer = vision.matToBuffer(scaled);
  } finally {
    scaled.delete();
    gray.delete();
    color.delete();
  }
  if (!canRead()) return [];
  const words = await ocr.extractPageWords(buffer);
  return words.map(word => ({
    ...word,
    x: word.x / scale + roi.x,
    y: word.y / scale + roi.y,
    width: word.width / scale,
    height: word.height / scale,
  }));
}
