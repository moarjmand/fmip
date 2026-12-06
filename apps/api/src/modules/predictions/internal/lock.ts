/**
 * When predictions and pending picks on a match are locked (T-051, T-2026,
 * D-493): kick-off has passed, or the match has ever been in play
 * (`first_live_at`), or its status is anything but scheduled or postponed.
 * A suspended or abandoned match whose kick-off the provider moves later
 * stays locked; a match postponed before it was ever played, given a new
 * date, stays open until then.
 *
 * The same rule is the database's `prediction_lock_reached()` (migration
 * 1765901902000), which is the authority: this copy only answers early with
 * the API's clock. `LOCK_REACHED_SQL` is that function applied to a
 * `fixture` row aliased `f`, for the reads that tell a page "locked".
 */

const OPEN_STATUSES: readonly string[] = ['scheduled', 'postponed'];

export interface LockState {
  kickoffAt: Date;
  firstLiveAt: Date | null;
  status: string;
}

export function lockReached(state: LockState, now: Date): boolean {
  return (
    state.kickoffAt.getTime() <= now.getTime() ||
    state.firstLiveAt !== null ||
    !OPEN_STATUSES.includes(state.status)
  );
}

/** `prediction_lock_reached()` for the `fixture` row aliased `f`. */
export const LOCK_REACHED_SQL = 'prediction_lock_reached(f.kickoff_at, f.first_live_at, f.status)';
