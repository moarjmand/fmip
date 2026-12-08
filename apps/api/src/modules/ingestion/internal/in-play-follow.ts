/**
 * Following a match held in play past the live window (T-2022, D-491). Pure;
 * the live job reads the rows (`IngestStore.inPlayBeyondWindow`) and asks.
 *
 * Found on 2026-12-05/06 (data audit, aud-2026-12-05-01 and -06-02): Rayo
 * Vallecano v Athletic Club, stopped at 25' on 2026-10-10, was held `live`
 * for two months. The live job asked only about matches that kicked off in
 * its window (`LIVE_WINDOW_AFTER_MINUTES`), so nothing asked about it but the
 * daily season poll, and when it goes on (2026-12-09, same fixture, same
 * kick-off) nothing would have followed it.
 *
 * Now a match of the polled competitions held `live` or `suspended` whose
 * kick-off is older than the window is asked about by id with a back-off --
 * every 15 minutes for its first 3 days of asks (7 while suspended), every 30 minutes to the 21st
 * day, then every 3 hours (`followIntervalMs`); requests are cheap beside the
 * day's budget, and a resumption is rarely announced through the provider.
 * A suspended match whose kick-off the provider has moved to a time ahead
 * (its restart) is asked every 5 minutes from 30 minutes before that time
 * until it is in play or over (`RESTART_*`). At most `FOLLOW_MAX_PER_TICK`
 * a tick, a restart first, then the longest-unasked. Whenever the live list is asked anyway, the matches
 * ride along at no cost. Once the live list carries one in play it is
 * "back in play" (`resumed`) and asked every minute like any match in the
 * window; an answer by id that says it is in play is checked on the next
 * tick's live list (`probe`), so a provider that says "live" for a match
 * long over never costs a request a minute.
 */

import { IN_PLAY_WINDOW_MINUTES } from './state-order';

/**
 * Every 15 minutes while the asks are 3 days old or less -- 7 days for a
 * suspended match, so one the deploy finds stopped (Rayo v Athletic, to go on
 * on 2026-12-09) is asked every 15 minutes through its first week whatever
 * day the deploy lands (review rev-2026-12-06, item 7).
 */
export const FOLLOW_FAST_MINUTES = 15;
export const FOLLOW_FAST_FOR_DAYS = 3;
export const FOLLOW_SUSPENDED_FAST_FOR_DAYS = 7;
/** Then every 30 minutes, to the 21st day of asks. */
export const FOLLOW_MEDIUM_MINUTES = 30;
export const FOLLOW_MEDIUM_FOR_DAYS = 21;
/**
 * Then every three hours: under the four hours (`IN_PLAY_ANSWER_MAX_MS` in
 * the fixtures module) after which the pages say "awaiting update", so a
 * match followed as planned never reads as one nobody asks about.
 */
export const FOLLOW_SLOW_HOURS = 3;
/**
 * A suspended match whose kick-off has been moved ahead (its restart): asked
 * every `RESTART_EVERY_MINUTES` from `RESTART_LEAD_MINUTES` before that time
 * until it is in play or over; past the live window after it (210 minutes,
 * `IN_PLAY_WINDOW_MINUTES`) the back-off above takes over again.
 */
export const RESTART_LEAD_MINUTES = 30;
export const RESTART_EVERY_MINUTES = 5;
/** The most matches asked about by id in one tick. */
export const FOLLOW_MAX_PER_TICK = 10;
/** How recent the live list's in-play answer must be for "back in play". */
export const RESUMED_WITHIN_MINUTES = 10;

/** A match held in play past the window, with what was asked and answered. */
export interface FollowedFixture {
  fixtureId: string;
  externalId: string;
  competitionId: string;
  status: string;
  kickoffAt: string;
  firstAskedAt: string | null;
  askedAt: string | null;
  answeredAt: string | null;
  answeredStatus: string | null;
  /** `list`: the live list carried it; `fixture`: its own fixture by id. */
  answeredBy: string | null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const DAY = 24 * HOUR;

/**
 * The interval between two asks, from when the asks began (`first_asked_at`:
 * the first ask, set again whenever the live list carries the match in play).
 */
export function followIntervalMs(
  firstAskedAt: string | null,
  now: Date,
  status: string = 'live',
): number {
  if (firstAskedAt === null) return 0;
  const age = now.getTime() - Date.parse(firstAskedAt);
  const fastDays = status === 'suspended' ? FOLLOW_SUSPENDED_FAST_FOR_DAYS : FOLLOW_FAST_FOR_DAYS;
  if (!Number.isFinite(age) || age < fastDays * DAY) return FOLLOW_FAST_MINUTES * MINUTE;
  if (age < FOLLOW_MEDIUM_FOR_DAYS * DAY) return FOLLOW_MEDIUM_MINUTES * MINUTE;
  return FOLLOW_SLOW_HOURS * HOUR;
}

/**
 * Where a held match stands against its kick-off: `restart`, a suspended
 * match from 30 minutes before its (moved) kick-off to the end of the live
 * window after it; `ahead`, one whose kick-off is further off (nothing to
 * ask yet); `past`, the back-off.
 */
export function followPhase(
  f: Pick<FollowedFixture, 'status' | 'kickoffAt'>,
  now: Date,
): 'restart' | 'ahead' | 'past' {
  const kickoff = Date.parse(f.kickoffAt);
  if (!Number.isFinite(kickoff)) return 'past';
  if (kickoff > now.getTime() + RESTART_LEAD_MINUTES * MINUTE) return 'ahead';
  if (f.status === 'suspended' && kickoff >= now.getTime() - IN_PLAY_WINDOW_MINUTES * MINUTE) {
    return 'restart';
  }
  return 'past';
}

function recentInPlay(f: FollowedFixture, by: string, now: Date): boolean {
  if (f.answeredAt === null || f.answeredStatus !== 'live' || f.answeredBy !== by) return false;
  return now.getTime() - Date.parse(f.answeredAt) <= RESUMED_WITHIN_MINUTES * MINUTE;
}

/** Back in play: the live list carried it in play within the last minutes. */
export function resumed(f: FollowedFixture, now: Date): boolean {
  return recentInPlay(f, 'list', now);
}

/**
 * Its own fixture said "in play" at the last ask, and the live list has not
 * been asked since: this tick's list confirms it (or not).
 */
export function probe(f: FollowedFixture, now: Date): boolean {
  return recentInPlay(f, 'fixture', now) && f.askedAt === f.answeredAt;
}

/**
 * Whether it is due: before its moved kick-off's lead never; around its
 * restart every 5 minutes; otherwise never asked, or asked an interval ago.
 */
export function followDue(f: FollowedFixture, now: Date): boolean {
  const phase = followPhase(f, now);
  if (phase === 'ahead') return false;
  if (f.askedAt === null) return true;
  const every =
    phase === 'restart'
      ? RESTART_EVERY_MINUTES * MINUTE
      : followIntervalMs(f.firstAskedAt, now, f.status);
  return now.getTime() - Date.parse(f.askedAt) >= every;
}

/**
 * What this tick does with the matches held in play past the window:
 * `inList`, every minute in the live list's question (back in play, or to be
 * confirmed); `byId`, asked by id now (due, at most `limit`, longest-unasked
 * first); `riders`, the rest, in the list's question only when it is asked
 * anyway.
 */
export function followPlan(
  rows: readonly FollowedFixture[],
  now: Date,
  limit: number = FOLLOW_MAX_PER_TICK,
): { inList: FollowedFixture[]; byId: FollowedFixture[]; riders: FollowedFixture[] } {
  const inList: FollowedFixture[] = [];
  const rest: FollowedFixture[] = [];
  for (const row of rows) (resumed(row, now) || probe(row, now) ? inList : rest).push(row);
  const asked = (f: FollowedFixture) => (f.askedAt === null ? -Infinity : Date.parse(f.askedAt));
  const restart = (f: FollowedFixture) => (followPhase(f, now) === 'restart' ? 0 : 1);
  const due = rest
    .filter((f) => followDue(f, now))
    .sort((a, b) => restart(a) - restart(b) || asked(a) - asked(b));
  const byId = due.slice(0, Math.max(0, limit));
  const taken = new Set(byId.map((f) => f.fixtureId));
  return { inList, byId, riders: rest.filter((f) => !taken.has(f.fixtureId)) };
}
