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
 * Now a match of the polled competitions held `live` or `suspended` whose kick-off
 * is older than the window is asked about by id with a back-off -- every
 * `FOLLOW_FAST_MINUTES` for its first day of asks, hourly to the seventh day,
 * then every `FOLLOW_SLOW_HOURS` -- at most `FOLLOW_MAX_PER_TICK` a tick, the
 * longest-unasked first. Whenever the live list is asked anyway, the matches
 * ride along at no cost. Once the live list carries one in play it is
 * "back in play" (`resumed`) and asked every minute like any match in the
 * window; an answer by id that says it is in play is checked on the next
 * tick's live list (`probe`), so a provider that says "live" for a match
 * long over never costs a request a minute.
 */

/** The back-off while the asks are a day old or less. */
export const FOLLOW_FAST_MINUTES = 15;
export const FOLLOW_FAST_FOR_HOURS = 24;
/** Then hourly, to the seventh day of asks. */
export const FOLLOW_HOURLY_FOR_DAYS = 7;
/**
 * Then every three hours: under the four hours (`IN_PLAY_ANSWER_MAX_MS` in
 * the fixtures module) after which the pages say "awaiting update", so a
 * match followed as planned never reads as one nobody asks about.
 */
export const FOLLOW_SLOW_HOURS = 3;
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

/** The interval between two asks, from when the asks began. */
export function followIntervalMs(firstAskedAt: string | null, now: Date): number {
  if (firstAskedAt === null) return 0;
  const age = now.getTime() - Date.parse(firstAskedAt);
  if (!Number.isFinite(age) || age < FOLLOW_FAST_FOR_HOURS * HOUR)
    return FOLLOW_FAST_MINUTES * MINUTE;
  if (age < FOLLOW_HOURLY_FOR_DAYS * 24 * HOUR) return HOUR;
  return FOLLOW_SLOW_HOURS * HOUR;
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

/** Whether its back-off has run out: never asked, or asked an interval ago. */
export function followDue(f: FollowedFixture, now: Date): boolean {
  if (f.askedAt === null) return true;
  return now.getTime() - Date.parse(f.askedAt) >= followIntervalMs(f.firstAskedAt, now);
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
  const due = rest.filter((f) => followDue(f, now)).sort((a, b) => asked(a) - asked(b));
  const byId = due.slice(0, Math.max(0, limit));
  const taken = new Set(byId.map((f) => f.fixtureId));
  return { inList, byId, riders: rest.filter((f) => !taken.has(f.fixtureId)) };
}
