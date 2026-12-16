import path from 'node:path';
import type { ElementResult } from './types.js';

/** Evidence from one image on the last frame. File is the resolved template path. */
export interface AppearanceCandidate {
  file: string;
  variant?: string;
  /** Normalized correlation for visual matches only. */
  confidence?: number;
  /** Field values use a pixel comparison at the located anchor instead. */
  differingPixels?: number;
  skipped?: string;
}

export interface AppearanceEvidence {
  /** Absent when the evidence was weak, ambiguous or unavailable. */
  matched?: AppearanceCandidate;
  /** All alternatives in declaration order, including unscorable images. */
  candidates: AppearanceCandidate[];
}

/** Keep the error compact. Full paths and all alternatives remain in info(). */
export function appearanceSummary(result?: ElementResult): string {
  const evidence = result?.appearance;
  if (!evidence) return '';
  const { matched, candidates } = evidence;
  const ranked = candidates.filter(c => c !== matched).sort((a, b) =>
    (b.confidence ?? -(b.differingPixels ?? Infinity)) - (a.confidence ?? -(a.differingPixels ?? Infinity)));
  const ordered = matched ? [matched, ...ranked] : ranked;
  const labels = ordered.slice(0, 3).map(c => {
    const score = c.confidence !== undefined ? c.confidence.toFixed(3)
      : c.differingPixels !== undefined ? c.differingPixels + ' differing pixels' : c.skipped;
    return (c.variant ? c.variant + ' / ' : '') + path.basename(c.file) + ' (' + score + ')';
  });
  if (ordered.length > labels.length) labels.push('+' + (ordered.length - labels.length) + ' more');
  if (!matched) return 'No confirmed appearance. Candidates: ' + labels.join(' · ');
  const [winner, ...others] = labels;
  return 'Matched ' + winner + (others.length ? '. Alternatives: ' + others.join(' · ') : '');
}
