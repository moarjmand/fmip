import type { CoverageState, FixtureStatus, Freshness } from '@fmip/contracts';

/** A match that has not reached its end: its row still waits for the feed. */
const UNFINISHED: ReadonlySet<string> = new Set(['scheduled', 'live', 'suspended']);

interface Dated {
  status: FixtureStatus;
  kickoff_at: string;
  coverage: CoverageState;
  freshness: Freshness | null;
}

/** Whether the refusing provider owes us news of this match (T-2198, D-534). */
export function owedByFeed(
  match: { status: string; kickoff_at: string },
  refusedSince: Date | null,
  now: Date,
): boolean {
  return (
    refusedSince !== null &&
    UNFINISHED.has(match.status) &&
    Date.parse(match.kickoff_at) <= now.getTime()
  );
}

/**
 * A match card while the provider refuses every request (T-2198, D-534): one
 * past its kick-off and not finished is `delayed`, and one still `scheduled`
 * says `awaiting_update` at once instead of three hours later (D-343). The
 * stored score, status and `last_updated_at` are untouched, and every other
 * match -- finished, or still to come -- is as it was.
 */
export function withFeedDelay<C extends Dated>(card: C, refusedSince: Date | null, now: Date): C {
  if (!owedByFeed(card, refusedSince, now)) return card;
  return {
    ...card,
    coverage: card.coverage === 'not_supplied' ? card.coverage : 'delayed',
    freshness: card.status === 'scheduled' ? 'awaiting_update' : card.freshness,
  };
}
