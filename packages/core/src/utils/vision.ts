// @ts-ignore - @techstark/opencv-js doesn't have complete type definitions
import cvModule from '@techstark/opencv-js';
import { VISIBLE_CONFIDENCE } from '../visual-confidence.js';
import { PNG } from 'pngjs';
import { ValueReadConfigurationError } from '../types.js';

// The opencv-js package exports a Promise (WASM init), not the API directly.
// cv is set once ensureCvReady() resolves.
let cv: any = null;
let _cvInit: Promise<void> | null = null;

async function loadCv(): Promise<any> {
  let loaded: any = cvModule;
  // Avoid Promise.resolve(module) — a module namespace with a `then` is not a Promise
  // and throws "incompatible receiver" under Vitest.
  if (loaded instanceof Promise) {
    loaded = await loaded;
  }
  if (loaded?.Mat) return loaded;
  if (loaded?.default instanceof Promise) {
    loaded = await loaded.default;
  } else if (loaded?.default) {
    loaded = loaded.default;
  }
  return loaded;
}

export function getCv(): any {
  if (!cv) {
    throw new Error('OpenCV is not ready — await ensureCvReady() first');
  }
  return cv;
}

/** Await this before constructing a VisionUtil or calling any cv API. */
export async function ensureCvReady(): Promise<void> {
  if (cv) return;
  if (!_cvInit) {
    _cvInit = loadCv().then((resolved) => {
      cv = resolved;
    });
  }
  await _cvInit;
}
import pixelmatch from 'pixelmatch';

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function samePlacement(a: Rect, b: Rect): boolean {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const intersection = width * height;
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  // A tightly cropped variant can be fully inside the base appearance.
  return intersection === Math.min(areaA, areaB) || intersection / (areaA + areaB - intersection) >= 0.5;
}

// Reuse the correlation map. Ignore nearby responses to the same occurrence.
function nextPeak(scores: any, rect: Rect) {
  const { x, y, width, height } = rect;
  const rx = Math.floor(width / 2);
  const ry = Math.floor(height / 2);
  const left = Math.max(0, x - rx);
  const right = Math.min(scores.cols, x + rx + 1);
  const values = scores.data32F;
  for (let row = Math.max(0, y - ry); row < Math.min(scores.rows, y + ry + 1); row++) {
    values.fill(-1, row * scores.cols + left, row * scores.cols + right);
  }
  const { maxLoc, maxVal } = cv.minMaxLoc(scores);
  if (Number.isFinite(maxVal) && maxVal > 0) {
    return { confidence: Math.min(1, maxVal), rect: { x: maxLoc.x, y: maxLoc.y, width, height } };
  }
}

// Text landmarks and offline probes only need the runner-up. Named actions
// also compare live crops, so a weak lookalike cannot end the search.
type PeakSearch = boolean | 'placements';
function withPeaks(scores: any, match: MatchResult, search: PeakSearch): MatchResult {
  if (!search) return match;
  if (search === true) {
    const second = nextPeak(scores, match.rect);
    if (second) match.second = second;
    return match;
  }
  if (match.confidence < VISIBLE_CONFIDENCE) return match;
  const others: NonNullable<MatchResult['others']> = [];
  let previous = match.rect;
  // Bound repeated full-map scans for tiny or repetitive templates.
  while (true) {
    const peak = nextPeak(scores, previous);
    if (!peak || peak.confidence < VISIBLE_CONFIDENCE) break;
    if (others.length === 63) {
      match.incomplete = true;
      break;
    }
    others.push(peak);
    previous = peak.rect;
  }
  match.others = others;
  return match;
}

export interface MatchResult {
  others?: { rect: Rect; confidence: number }[];
  incomplete?: boolean;
  second?: { rect: Rect; confidence: number };
  location: Point;
  confidence: number;
  rect: Rect;
}

/**
 * Computer vision utilities for image processing, template matching, and alignment
 */
export class VisionUtil {
  /**
   * Load an image from a buffer into an OpenCV Mat
   */
  loadImage(buffer: Buffer): any {
    const png = PNG.sync.read(buffer);
    const mat = new cv.Mat(png.height, png.width, cv.CV_8UC4);
    mat.data.set(png.data);
    return mat;
  }

  /**
   * Convert a colored image to grayscale
   */
  toGrayscale(image: any): any {
    const gray = new cv.Mat();
    cv.cvtColor(image, gray, cv.COLOR_RGBA2GRAY);
    return gray;
  }

  /**
   * Perform template matching to find a template image within a larger image
   * Returns the best match location and confidence
   */
  matchTemplate(
    source: any,
    template: any,
    method: number = cv.TM_CCOEFF_NORMED,
    findSecond: PeakSearch = false,
  ): MatchResult {
    const result = new cv.Mat();
    const mask = new cv.Mat();
    
    try {
      cv.matchTemplate(source, template, result, method, mask);
      const { maxLoc, maxVal } = cv.minMaxLoc(result);
      const match = {
        location: { x: maxLoc.x, y: maxLoc.y },
        confidence: maxVal,
        rect: { x: maxLoc.x, y: maxLoc.y, width: template.cols, height: template.rows },
      };
      return withPeaks(result, match, findSecond);
    } finally {
      result.delete();
      mask.delete();
    }
  }

  /** Recheck two live peaks without searching the screen again. A small blur
   * tolerates subpixel text rendering at different horizontal positions. */
  placementSimilarity(image: any, a: Rect, b: Rect, value?: Rect): number | undefined {
    if (a.width !== b.width || a.height !== b.height) return;
    const first = this.extractROI(image, a);
    const second = this.extractROI(image, b);
    const left = new cv.Mat();
    const right = new cv.Mat();
    try {
      if (value && value.x >= 0 && value.y >= 0 && value.width > 0 && value.height > 0 &&
          value.x + value.width <= a.width && value.y + value.height <= a.height &&
          [value.x, value.y, value.width, value.height].every(Number.isInteger)) {
        return this.matchOutsideValue(first, second, value)?.confidence;
      }
      const kernel = new cv.Size(3, 3);
      cv.GaussianBlur(first, left, kernel, 0);
      cv.GaussianBlur(second, right, kernel, 0);
      // Normalized correlation returns 1 for a constant needle.
      const { minVal, maxVal } = cv.minMaxLoc(right);
      if (minVal === maxVal) return;
      return this.matchTemplate(left, right).confidence;
    } finally {
      first.delete();
      second.delete();
      left.delete();
      right.delete();
    }
  }

  /** Match detail outside a changing field value. A common rectangular outline
   * can overwhelm the label in grayscale, even with the value masked out. */
  matchOutsideValue(source: any, template: any, rect: Rect, findSecond: PeakSearch = false): MatchResult | undefined {
    const width = template.cols;
    const height = template.rows;
    const mask = new cv.Mat(height, width, cv.CV_8UC1);
    const scores = new cv.Mat();
    const image = new cv.Mat();
    const needle = new cv.Mat();
    // A mixed derivative keeps letter strokes and corners but cancels long
    // horizontal/vertical runs. Each sample reads a 2x2 patch to its lower right.
    const kernel = cv.matFromArray(2, 2, cv.CV_32F, [1, -1, -1, 1]);
    try {
      const anchor = new cv.Point(0, 0);
      cv.filter2D(template, needle, cv.CV_32F, kernel, anchor);
      // Exclude every patch touching the value or crossing the template edge.
      const bits = mask.data;
      bits.fill(0);
      for (let y = 0; y < height - 1; y++) {
        const row = y * width;
        bits.fill(255, row, row + width - 1);
        if (y + 1 >= rect.y && y < rect.y + rect.height) {
          bits.fill(0, row + Math.max(0, rect.x - 1), row + rect.x + rect.width);
        }
      }
      if (!cv.norm(needle, cv.NORM_L2, mask)) return undefined;
      cv.filter2D(source, image, cv.CV_32F, kernel, anchor);
      cv.matchTemplate(image, needle, scores, cv.TM_CCORR_NORMED, mask);
      // Uniform windows can produce infinities and NaN. minMaxLoc would
      // let an invalid score displace a genuine match elsewhere.
      let best = -1;
      let confidence = -Infinity;
      const values = scores.data32F;
      for (let i = 0; i < values.length; i++) {
        const score = values[i];
        // Allow small floating point overshoot for perfect matches.
        if (!(score >= -1.001 && score <= 1.001)) {
          if (findSecond) values[i] = -1;
          continue;
        }
        if (score > confidence) {
          best = i;
          confidence = score;
        }
      }
      if (best < 0) return undefined;
      const location = { x: best % scores.cols, y: Math.floor(best / scores.cols) };
      const match = { location, confidence: Math.min(1, confidence),
        rect: { ...location, width: template.cols, height: template.rows } };
      return withPeaks(scores, match, findSecond);
    } finally {
      kernel.delete();
      needle.delete();
      image.delete();
      scores.delete();
      mask.delete();
    }
  }

  /**
   * Extract a region of interest (ROI) from an image
   */
  extractROI(image: any, rect: Rect): any {
    const roi = new cv.Rect(rect.x, rect.y, rect.width, rect.height);
    return image.roi(roi);
  }

  /**
   * Compare two images and count the number of different pixels
   * Returns the count and whether they're considered different
   */
  compareRegions(
    image1: any,
    image2: any,
    threshold = 80,
    minDiffPixels = 10
  ): { different: boolean; diffPixelCount: number; diffPercentage: number } {
    if (image1.rows !== image2.rows || image1.cols !== image2.cols) {
      return {
        different: true,
        diffPixelCount: -1,
        diffPercentage: 100,
      };
    }

    const diff = new cv.Mat();
    cv.absdiff(image1, image2, diff);
    
    cv.threshold(diff, diff, threshold, 255, cv.THRESH_BINARY);
    
    const diffPixelCount = cv.countNonZero(diff);
    const totalPixels = image1.rows * image1.cols;
    const diffPercentage = (diffPixelCount / totalPixels) * 100;
    
    diff.delete();
    
    return {
      different: diffPixelCount > minDiffPixels,
      diffPixelCount,
      diffPercentage,
    };
  }

  /**
   * Create a difference image highlighting where two images differ
   */
  createDiffImage(image1: any, image2: any, threshold = 80): any {
    const diff = new cv.Mat();
    cv.absdiff(image1, image2, diff);
    cv.threshold(diff, diff, threshold, 255, cv.THRESH_BINARY);
    return diff;
  }

  /**
   * Keep filled-form pixels that changed vs blank; paint unchanged pixels white.
   * Labels and box borders drop out so OCR reads only typed values.
   */
  isolateChangedForOcr(filled: any, blank: any, threshold = 50): any {
    if (filled.rows !== blank.rows || filled.cols !== blank.cols) {
      return filled.clone();
    }
    const diff = new cv.Mat();
    cv.absdiff(filled, blank, diff);
    const mask = new cv.Mat();
    cv.threshold(diff, mask, threshold, 255, cv.THRESH_BINARY);
    diff.delete();
    // White background; copy filled pixels only where they differ from blank.
    const white = new cv.Mat(filled.rows, filled.cols, filled.type(), new cv.Scalar(255, 255, 255, 255));
    filled.copyTo(white, mask);
    mask.delete();
    return white;
  }

  /**
   * Count pixels darker than `limit` (after converting color crops to gray).
   */
  countDarkPixels(image: any, limit = 200): number {
    let gray = image;
    let allocatedGray = false;
    if (image.channels() > 1) {
      gray = this.toGrayscale(image);
      allocatedGray = true;
    }
    let dark = 0;
    // Screenshot regions are Mat views with the parent image's row stride.
    for (let y = 0; y < gray.rows; y++) {
      const row = gray.ucharPtr(y);
      for (let x = 0; x < gray.cols; x++) {
        if (row[x] < limit) dark += 1;
      }
    }
    if (allocatedGray) gray.delete();
    return dark;
  }

  hasEnoughInk(image: any, minPixels = 8): boolean {
    return this.countDarkPixels(image) >= minPixels;
  }

  /**
   * Whether a checkbox crop looks checked.
   * Ignores the box border (inset) and looks for ink in the interior, so an
   * empty box is unchecked without a second template or a blank-screenshot match.
   */
  checkboxChecked(
    image: any,
    options: { inset?: number; darkLimit?: number; minInk?: number } = {},
  ): boolean {
    const inset = options.inset ?? 2;
    const darkLimit = options.darkLimit ?? 180;
    const minInk = options.minInk ?? 6;
    const padX = Math.min(inset, Math.max(0, Math.floor(image.cols / 4)));
    const padY = Math.min(inset, Math.max(0, Math.floor(image.rows / 4)));
    const width = image.cols - padX * 2;
    const height = image.rows - padY * 2;
    if (width < 2 || height < 2) {
      return this.countDarkPixels(image, darkLimit) >= minInk;
    }
    const inner = this.extractROI(image, { x: padX, y: padY, width, height });
    const dark = this.countDarkPixels(inner, darkLimit);
    inner.delete();
    return dark >= minInk;
  }

  ocrPrepOptions(
    image: any,
    options: { charset?: string; scale?: number } = {},
  ): { scale: number; threshold?: number } {
    const rows = image.rows ?? 0;
    // Fixed 200 on short crops turns @ into C. Otsu at 3× keeps the ring.
    let scale = 3;
    let threshold: number | undefined;
    if (options.charset?.includes('@')) {
      scale = 3;
    } else if (rows <= 24) {
      scale = 3;
      threshold = 200;
    }
    if (options.scale && options.scale >= 2 && options.scale <= 8) scale = options.scale;
    return threshold == null ? { scale } : { scale, threshold };
  }

  /**
   * Upscale, pad, and binarize a crop so Tesseract can read 18px UI text.
   * Short crops use a fixed threshold — Otsu on tiny digits fattens 0 into 8.
   */
  prepareForOcr(image: any, scale?: number, options: { threshold?: number; charset?: string } = {}): any {
    let gray = image;
    let allocatedGray = false;
    if (image.channels() > 1) {
      gray = this.toGrayscale(image);
      allocatedGray = true;
    }

    const auto = this.ocrPrepOptions(gray, options);
    const usedScale = scale ?? auto.scale;
    const threshold = options.threshold ?? auto.threshold;

    const scaled = new cv.Mat();
    cv.resize(
      gray,
      scaled,
      new cv.Size(Math.max(1, gray.cols * usedScale), Math.max(1, gray.rows * usedScale)),
      0,
      0,
      cv.INTER_CUBIC,
    );
    if (allocatedGray) gray.delete();

    const padded = new cv.Mat();
    cv.copyMakeBorder(scaled, padded, 8, 8, 8, 8, cv.BORDER_CONSTANT, new cv.Scalar(255, 255, 255, 255));
    scaled.delete();

    const binary = new cv.Mat();
    if (typeof threshold === 'number') {
      cv.threshold(padded, binary, threshold, 255, cv.THRESH_BINARY);
    } else {
      cv.threshold(padded, binary, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
    }
    padded.delete();
    return binary;
  }

  /**
   * Draw labeled rectangles on a clone of the screenshot (RGBA or gray).
   */
  annotateRects(
    image: any,
    boxes: Array<{
      rect: Rect;
      label?: string;
      color?: [number, number, number, number];
    }>,
  ): any {
    const out = image.clone();
    for (const box of boxes) {
      if (!box.rect.width || !box.rect.height) continue;
      const [r, g, b, a] = box.color ?? [75, 200, 120, 255];
      const color = new cv.Scalar(r, g, b, a);
      cv.rectangle(
        out,
        new cv.Point(Math.round(box.rect.x), Math.round(box.rect.y)),
        new cv.Point(
          Math.round(box.rect.x + box.rect.width),
          Math.round(box.rect.y + box.rect.height),
        ),
        color,
        2,
      );
      if (!box.label) continue;
      cv.putText(
        out,
        box.label,
        new cv.Point(Math.round(box.rect.x) + 2, Math.max(14, Math.round(box.rect.y) - 4)),
        cv.FONT_HERSHEY_SIMPLEX,
        0.45,
        color,
        1,
      );
    }
    return out;
  }

  /**
   * Align two images using feature detection and homography
   * This corrects for rotation, skew, and perspective differences
   */
  alignImages(filledForm: any, blankForm: any): any {
    if (filledForm.rows === blankForm.rows && filledForm.cols === blankForm.cols) {
      return filledForm.clone();
    }

    if (typeof cv.SIFT !== 'function') {
      throw new Error(
        'Filled and blank screenshots differ in size, and this OpenCV build cannot align them. Capture both at the same resolution.',
      );
    }

    // Detect SIFT features
    const sift = new cv.SIFT();
    
    const filledKeypoints = new cv.KeyPointVector();
    const filledDescriptors = new cv.Mat();
    sift.detectAndCompute(filledForm, new cv.Mat(), filledKeypoints, filledDescriptors);
    
    const blankKeypoints = new cv.KeyPointVector();
    const blankDescriptors = new cv.Mat();
    sift.detectAndCompute(blankForm, new cv.Mat(), blankKeypoints, blankDescriptors);
    
    // Match features using FLANN-based matcher
    const matcher = new cv.BFMatcher(cv.NORM_L2, false);
    const matches = new cv.DMatchVectorVector();
    matcher.knnMatch(filledDescriptors, blankDescriptors, matches, 2);
    
    // Filter matches using Lowe's ratio test
    const goodMatches: any[] = [];
    const ratioThresh = 0.7;
    
    for (let i = 0; i < matches.size(); i++) {
      const match = matches.get(i);
      if (match.size() >= 2) {
        const m1 = match.get(0);
        const m2 = match.get(1);
        if (m1.distance < ratioThresh * m2.distance) {
          goodMatches.push(m1);
        }
      }
    }
    
    // Extract point correspondences
    const filledPoints: number[] = [];
    const blankPoints: number[] = [];
    
    for (const match of goodMatches) {
      const filledPt = filledKeypoints.get(match.queryIdx).pt;
      const blankPt = blankKeypoints.get(match.trainIdx).pt;
      filledPoints.push(filledPt.x, filledPt.y);
      blankPoints.push(blankPt.x, blankPt.y);
    }
    
    // Find homography
    const filledMat = cv.matFromArray(
      goodMatches.length,
      1,
      cv.CV_32FC2,
      filledPoints
    );
    const blankMat = cv.matFromArray(
      goodMatches.length,
      1,
      cv.CV_32FC2,
      blankPoints
    );
    
    const homography = cv.findHomography(filledMat, blankMat, cv.RANSAC, 5.0);
    
    // Warp the filled form to align with blank
    const aligned = new cv.Mat();
    cv.warpPerspective(
      filledForm,
      aligned,
      homography,
      new cv.Size(blankForm.cols, blankForm.rows)
    );
    
    // Clean up
    filledKeypoints.delete();
    filledDescriptors.delete();
    blankKeypoints.delete();
    blankDescriptors.delete();
    matches.delete();
    filledMat.delete();
    blankMat.delete();
    homography.delete();
    
    return aligned;
  }

  /**
   * Convert a cv.Mat to a PNG buffer
   */
  matToBuffer(mat: any): Buffer {
    // An ROI can retain the parent image's stride even after clone().
    if (!mat.isContinuous()) {
      const contiguous = new cv.Mat();
      try {
        mat.copyTo(contiguous);
        return this.matToBuffer(contiguous);
      } finally {
        contiguous.delete();
      }
    }
    const width = mat.cols;
    const height = mat.rows;
    const png = new PNG({ width, height });
    const src = mat.data as Uint8Array;
    const pixels = width * height;

    if (src.length >= pixels * 4) {
      png.data.set(src.subarray(0, pixels * 4));
    } else if (src.length >= pixels * 3) {
      for (let i = 0; i < pixels; i++) {
        png.data[i * 4] = src[i * 3] ?? 0;
        png.data[i * 4 + 1] = src[i * 3 + 1] ?? 0;
        png.data[i * 4 + 2] = src[i * 3 + 2] ?? 0;
        png.data[i * 4 + 3] = 255;
      }
    } else {
      for (let i = 0; i < pixels; i++) {
        const value = src[i] ?? 0;
        png.data[i * 4] = value;
        png.data[i * 4 + 1] = value;
        png.data[i * 4 + 2] = value;
        png.data[i * 4 + 3] = 255;
      }
    }

    return PNG.sync.write(png);
  }

  /**
   * Use pixelmatch for fast pixel-level comparison
   * Returns the number of mismatched pixels
   */
  pixelMatch(
    img1: Buffer,
    img2: Buffer,
    options: {
      threshold?: number;
      includeAA?: boolean;
    } = {}
  ): { mismatchedPixels: number; diffBuffer: Buffer | null } {
    const png1 = PNG.sync.read(img1);
    const png2 = PNG.sync.read(img2);
    
    if (png1.width !== png2.width || png1.height !== png2.height) {
      throw new Error('Images must have the same dimensions');
    }
    
    const diff = new PNG({ width: png1.width, height: png1.height });
    
    const mismatchedPixels = pixelmatch(
      png1.data,
      png2.data,
      diff.data,
      png1.width,
      png1.height,
      {
        threshold: options.threshold ?? 0.1,
        includeAA: options.includeAA ?? false,
      }
    );
    
    return {
      mismatchedPixels,
      diffBuffer: PNG.sync.write(diff),
    };
  }
}

/** Resize authored RGBA pixels, preserving the original image on disk. */
export function resizeReference(original: Buffer, scale: number, file: string, size?: Pick<Rect, 'width' | 'height'>): Buffer {
  const cv = getCv();
  const vision = new VisionUtil();
  const input = vision.loadImage(original);
  try {
    const width = size?.width ?? Math.round(input.cols * scale);
    const height = size?.height ?? Math.round(input.rows * scale);
    // Limit a single expanded RGBA reference to 64 MiB before allocating in WASM.
    if (![width, height].every(d => Number.isSafeInteger(d) && d > 0) || width * height > 16 * 1024 * 1024) {
      throw new ValueReadConfigurationError(`Invalid scaled size ${width} × ${height} for "${file}" at scale ${scale}.`);
    }
    const output = new cv.Mat();
    try {
      cv.resize(input, output, new cv.Size(width, height), 0, 0, cv.INTER_LINEAR);
      return vision.matToBuffer(output);
    } finally { output.delete(); }
  } finally { input.delete(); }
}
