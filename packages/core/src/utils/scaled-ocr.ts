import { PNG } from 'pngjs';
import { ensureCvReady, getCv, VisionUtil } from './vision.js';
import type { Rect } from '../types.js';
import type { OCRUtil } from './ocr.js';

/** Reuse Detect's 2× grayscale read, returning words in original screenshot pixels. */
export async function scaledWords(image: Buffer | PNG, roi: Rect, ocr: OCRUtil, canRead = () => true) {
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
