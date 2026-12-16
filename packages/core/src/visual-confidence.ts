import type { ElementResult } from './types.js';

// Use the same evidence thresholds as probeElement. Visibility is independent.
export const confidenceFloor = 0.8;
export const ambiguityMargin = 0.05;

type VariantDecision = Pick<ElementResult, 'variant' | 'variantRejection' | 'variantCandidates'>;

export function competingScore(best: number, other: number): boolean {
  return other >= confidenceFloor && best - other <= ambiguityMargin + Number.EPSILON;
}

export function decideVariant(scores: ReadonlyMap<string, number>): VariantDecision {
  const ranked = [...scores].filter(([, score]) => Number.isFinite(score)).sort((a, b) => b[1] - a[1]);
  const best = ranked[0];
  if (!best) return { variantRejection: 'No variant could be scored on this frame.' };
  if (best[1] < confidenceFloor) {
    return { variantRejection: `Weak variant match: "${best[0]}" scored ${best[1].toFixed(3)} (minimum ${confidenceFloor}).` };
  }
  const close = ranked.filter(([, score]) => competingScore(best[1], score));
  if (close.length > 1) {
    const variantCandidates = close.map(([name]) => name);
    return { variantCandidates, variantRejection: `Ambiguous variants: ${variantCandidates.join(', ')}.` };
  }
  return { variant: best[0] };
}
