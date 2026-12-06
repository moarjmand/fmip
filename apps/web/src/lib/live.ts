import {
  type FixtureStatus,
  type Freshness,
  type IngestionHealth,
  STALE_LIVE_AFTER_MS,
  liveFreshnessFrom,
} from '@fmip/contracts';
import { formatTime } from '@/i18n/format';
import type { Message } from '@/i18n/messages';
import { LITE_POLL_MS } from '@/lib/lite';
import { fill } from '@/lib/words';

/**
 * Freshness for live surfaces (rule 4, T-032). Pure, so the thresholds are
 * unit-tested; the client component only feeds it clock readings.
 *
 * The server heartbeats every 15 s. Two missed heartbeats (plus slack) is
 * "stale"; a heartbeat, snapshot or reconnect makes it "live" again. Until the
 * first event arrives the state is "connecting", which the page shows as such
 * rather than as either fresh or stale.
 */

export type LiveState = 'connecting' | 'live' | 'stale' | 'unavailable';

/**
 * Whether a match page shows the stream's line ("Connecting to live
 * updates…", "Last checked 8 sec ago") at all (T-1394): before kick-off and
 * while the match is in progress. A finished, awarded, abandoned, postponed
 * or cancelled match is not live, so the page neither claims a live
 * connection nor lets that line age into "may be behind"; when its result was
 * last confirmed is the page's own "last checked" line. The stream stays open
 * all the same: the discussion still moves, and a corrected result still
 * arrives.
 */
export function showsLiveLine(status: FixtureStatus): boolean {
  return status === 'scheduled' || status === 'live' || status === 'suspended';
}

/**
 * How long after its kick-off the live job asks about a match every minute
 * (its window, 210 minutes); past it, a suspended match is asked with a
 * back-off (T-2022, D-491).
 */
const FOLLOWED_AFTER_MS = 210 * 60_000;

/**
 * Whether a fixture's own data is behind (T-083, D-045): live or suspended,
 * and unchanged for longer than `STALE_LIVE_AFTER_MS`. The API says the same
 * in `freshness` at snapshot time; the client re-asks as the clock moves, so
 * a feed that stops after the last snapshot is caught here too.
 *
 * Only a match in progress is ever behind: a finished match is not live and
 * does not age (T-1394), whatever an older snapshot said. Where its stored
 * clock stands still -- half-time, added time, a break -- the provider's last
 * live answer counts as well as the last change (`liveFreshnessFrom`, D-209),
 * so half-time is not "behind" while the provider is still answering.
 */
export function isBehind(
  fixture: {
    status: FixtureStatus;
    minute?: number | null;
    kickoff_at?: string;
    last_updated_at: string;
    live_answered_at?: string | null;
    freshness?: Freshness | null;
  },
  now: number,
): boolean {
  if (fixture.status !== 'live' && fixture.status !== 'suspended') return false;
  // Held in play with no answer for hours (T-2022, D-491): it says "awaiting
  // update" and when it was last checked, not "behind" since a row change.
  if (fixture.freshness === 'awaiting_update') return false;
  if (fixture.freshness === 'stale') return true;
  // Suspended past the live window: asked with a back-off, not each minute,
  // so the server's word stands (`awaiting_update` once answers stop); and
  // suspended with its kick-off moved ahead: nothing changes before it.
  if (fixture.status === 'suspended' && fixture.kickoff_at !== undefined) {
    const sinceKickoff = now - Date.parse(fixture.kickoff_at);
    if (sinceKickoff > FOLLOWED_AFTER_MS || sinceKickoff < 0) return false;
  }
  return now - liveFreshnessFrom(fixture) > STALE_LIVE_AFTER_MS;
}

/**
 * Whether a scheduled match's kick-off is long past with no word from the
 * feed (T-1708, D-343), as the API derived it when it answered (`freshnessOf`
 * in the fixtures module). Such a match is not "to come": no kick-off time as
 * its status, no "starts at kick-off", and its forecast is the one made
 * before kick-off. Read from the answer, not re-judged on the reader's
 * clock: the match page and the scores list are drawn per request, and the
 * rule stays out of their client bundles (both at their budgets, docs/08).
 */
export function awaitingUpdate(fixture: { freshness?: Freshness | null }): boolean {
  return fixture.freshness === 'awaiting_update';
}

/**
 * What the scores page says when the ingestion feed's latest run failed
 * (from `GET /health/ingestion`): the outage and its time, which the page
 * names in the reader's words, keeping what it has, labelled, rather than
 * showing nothing. `null` when the last run went through.
 */
export function feedTrouble(
  health: IngestionHealth | null,
  locale: string,
  timeZone: string,
): { kind: 'failure' | 'partial'; at: string } | null {
  if (health === null) return null;
  const last = health.last_run;
  if (last === null || (last.status !== 'failed' && last.status !== 'partial')) return null;
  return {
    kind: last.status === 'failed' ? 'failure' : 'partial',
    at: formatTime(locale, last.finished_at ?? last.started_at, timeZone),
  };
}

/** Milliseconds without a heartbeat after which the picture is called stale. */
export const STALE_AFTER_MS = 45_000;

export interface LiveClock {
  /** When the last heartbeat or snapshot arrived, ms since epoch. */
  lastEventAt: number | null;
  /** When the last full snapshot arrived. */
  lastSnapshotAt: number | null;
  /** The server said its own feed broke, or the connection is down. */
  broken: boolean;
}

export const INITIAL_CLOCK: LiveClock = { lastEventAt: null, lastSnapshotAt: null, broken: false };

/**
 * In lite mode (T-1387, D-205) a live surface asks once a minute instead of
 * holding the stream open (`openLiveSource`), so "stale" is a missed poll
 * plus the same slack, not a missed heartbeat; the freshness line still
 * says exactly when it last checked.
 */
export const LITE_STALE_AFTER_MS = LITE_POLL_MS + STALE_AFTER_MS;

/** The threshold a live surface judges itself by, lite or not. */
export function staleAfterMs(lite: boolean): number {
  return lite ? LITE_STALE_AFTER_MS : STALE_AFTER_MS;
}

export function liveState(
  clock: LiveClock,
  now: number,
  staleAfter: number = STALE_AFTER_MS,
): LiveState {
  if (clock.broken) return clock.lastSnapshotAt === null ? 'unavailable' : 'stale';
  if (clock.lastEventAt === null) return 'connecting';
  return now - clock.lastEventAt > staleAfter ? 'stale' : 'live';
}

/** The freshness line's words, resolved for the reader's locale (T-1303). */
export type LiveLabelKey =
  | 'status.live'
  | 'scores.live.connecting'
  | 'scores.live.updated'
  | 'scores.live.stale'
  | 'scores.live.staleAt'
  | 'scores.live.unavailable';

/** "Live · updated 20:31:07", "Stale · last update 20:29:40", … */
export function liveLabel(
  state: LiveState,
  clock: LiveClock,
  locale: string,
  timeZone: string,
  words: Record<LiveLabelKey, Message>,
): string {
  const at = (ms: number): string => formatTime(locale, ms, timeZone, { seconds: true });
  switch (state) {
    case 'connecting':
      return words['scores.live.connecting'].text;
    case 'live':
      return clock.lastSnapshotAt === null
        ? words['status.live'].text
        : fill(words['scores.live.updated'].text, { time: at(clock.lastSnapshotAt) });
    case 'stale':
      return clock.lastSnapshotAt === null
        ? words['scores.live.stale'].text
        : fill(words['scores.live.staleAt'].text, { time: at(clock.lastSnapshotAt) });
    case 'unavailable':
      return words['scores.live.unavailable'].text;
  }
}
