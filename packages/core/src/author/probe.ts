import { confidenceFloor, competingScore } from '../visual-confidence.js';
import fs from 'node:fs/promises';
import { ensureCvReady, getCv, VisionUtil } from '../utils/vision.js';
import type { Rect } from '../types.js';
import { readScreenIndex, readTarget, resolveScreenDirectory, type Target } from './screen-evidence.js';

export interface ElementProbeMatch {
  bounds: Rect;
  confidence: number;
  variant?: string;
}

export interface ElementProbe {
  screen: string;
  element: string;
  status: 'likely match' | 'ambiguous' | 'insufficient evidence';
  candidates: ElementProbeMatch[];
  errors: string[];
}

function samePlacement(a: Rect, b: Rect): boolean {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const intersection = width * height;
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  // A tightly cropped variant can be fully inside the base appearance.
  return intersection === Math.min(areaA, areaB) || intersection / (areaA + areaB - intersection) >= 0.5;
}

/** Find the two strongest spatially separated peaks in one correlation map. */
function placements(frame: ReturnType<VisionUtil['loadImage']>, needle: ReturnType<VisionUtil['loadImage']>): ElementProbeMatch[] {
  const cv = getCv();
  const scores = new cv.Mat();
  const mask = new cv.Mat();
  try {
    cv.matchTemplate(frame, needle, scores, cv.TM_CCOEFF_NORMED, mask);
    const matches: ElementProbeMatch[] = [];
    for (let i = 0; i < 2; i++) {
      const { maxLoc, maxVal } = cv.minMaxLoc(scores);
      if (!Number.isFinite(maxVal) || maxVal <= 0) break;
      const { x, y } = maxLoc;
      const width = needle.cols;
      const height = needle.rows;
      matches.push({ bounds: { x, y, width, height }, confidence: maxVal });
      // Suppress nearby peaks for the same physical template occurrence.
      const radiusX = Math.floor(width / 2);
      const radiusY = Math.floor(height / 2);
      const left = Math.max(0, x - radiusX);
      const right = Math.min(scores.cols, x + radiusX + 1);
      for (let row = Math.max(0, y - radiusY); row < Math.min(scores.rows, y + radiusY + 1); row++) {
        scores.data32F.fill(-1, row * scores.cols + left, row * scores.cols + right);
      }
    }
    return matches;
  } finally {
    mask.delete();
    scores.delete();
  }
}

/** Inspect where the saved appearances of one named target match a PNG. */
export async function probeElement(options: {
  screenshot: string;
  storageRoot: string;
  screen: string;
  element: string;
}): Promise<ElementProbe> {
  const { screen, element } = options;
  const directory = await resolveScreenDirectory(options.storageRoot, screen);
  const rows = (await readScreenIndex(directory)).filter(row => (row as { name?: unknown } | null)?.name === element);
  if (rows.length !== 1) throw new Error(`Expected one target "${element}" in "${screen}", found ${rows.length}.`);
  const target = await readTarget(directory, rows[0]);
  const screenshot = await fs.readFile(options.screenshot);
  return { screen, element, ...await probeImage(screenshot, target) };
}

export async function probeImage(screenshot: Buffer, target: Target) {
  await ensureCvReady();
  const vision = new VisionUtil();
  const color = vision.loadImage(screenshot);
  let frame: ReturnType<VisionUtil['toGrayscale']>;
  try {
    frame = vision.toGrayscale(color);
    return probeTarget(vision, frame, target);
  } finally {
    frame?.delete();
    color.delete();
  }
}

export function probeTarget(
  vision: VisionUtil, frame: ReturnType<VisionUtil['toGrayscale']>,
  target: { templates: readonly Pick<Target['templates'][number], 'image' | 'variant'>[]; errors: readonly string[] },
  options?: { skipOversized?: boolean },
): Omit<ElementProbe, 'screen' | 'element'> {
  const errors = [...target.errors];
  const matches: ElementProbeMatch[] = [];
  for (const template of target.templates) {
    let image: ReturnType<VisionUtil['loadImage']>;
    let needle: ReturnType<VisionUtil['toGrayscale']>;
    try {
      image = vision.loadImage(template.image);
      needle = vision.toGrayscale(image);
      if (needle.cols > frame.cols || needle.rows > frame.rows) {
        if (!options?.skipOversized) errors.push('Template is larger than the capture.');
        continue;
      }
      if (needle.data.every((value: number) => value === needle.data[0])) {
        errors.push('A constant-color template cannot provide reliable evidence.');
        continue;
      }
      matches.push(...placements(frame, needle).map(match => ({
        ...match, ...(template.variant !== undefined && { variant: template.variant }),
      })));
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    } finally {
      needle?.delete();
      image?.delete();
    }
  }
  // Multiple appearances at one location are one candidate.
  const candidates: ElementProbeMatch[] = [];
  for (const match of matches.sort((a, b) => b.confidence - a.confidence)) {
    if (!candidates.some(candidate => samePlacement(candidate.bounds, match.bounds))) candidates.push(match);
    if (candidates.length === 2) break;
  }
  const [first, second] = candidates;
  const status = !first || first.confidence < confidenceFloor ? 'insufficient evidence'
    : second && competingScore(first.confidence, second.confidence)
      ? 'ambiguous' : errors.length ? 'insufficient evidence' : 'likely match';
  return { status, candidates, errors };
}
