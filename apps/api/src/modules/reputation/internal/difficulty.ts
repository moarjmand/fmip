import type { ForecastVersion } from '@fmip/contracts';

export type Outcome = 'home' | 'draw' | 'away';

/**
 * The model's probabilities a settlement's difficulty is read from: its
 * latest version with probabilities computed strictly before `cutAt`, the
 * record's `LEAST(first_live_at, kickoff_at)` (T-2062, sec-2026-12-08-02).
 * Not the current kick-off alone: ingestion rewrites it, so a match first in
 * play and then postponed would let a forecast made after play began count.
 * Not `COALESCE(first_live_at, kickoff_at)` either, settlement's cut (D-493):
 * a finished match played before D-493 can carry a `first_live_at` the
 * trigger stamped late, and a forecast made after kick-off must never count.
 * `versions` is oldest first, as the forecast service returns it. Null when
 * the model said nothing in time.
 */
export function probabilitiesBefore(
  versions: readonly ForecastVersion[],
  cutAt: string,
): Map<Outcome, number> | null {
  const cut = Date.parse(cutAt);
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
