import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureCvReady, VisionUtil } from '../utils/vision.js';
import type { Rect } from '../types.js';

type Template = { image: Buffer; identity: string; variant?: string };
type Target = { name: string; reference: Rect; templates: Template[]; errors: string[] };
type Candidate = { name: string; targets: Target[]; exactReference: boolean };

export interface ScreenTargetEvidence {
  name: string;
  confidence: number;
  bounds?: Rect;
  variant?: string;
  shared: boolean;
  consistent: boolean;
  outcome: 'matched' | 'missing' | 'layout mismatch' | 'duplicate' | 'unavailable';
  errors: string[];
}

export interface ScreenIdentification {
  status: 'likely match' | 'ambiguous' | 'insufficient evidence';
  candidates: Array<{
    name: string;
    score: number;
    exactReference: boolean;
    consistentMatches: number;
    distinctiveMatches: number;
    targets: ScreenTargetEvidence[];
  }>;
  unreadableScreens: Array<{ name: string; error: string }>;
}

const certificateThreshold = 0.8;
const layoutTolerance = 12;
const digest = (image: Buffer) => createHash('sha256').update(image).digest('hex');

function targetRect(value: Rect): boolean {
  return [value.x, value.y, value.width, value.height].every(Number.isFinite) &&
    value.width > 0 && value.height > 0 && value.x >= 0 && value.y >= 0;
}

async function readLibraryFile(directory: string, filename: string): Promise<Buffer> {
  const file = await fs.realpath(path.resolve(directory, filename));
  if (!file.startsWith(directory + path.sep)) throw new Error('Asset escapes its screen directory');
  if (!(await fs.stat(file)).isFile()) throw new Error('Asset must be a regular file');
  return fs.readFile(file);
}

async function readCandidate(directory: string, name: string, screenshotHash: string): Promise<Candidate> {
  const index = JSON.parse((await readLibraryFile(directory, 'index.json')).toString('utf8'));
  if (!Array.isArray(index.elements)) throw new Error('Missing elements array in index.json');
  const expected = await readLibraryFile(directory, 'blank.png').catch(error => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  const targets: Target[] = [];
  const templateRoot = path.join(directory, 'templates');
  for (const row of index.elements) {
    if (!row || typeof row.name !== 'string' || !targetRect(row)) throw new Error('Invalid target name or reference bounds');
    const target: Target = { name: row.name, reference: row, templates: [], errors: [] };
    const files: Array<{ filename: unknown; variant?: string }> = [
      ...(row.filename ? [{ filename: row.filename }] : []),
      ...Object.entries(row.variants ?? {}).map(([variant, value]) => ({
        variant, filename: (value as { filename?: string } | null)?.filename,
      })),
    ];
    for (const { filename, variant } of files) {
      try {
        if (typeof filename !== 'string') throw new Error('Missing template filename');
        const image = await readLibraryFile(templateRoot, filename);
        target.templates.push({ image, identity: digest(image), ...(variant !== undefined && { variant }) });
      } catch (error) {
        target.errors.push(error instanceof Error ? error.message : String(error));
      }
    }
    targets.push(target);
  }
  return { name, targets, exactReference: Boolean(expected && digest(expected) === screenshotHash) };
}

type Observed = ScreenTargetEvidence & { identity?: string; dx: number; dy: number; weight: number };

function scoreCandidate(candidate: Candidate, sharedImages: Set<string>, vision: VisionUtil, frame: ReturnType<VisionUtil['loadImage']>) {
  const observations = candidate.targets.map((target): Observed => {
    const observed: Observed = {
      name: target.name, confidence: 0, shared: false, consistent: false, outcome: 'unavailable',
      errors: [...target.errors], dx: 0, dy: 0, weight: 1,
    };
    for (const template of target.templates) {
      let color: ReturnType<VisionUtil["loadImage"]>;
      let needle: ReturnType<VisionUtil["toGrayscale"]>;
      try {
        color = vision.loadImage(template.image);
        needle = vision.toGrayscale(color);
        if (needle.cols > frame.cols || needle.rows > frame.rows) continue;
        // Constant-color images cannot establish a meaningful normalized match.
        if (needle.data.every((value: number) => value === needle.data[0])) continue;
        const match = vision.matchTemplate(frame, needle);
        if (Number.isFinite(match.confidence) && match.confidence > observed.confidence) {
          Object.assign(observed, {
            confidence: match.confidence, bounds: match.rect, identity: template.identity,
            dx: match.rect.x - target.reference.x, dy: match.rect.y - target.reference.y,
          });
          if (template.variant !== undefined) observed.variant = template.variant;
          else delete observed.variant;
        }
        observed.outcome = 'missing';
      } catch (error) {
        observed.errors.push(error instanceof Error ? error.message : String(error));
      } finally {
        needle?.delete();
        color?.delete();
      }
    }
    const identity = observed.identity ?? target.templates[0]?.identity;
    if (identity !== undefined) observed.identity = identity;
    observed.shared = identity !== undefined && sharedImages.has(identity);
    observed.weight = observed.shared ? 0.25 : 1;
    return observed;
  });
  const matches = observations.filter(row => row.confidence >= certificateThreshold);
  const agrees = (a: Observed, b: Observed) =>
    Math.abs(a.dx - b.dx) <= layoutTolerance && Math.abs(a.dy - b.dy) <= layoutTolerance;
  // Each target and each observed template image contribute at most one vote.
  const unique = (rows: Observed[]) => {
    const seen = new Set<string>();
    return rows.filter(row => {
      if (!row.identity) return true;
      if (seen.has(row.identity)) return false;
      seen.add(row.identity);
      return true;
    });
  };
  let best: Observed[] = [];
  let strength = 0;
  for (const anchor of matches) {
    const group = unique(matches.filter(row => agrees(anchor, row)).sort((a, b) => b.confidence - a.confidence));
    const support = group.reduce((sum, row) => sum + row.weight * row.confidence, 0);
    if (support > strength) {
      best = group;
      strength = support;
    }
  }
  for (const row of matches) {
    row.consistent = best.includes(row);
    row.outcome = row.consistent ? 'matched' : best.some(other =>
      agrees(row, other) && row.identity === other.identity) ? 'duplicate' : 'layout mismatch';
  }
  const weight = unique([...best, ...observations.filter(row => !row.consistent)]).reduce((sum, row) => sum + row.weight, 0);
  return {
    name: candidate.name,
    score: weight ? strength / weight : 0,
    exactReference: candidate.exactReference,
    consistentMatches: best.length,
    distinctiveMatches: best.filter(row => !row.shared).length,
    targets: observations.map(({ identity, dx, dy, weight, ...evidence }) => evidence),
  };
}

/** Rank authored screens against an existing PNG without input, OCR or asset writes. */
export async function identifyScreen(options: { screenshot: string; storageRoot: string }): Promise<ScreenIdentification> {
  const root = await fs.realpath(options.storageRoot);
  const screenshot = await fs.readFile(options.screenshot);
  const screenshotHash = digest(screenshot);
  const inputs: Candidate[] = [];
  const unreadableScreens: ScreenIdentification['unreadableScreens'] = [];
  const dirs = (await fs.readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const { name } of dirs) {
    try {
      await fs.access(path.join(root, name, 'index.json'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      unreadableScreens.push({ name, error: String(error) });
      continue;
    }
    try {
      inputs.push(await readCandidate(path.join(root, name), name, screenshotHash));
    } catch (error) {
      unreadableScreens.push({ name, error: String(error) });
    }
  }
  const owners = new Map<string, Set<string>>();
  for (const candidate of inputs) {
    for (const template of candidate.targets.flatMap(row => row.templates)) {
      if (!owners.has(template.identity)) owners.set(template.identity, new Set());
      owners.get(template.identity)!.add(candidate.name);
    }
  }
  const shared = new Set([...owners].filter(([, screens]) => screens.size > 1).map(([id]) => id));
  await ensureCvReady();
  const vision = new VisionUtil();
  const color = vision.loadImage(screenshot);
  let frame: ReturnType<VisionUtil["toGrayscale"]>;
  try {
    frame = vision.toGrayscale(color);
    const supported = (candidate: ScreenIdentification['candidates'][number]) => candidate.consistentMatches >= 2 && candidate.score >= 0.6;
    const candidates = inputs.map(candidate => scoreCandidate(candidate, shared, vision, frame))
      .sort((a, b) => Number(supported(b)) - Number(supported(a)) || b.score - a.score || Number(b.exactReference) - Number(a.exactReference) || a.name.localeCompare(b.name));
    const [first, second] = candidates;
    const credible = first && supported(first);
    const competing = credible && second && supported(second) && first.score - second.score <= 0.12;
    const status = competing ? 'ambiguous' : credible && first.distinctiveMatches >= 2 ? 'likely match' : 'insufficient evidence';
    return { status, candidates, unreadableScreens };
  } finally {
    frame?.delete();
    color.delete();
  }
}
