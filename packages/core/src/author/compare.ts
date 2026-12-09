import fs from 'node:fs/promises';
import path from 'node:path';
import type { Rect } from '../types.js';
import { ensureCvReady, VisionUtil } from '../utils/vision.js';
import { probeTarget, type ElementProbeMatch } from './probe.js';
import { readLibraryFile, readScreenIndex, readTarget, resolveScreenDirectory, type Target } from './screen-evidence.js';

export interface ScreenComparisonTarget {
  name: string;
  status: 'matched' | 'matched with unknown origin' | 'moved' | 'unmatched' | 'layout mismatch' | 'ambiguous' | 'unavailable';
  referenceBounds?: Rect;
  /** Capture region to display for review. Its presence does not establish a match. */
  reviewBounds?: Rect;
  templates: Array<{ path: string; variant?: string }>;
  candidates: ElementProbeMatch[];
  errors: string[];
}

export interface ScreenVisualComparison {
  screen: string;
  /** Translation supported by a majority of distinct, unambiguous matches. */
  translation?: { x: number; y: number; anchors: string[] };
  targets: ScreenComparisonTarget[];
}

const layoutTolerance = 8;
const movementTolerance = 4;

type Anchor = { name: string; identity: string; x: number; y: number };
function inferTranslation(anchors: Anchor[]): ScreenVisualComparison['translation'] {
  const counts = new Map<string, number>();
  for (const anchor of anchors) counts.set(anchor.identity, (counts.get(anchor.identity) ?? 0) + 1);
  const distinct = anchors.filter(anchor => counts.get(anchor.identity) === 1);
  const groups = distinct.map(anchor => ({
    anchor,
    support: distinct.filter(other =>
      Math.abs(other.x - anchor.x) <= layoutTolerance && Math.abs(other.y - anchor.y) <= layoutTolerance),
  })).sort((a, b) => b.support.length - a.support.length || a.anchor.x - b.anchor.x || a.anchor.y - b.anchor.y);
  const best = groups[0];
  if (!best || best.support.length < 2 || best.support.length <= distinct.length / 2) return;
  if (groups.some(group => group.support.length === best.support.length &&
      (Math.abs(group.anchor.x - best.anchor.x) > movementTolerance ||
       Math.abs(group.anchor.y - best.anchor.y) > movementTolerance))) return;

  const x = Math.round(best.support.reduce((sum, anchor) => sum + anchor.x, 0) / best.support.length);
  const y = Math.round(best.support.reduce((sum, anchor) => sum + anchor.y, 0) / best.support.length);
  const averageSupported = best.support.every(anchor =>
    Math.abs(anchor.x - x) <= layoutTolerance && Math.abs(anchor.y - y) <= layoutTolerance);
  return {
    x: averageSupported ? x : best.anchor.x,
    y: averageSupported ? y : best.anchor.y,
    anchors: best.support.map(anchor => anchor.name),
  };
}

function reviewBounds(reference: Rect, translation: NonNullable<ScreenVisualComparison['translation']>, frame: { cols: number; rows: number }): Rect | undefined {
  const x = Math.max(0, Math.floor(reference.x + translation.x));
  const y = Math.max(0, Math.floor(reference.y + translation.y));
  const right = Math.min(frame.cols, Math.ceil(reference.x + reference.width + translation.x));
  const bottom = Math.min(frame.rows, Math.ceil(reference.y + reference.height + translation.y));
  if (right > x && bottom > y) return { x, y, width: right - x, height: bottom - y };
}

async function loadReference(vision: VisionUtil, directory: string) {
  const image = vision.loadImage(await readLibraryFile(directory, 'blank.png'));
  try {
    return vision.toGrayscale(image);
  } finally {
    image.delete();
  }
}

function variantOrigin(
  vision: VisionUtil, frame: ReturnType<VisionUtil['toGrayscale']>, target: Target,
): Pick<Rect, 'x' | 'y'> | undefined {
  const { x, y, width, height } = target.reference;
  if (![x, y, width, height].every(Number.isInteger) || x + width > frame.cols || y + height > frame.rows) return;
  const region = vision.extractROI(frame, { x, y, width, height });
  try {
    const match = probeTarget(vision, region, target);
    const candidate = match.candidates[0];
    if (match.status === 'likely match' && candidate && candidate.confidence >= 0.99) {
      return { x: x + candidate.bounds.x, y: y + candidate.bounds.y };
    }
  } finally {
    region.delete();
  }
}

/** Compare authored appearances with a capture. This does not read or assert application values. */
export async function compareScreen(options: {
  screenshot: string;
  storageRoot: string;
  screen: string;
}): Promise<ScreenVisualComparison> {
  const { screen } = options;
  const directory = await resolveScreenDirectory(options.storageRoot, screen);
  const rows = await readScreenIndex(directory);
  const capture = await fs.readFile(options.screenshot);
  await ensureCvReady();
  const vision = new VisionUtil();
  const color = vision.loadImage(capture);
  let frame: ReturnType<VisionUtil['toGrayscale']>;
  let referenceLoad: Promise<typeof frame | undefined> | undefined;
  try {
    frame = vision.toGrayscale(color);
    const targets: ScreenComparisonTarget[] = [];
    const anchors: Anchor[] = [];
    const names = rows.map(row => {
      const name = (row as { name?: unknown } | null)?.name;
      return typeof name === 'string' ? name : undefined;
    });
    const nameCounts = new Map<string, number>();
    for (const name of names) {
      if (name !== undefined) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
    }
    for (const [index, row] of rows.entries()) {
      const name = names[index] ?? `elements[${index}]`;
      const evidence: ScreenComparisonTarget = { name, status: 'unavailable', templates: [], candidates: [], errors: [] };
      targets.push(evidence);
      let target: Target;
      try {
        if ((nameCounts.get(name) ?? 0) > 1) {
          throw new Error('Duplicate element name');
        }
        target = await readTarget(directory, row);
      } catch (error) {
        evidence.errors.push(error instanceof Error ? error.message : String(error));
        continue;
      }
      const { reference, templates } = target;
      evidence.referenceBounds = { x: reference.x, y: reference.y, width: reference.width, height: reference.height };
      evidence.templates = templates.map(template => ({
        path: path.join(screen, template.path).split(path.sep).join('/'),
        ...(template.variant !== undefined && { variant: template.variant }),
      }));
      const probe = probeTarget(vision, frame, target);
      evidence.candidates = probe.candidates;
      evidence.errors = probe.errors;
      if (!templates.length && !evidence.errors.length) evidence.errors.push('No saved templates for this target.');
      const candidate = probe.candidates[0];
      if (probe.status === 'likely match' && candidate) {
        evidence.reviewBounds = candidate.bounds;
        const appearance = templates.find(template => template.variant === candidate.variant)!;
        let origin: Pick<Rect, 'x' | 'y'> | undefined = reference;
        if (appearance.variant !== undefined &&
            (candidate.bounds.width !== reference.width || candidate.bounds.height !== reference.height)) {
          referenceLoad ??= loadReference(vision, directory).catch(() => undefined);
          const referenceFrame = await referenceLoad;
          origin = referenceFrame && variantOrigin(vision, referenceFrame, { ...target, templates: [appearance] });
        }
        if (!origin) {
          evidence.status = 'matched with unknown origin';
          continue;
        }
        const x = candidate.bounds.x - origin.x;
        const y = candidate.bounds.y - origin.y;
        evidence.status = Math.abs(x) <= movementTolerance && Math.abs(y) <= movementTolerance ? 'matched' : 'moved';
        anchors.push({ name, identity: appearance.identity, x, y });
      } else if (probe.status === 'ambiguous') {
        evidence.status = 'ambiguous';
      } else if (templates.length && !probe.errors.length) {
        evidence.status = 'unmatched';
      }
    }
    const translation = inferTranslation(anchors);
    if (translation) {
      for (const target of targets) {
        const reference = target.referenceBounds;
        if (!reference) continue;
        if (target.reviewBounds) {
          const offset = anchors.find(anchor => anchor.name === target.name);
          if (!offset || (Math.abs(offset.x - translation.x) <= layoutTolerance &&
              Math.abs(offset.y - translation.y) <= layoutTolerance)) continue;
          target.status = 'layout mismatch';
          delete target.reviewBounds;
        }
        const bounds = reviewBounds(reference, translation, frame);
        if (bounds) target.reviewBounds = bounds;
      }
    }
    return { screen, ...(translation && { translation }), targets };
  } finally {
    (await referenceLoad)?.delete();
    frame?.delete();
    color.delete();
  }
}
