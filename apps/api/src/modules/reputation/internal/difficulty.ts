import type { ForecastVersion } from '@fmip/contracts';

export type Outcome = 'home' | 'draw' | 'away';

/**
 * The model's probabilities a settlement's difficulty is read from: its
 * latest version with probabilities computed strictly before the prediction
 * lock, `COALESCE(first_live_at, kickoff_at)` (D-493), the same cut settlement
 * judges a member's pick by. Not the current kick-off: ingestion rewrites it,
 * so a match first in play and then postponed would let a forecast made after
 * play began count (T-2062, sec-2026-12-08-02). `versions` is oldest first,
 * as the forecast service returns it. Null when the model said nothing in time.
 */
export function probabilitiesAtLock(
  versions: readonly ForecastVersion[],
  lockAt: string,
): Map<Outcome, number> | null {
  const cut = Date.parse(lockAt);
  let chosen: ForecastVersion | undefined;
  for (const v of versions) {
    if (v.probabilities !== null && Date.parse(v.computed_at) < cut) chosen = v;
  }
  if (chosen === undefined || chosen.probabilities === null) return null;
  return new Map<Outcome, number>([
    ['home', chosen.probabilities.home],
    ['draw', chosen.probabilities.draw],
    ['away', chosen.probabilities.away],
  ]);
}
