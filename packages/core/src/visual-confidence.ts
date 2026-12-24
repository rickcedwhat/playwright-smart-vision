import type { ElementResult } from './types.js';

export const VISIBLE_CONFIDENCE = 0.7;

// Use the same evidence thresholds as probeElement. Visibility is independent.
export const confidenceFloor = 0.8;
export const ambiguityMargin = 0.05;

type VariantDecision = Pick<ElementResult, 'variant' | 'variantRejection' | 'variantCandidates'>;

export function competingScore(best: number, other: number, floor = confidenceFloor): boolean {
  return other >= floor && best - other <= ambiguityMargin + Number.EPSILON;
}

export function decideVariant(
  scores: ReadonlyMap<string, number>, pixelMatches?: ReadonlySet<string>,
): VariantDecision {
  const ranked = [...scores].filter(([, score]) => Number.isFinite(score)).sort((a, b) => b[1] - a[1]);
  const best = ranked[0];
  if (!best) return { variantRejection: 'No variant could be scored on this frame.' };
  if (best[1] < confidenceFloor) {
    return { variantRejection: `Weak variant match: "${best[0]}" scored ${best[1].toFixed(3)} (minimum ${confidenceFloor}).` };
  }
  const close = ranked.filter(([, score]) => competingScore(best[1], score));
  if (close.length > 1) {
    // Only confirm the winner. A pixel match for a runner-up cannot move
    // the element to a different location or override stronger evidence.
    if (pixelMatches?.size === 1 && pixelMatches.has(best[0])) return { variant: best[0] };
    const variantCandidates = close.map(([name]) => name);
    return { variantCandidates, variantRejection: `Ambiguous variants: ${variantCandidates.join(', ')}.` };
  }
  return { variant: best[0] };
}
