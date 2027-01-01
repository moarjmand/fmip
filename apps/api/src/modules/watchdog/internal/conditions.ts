import {
  type CandidateShadowHealth,
  type WatchdogLevel,
  type WatchdogThreshold,
  liveFreshnessFrom,
} from '@fmip/contracts';
import { SERVER_STALE_SECONDS, SERVER_THRESHOLDS } from '@fmip/contracts/console';
import type { LastingFigures } from '../../server-metrics/server-metrics.service';

/**
 * The watchdog's conditions (T-801), each a pure function from what the
 * health views say to a level. No clock and no I/O here: `now` and every
 * observation are arguments, so each condition is tested on its own.
 *
 * The thresholds are the numbers an administrator is woken for. Each is
 * stated with its reason beside it; changing one is a one-line change here,
 * and the endpoint shows the value in force.
 */

/** One condition as this tick saw it. */
export interface Reading {
  key: string;
  level: WatchdogLevel;
  observed: number | null;
  threshold: WatchdogThreshold;
  note: string | null;
}

/** `failing` at or above `failing`, `degraded` at or above `degraded`, else `ok`. */
export function levelOf(observed: number, threshold: WatchdogThreshold): WatchdogLevel {
  if (observed >= threshold.failing) return 'failing';
  if (observed >= threshold.degraded) return 'degraded';
  return 'ok';
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;

/**
 * Seconds since an ingestion job last completed. Set against each job's
 * schedule (`ingestion-scheduler.service.ts`): `degraded` after a handful of
 * missed ticks, `failing` when the data it keeps is plainly out of date.
 *
 * - live, every minute: 5 and 15 minutes. Five missed ticks is not a slow
 *   provider; fifteen minutes is a match's worth of goals not shown.
 * - lineups, every five minutes: 20 minutes and an hour (a line-up lands about
 *   an hour before kick-off).
 * - post_match, every thirty minutes: 90 minutes and 4 hours.
 * - fixtures and standings, hourly: 3 and 12 hours.
 * - squads, daily (T-1324): 2 and 4 days. Photos only; a missed day is not news.
 * - people_names, every ten minutes (T-1398): 2 and 12 hours. A one-off
 *   backfill of names, then new adoptions; a missed hour is not news.
 * - kit_colours, every ten minutes (T-1417): 2 and 12 hours. A one-off
 *   backfill of past matches' shirts; a missed hour is not news.
 * - player_seasons, every ten minutes (T-1431): 2 and 12 hours. Season totals
 *   refreshed after each match a player played; a missed hour is a few hours'
 *   lag on figures that are a day behind at best.
 * - team_seasons, every ten minutes (T-1437): 2 and 12 hours. Season
 *   statistics refreshed weekly and after a match day; a missed hour is not news.
 * - coaches, hourly (T-1439): 6 and 24 hours. Careers refreshed monthly and
 *   after a change in the line-ups; a missed run is an hour's lag.
 * - transfers, every ten minutes (T-1440): 2 and 12 hours. Each club and
 *   player is asked weekly at most; a missed hour is not news.
 */
export const INGEST_THRESHOLDS: Record<string, WatchdogThreshold> = {
  live: { unit: 'seconds', degraded: 5 * MINUTE, failing: 15 * MINUTE },
  lineups: { unit: 'seconds', degraded: 20 * MINUTE, failing: HOUR },
  post_match: { unit: 'seconds', degraded: 90 * MINUTE, failing: 4 * HOUR },
  fixtures: { unit: 'seconds', degraded: 3 * HOUR, failing: 12 * HOUR },
  standings: { unit: 'seconds', degraded: 3 * HOUR, failing: 12 * HOUR },
  squads: { unit: 'seconds', degraded: 48 * HOUR, failing: 96 * HOUR },
  people_names: { unit: 'seconds', degraded: 2 * HOUR, failing: 12 * HOUR },
  kit_colours: { unit: 'seconds', degraded: 2 * HOUR, failing: 12 * HOUR },
  player_seasons: { unit: 'seconds', degraded: 2 * HOUR, failing: 12 * HOUR },
  team_seasons: { unit: 'seconds', degraded: 2 * HOUR, failing: 12 * HOUR },
  coaches: { unit: 'seconds', degraded: 6 * HOUR, failing: 24 * HOUR },
  transfers: { unit: 'seconds', degraded: 2 * HOUR, failing: 12 * HOUR },
};

const DEFAULT_INGEST_THRESHOLD: WatchdogThreshold = {
  unit: 'seconds',
  degraded: 3 * HOUR,
  failing: 12 * HOUR,
};

export function ingestJob(
  job: string,
  seen: {
    provider: string | null;
    reason: string | null;
    lastCompletedAt: Date | null;
    lastStartedAt: Date | null;
  },
  now: Date,
): Reading {
  const key = `ingest:${job}`;
  const threshold = INGEST_THRESHOLDS[job] ?? DEFAULT_INGEST_THRESHOLD;
  if (seen.provider === null) {
    return { key, level: 'unknown', observed: null, threshold, note: seen.reason };
  }
  if (seen.lastCompletedAt === null) {
    return seen.lastStartedAt === null
      ? {
          key,
          level: 'unknown',
          observed: null,
          threshold,
          note: `no ${job} run on record for ${seen.provider}`,
        }
      : {
          key,
          level: 'failing',
          observed: null,
          threshold,
          note: `${job} has runs on record for ${seen.provider} and none completed`,
        };
  }
  const observed = Math.max(0, Math.round((now.getTime() - seen.lastCompletedAt.getTime()) / 1000));
  return {
    key,
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note: `seconds since the newest completed ${job} run (${seen.provider})`,
  };
}

/**
 * How long the longest-behind match in progress has gone without news, in
 * seconds: since its last change, or -- where no clock moves -- since the
 * provider's live list last answered about it (T-1486, D-258).
 *
 * Not D-045's two minutes: that rule is right for a page ("the last known,
 * not the current") and wrong for waking somebody. `degraded` at 20 minutes,
 * `failing` at 40. A feed that stops for every match at once is caught sooner
 * by `ingest:live`.
 *
 * The stored minute stands at 45 from the 45th minute through the added time
 * and the interval, which on production is 20 to 35 minutes with nothing to
 * change (2026-10-21..24: every `live_feed` incident was a match at 45). So a
 * match is measured by the pages' own rule, `liveFreshnessFrom` (D-209): at a
 * stopped clock (45, 90, 105, 120) or suspended, the later of its last change
 * and the live list's last answer counts. A live match at a stopped clock for
 * `BREAK_ALLOWANCE_SECONDS` or more is measured from its last change again:
 * no break is that long, so it is a feed that froze at the minute, and it
 * reads `failing` at once. A suspended match is the provider's own word and
 * keeps the answer however long.
 */
export const LIVE_FEED_THRESHOLD: WatchdogThreshold = {
  unit: 'seconds',
  degraded: 20 * MINUTE,
  failing: 40 * MINUTE,
};
export const BREAK_ALLOWANCE_SECONDS = 40 * MINUTE;

/** One match in progress as the watchdog reads it. */
export interface LiveMatchSeen {
  fixtureId: string;
  status: 'live' | 'suspended';
  minute: number | null;
  /** The newest of the fixture, its score and its incidents (D-045). */
  changedAt: Date;
  /**
   * The provider's newest answer about it (D-209): the live list in its
   * window, or the live job's follow-up past it (T-2022, D-491).
   */
  liveAnsweredAt: Date | null;
  /**
   * Suspended with its kick-off more than the live window (210 minutes) ago,
   * or before a kick-off moved ahead: asked with a back-off or every 5
   * minutes, not every minute (T-2022, D-491). A suspended match whose moved
   * kick-off is more than 30 minutes off is not read at all.
   */
  followed?: boolean;
}

/**
 * How long a suspended match past the live window may go without an answer
 * from the follow-up (T-2022, D-491): the pages' `IN_PLAY_ANSWER_MAX_MS`.
 */
export const FOLLOWED_ANSWER_MAX_SECONDS = 4 * 60 * 60;

/** The moment one match in progress is measured from, in ms since the epoch. */
export function liveMeasuredFrom(match: LiveMatchSeen, now: Date): number {
  const changed = match.changedAt.getTime();
  if (match.status === 'live' && now.getTime() - changed >= BREAK_ALLOWANCE_SECONDS * 1000) {
    return changed;
  }
  return liveFreshnessFrom({
    status: match.status,
    minute: match.minute,
    last_updated_at: match.changedAt.toISOString(),
    live_answered_at: match.liveAnsweredAt?.toISOString() ?? null,
  });
}

export function liveFeed(matches: readonly LiveMatchSeen[], now: Date): Reading {
  const threshold = LIVE_FEED_THRESHOLD;
  if (matches.length === 0) {
    return {
      key: 'live_feed',
      level: 'ok',
      observed: null,
      threshold,
      note: 'no match in progress',
    };
  }
  // Floored, and `behind` counted from the same ages, so the level and the
  // count beside it always agree ("degraded, 0 behind" was a rounding).
  let observed = 0;
  let behind = 0;
  let answered = 0;
  for (const match of matches) {
    // A suspended match the follow-up answered within four hours is not a
    // stalled feed: it is asked every 15 minutes to 3 hours by design (D-491).
    if (
      match.followed === true &&
      match.liveAnsweredAt !== null &&
      now.getTime() - match.liveAnsweredAt.getTime() < FOLLOWED_ANSWER_MAX_SECONDS * 1000
    ) {
      continue;
    }
    const from = liveMeasuredFrom(match, now);
    const age = Math.max(0, Math.floor((now.getTime() - from) / 1000));
    observed = Math.max(observed, age);
    if (age >= threshold.degraded) behind += 1;
    if (from > match.changedAt.getTime()) answered += 1;
  }
  const breaks =
    answered === 0
      ? ''
      : ` (${answered} at half-time or another break, counted from the provider's last answer)`;
  return {
    key: 'live_feed',
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note: `${matches.length} in progress, ${behind} behind for ${threshold.degraded / MINUTE} minutes or more${breaks}`,
  };
}

/**
 * The day's provider requests as a percentage of the budget T-501 set
 * (`API_FOOTBALL_DAILY_BUDGET`): `degraded` at 80 % (the day will run out if
 * the afternoon is like the morning), `failing` at 95 % (it is about to).
 */
export const REQUEST_BUDGET_THRESHOLD: WatchdogThreshold = {
  unit: 'percent',
  degraded: 80,
  failing: 95,
};

export function requestBudget(seen: { requestsToday: number; budget: number | null }): Reading {
  const threshold = REQUEST_BUDGET_THRESHOLD;
  if (seen.budget === null || seen.budget <= 0) {
    return {
      key: 'request_budget',
      level: 'unknown',
      observed: null,
      threshold,
      note: 'no daily request budget is set for this deployment',
    };
  }
  const observed = Math.round((1000 * seen.requestsToday) / seen.budget) / 10;
  return {
    key: 'request_budget',
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note: `${seen.requestsToday} of ${seen.budget} requests since 00:00 UTC`,
  };
}

/**
 * The share of Highlightly's daily ceiling spent (T-1432, D-224): the
 * highlights feed and the box scores draw on one count
 * (`HIGHLIGHTS_DAILY_BUDGET`), and a spent ceiling stops both until 00:00
 * UTC. Same levels as `request_budget`: `degraded` at 80 %, `failing` at 95 %.
 * `ok` without `HIGHLIGHTLY_KEY` (the two are off there, by design).
 */
export function highlightlyBudget(
  seen: { configured: false } | { configured: true; requestsToday: number; budget: number },
): Reading {
  const key = 'highlightly_budget';
  const threshold = REQUEST_BUDGET_THRESHOLD;
  if (!seen.configured) {
    return {
      key,
      level: 'ok',
      observed: null,
      threshold,
      note: 'no HIGHLIGHTLY_KEY: the highlights feed and the box scores are off',
    };
  }
  const observed = Math.round((1000 * seen.requestsToday) / seen.budget) / 10;
  return {
    key,
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note: `${seen.requestsToday} of ${seen.budget} Highlightly requests since 00:00 UTC (highlights and box scores)`,
  };
}

/**
 * How long Highlightly itself has refused us (T-1855, D-440). Its 429 is the
 * provider's daily limit (the adapter records no per-minute limit for it), so
 * one refusal while our own count is under `HIGHLIGHTS_DAILY_BUDGET` already
 * means the plan does not serve what we ask: `degraded` at once, `failing`
 * after twelve hours, across the provider's midnight reset. Seconds since the
 * first refusal that no answer under 400 has followed; `ok` while it answers,
 * and without `HIGHLIGHTLY_KEY`.
 *
 * The refusal is the API process's memory, so a rollout forgets it. Until the
 * provider has been heard again (`heard: false`, the feeds run every two
 * hours) the previous level and value are kept rather than read as `ok`,
 * which would send a `recovered` alert and then a fresh `raised` one. When it
 * refuses again, the refusal is dated from the earlier of the process's own
 * first refusal and the start the stored condition implies (its `since` when
 * `degraded`, twelve hours before it when `failing`), so the clock to
 * `failing` survives rollouts.
 */
export const HIGHLIGHTLY_REFUSED_THRESHOLD: WatchdogThreshold = {
  unit: 'seconds',
  degraded: 1,
  failing: 12 * HOUR,
};

export function highlightlyRefused(
  seen: { configured: false } | { configured: true; heard?: boolean; refusedSince?: Date | null },
  now: Date,
  previous: { level: WatchdogLevel; since: Date; observed: number | null } | null = null,
): Reading {
  const key = 'highlightly_refused';
  const threshold = HIGHLIGHTLY_REFUSED_THRESHOLD;
  if (!seen.configured) {
    return {
      key,
      level: 'ok',
      observed: null,
      threshold,
      note: 'no HIGHLIGHTLY_KEY: the highlights feed and the box scores are off',
    };
  }
  if (seen.heard === false) {
    return {
      key,
      level: previous?.level ?? 'ok',
      observed: previous?.observed ?? null,
      threshold,
      note: 'Highlightly not heard from since the api started (the feeds run every two hours); the last reading is kept',
    };
  }
  const own = seen.refusedSince ?? null;
  if (own === null) {
    return {
      key,
      level: 'ok',
      observed: 0,
      threshold,
      note: 'Highlightly answered the last request',
    };
  }
  const since = refusedFrom(own, previous, threshold);
  const observed = Math.max(1, Math.round((now.getTime() - since.getTime()) / 1000));
  return {
    key,
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note: `Highlightly has refused every request since ${since.toISOString()} (its daily limit; the highlights feed and the box scores stop at the first refusal)`,
  };
}

/**
 * When a provider's refusal began, across a restart (T-1855): the earlier of
 * the process's own first refusal and the start the stored condition implies
 * -- its `since` when `degraded`, `failing` seconds before it when `failing`.
 * An `ok` or `unknown` one in between started nothing.
 */
function refusedFrom(
  own: Date,
  previous: { level: WatchdogLevel; since: Date } | null,
  threshold: WatchdogThreshold,
): Date {
  const carried =
    previous === null
      ? null
      : previous.level === 'degraded'
        ? previous.since
        : previous.level === 'failing'
          ? new Date(previous.since.getTime() - threshold.failing * 1000)
          : null;
  return carried !== null && carried < own ? carried : own;
}

/**
 * How long API-Football itself has refused us for the day (T-1997), the shape
 * of `highlightly_refused` (T-1855, D-440) for the provider behind every
 * ingestion job. On 2026-11-21 it refused every request from about 10:30 to
 * 20:27 UTC (finding ops-2026-11-22-02): live scores, line-ups and results
 * stood still for ten hours, every run still finished `partial` -- so every
 * `ingest:<job>` saw movement -- and `request_budget`, measured against our
 * own ceiling of 70,000 rather than the provider's, read about 15 %. Nothing
 * said so.
 *
 * `degraded` at the first refusal: the day's refusal does not lift before the
 * provider's reset, so one is enough to know (a per-minute `rateLimit` is not
 * one; the adapter tells them apart). `failing` after fifteen minutes, the
 * `live` job's own `failing`: a match's worth of goals not shown. `ok` while
 * it serves us, and where it is not the source. After a restart, until the
 * provider is heard again (the live job asks every minute), it is `unknown`
 * (rule 3: not heard is not `ok`) -- unless a refusal is on record, whose
 * level and age are kept as `highlightly_refused` keeps them, so a rollout
 * reads no recovery; a renewed refusal is dated from the stored condition.
 *
 * The note compares the daily allowance the provider reports with its answers
 * with our ceiling (`API_FOOTBALL_DAILY_BUDGET`, 70,000 in production): a
 * ceiling above the allowance is one the provider reaches first, which is
 * what 2026-11-21 looked like (refused near 10.4k requests). The comparison
 * is the note's, not the level's.
 */
export const API_FOOTBALL_REFUSED_THRESHOLD: WatchdogThreshold = {
  unit: 'seconds',
  degraded: 1,
  failing: 15 * MINUTE,
};

/** What the ingestion boundary heard from API-Football about its day (T-1997). */
export type ApiFootballQuotaSeen =
  | { configured: false }
  | {
      configured: true;
      heard?: boolean;
      refusedSince?: Date | null;
      dailyLimit?: number | null;
      remainingToday?: number | null;
      reportedAt?: Date | null;
      /** Our own ceiling, `API_FOOTBALL_DAILY_BUDGET`; null when none is set. */
      budget?: number | null;
    };

/** The provider's reported allowance against our ceiling, in words. */
function allowanceNote(seen: Extract<ApiFootballQuotaSeen, { configured: true }>): string {
  const budget = seen.budget ?? null;
  const ours =
    budget === null
      ? 'no ceiling of our own is set (API_FOOTBALL_DAILY_BUDGET)'
      : `our ceiling API_FOOTBALL_DAILY_BUDGET is ${String(budget)}`;
  const limit = seen.dailyLimit ?? null;
  if (limit === null) {
    return `API-Football has not reported its daily allowance since the api started; ${ours}`;
  }
  const left =
    seen.remainingToday === null || seen.remainingToday === undefined
      ? ''
      : `, ${String(seen.remainingToday)} left`;
  const at = seen.reportedAt == null ? '' : ` at ${seen.reportedAt.toISOString()}`;
  const verdict =
    budget === null
      ? 'so its allowance is the only limit'
      : budget > limit
        ? `ABOVE the provider's allowance: the provider refuses first, by ${String(budget - limit)} requests`
        : 'within it';
  return `API-Football reports a daily allowance of ${String(limit)}${left}${at}; ${ours}, ${verdict}`;
}

export function apiFootballRefused(
  seen: ApiFootballQuotaSeen,
  now: Date,
  previous: { level: WatchdogLevel; since: Date; observed: number | null } | null = null,
): Reading {
  const key = 'api_football_refused';
  const threshold = API_FOOTBALL_REFUSED_THRESHOLD;
  if (!seen.configured) {
    return {
      key,
      level: 'ok',
      observed: null,
      threshold,
      note: 'API-Football is not this deployment’s source (INGESTION_SOURCE)',
    };
  }
  if (seen.heard === false) {
    // An open refusal keeps its level and age, so a restart reads no recovery
    // and the clock to `failing` carries; anything else is not known yet.
    const bad =
      previous !== null && (previous.level === 'degraded' || previous.level === 'failing');
    return {
      key,
      level: bad ? previous.level : 'unknown',
      observed: bad ? previous.observed : null,
      threshold,
      note: `API-Football not heard from since the api started (the live job asks every minute)${bad ? '; the refusal on record is kept' : ''}. ${allowanceNote(seen)}`,
    };
  }
  const own = seen.refusedSince ?? null;
  if (own === null) {
    return {
      key,
      level: 'ok',
      observed: 0,
      threshold,
      note: `API-Football answered the last request. ${allowanceNote(seen)}`,
    };
  }
  const since = refusedFrom(own, previous, threshold);
  const observed = Math.max(1, Math.round((now.getTime() - since.getTime()) / 1000));
  return {
    key,
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note: `API-Football has refused every request since ${since.toISOString()} (its daily limit: live scores, line-ups and results stand still until it lifts). ${allowanceNote(seen)}`,
  };
}

/**
 * Failed jobs on one BullMQ queue in the last hour: one is worth a look, three
 * is a job that keeps failing. An hour's window is also the hysteresis: the
 * condition recovers an hour after the last failure, not on the next tick.
 * A queue whose job runs less often than hourly is judged by
 * `standingFailures` instead (T-2266), given as `standing`.
 */
export const QUEUE_FAILURE_THRESHOLD: WatchdogThreshold = {
  unit: 'count',
  degraded: 1,
  failing: 3,
};

export function queueFailures(
  queue: string,
  seen:
    | { failedLastHour: number; poolWaitLastHour?: number; standing?: number | null }
    | { unreadable: string },
): Reading {
  const key = `jobs:${queue}`;
  const threshold = QUEUE_FAILURE_THRESHOLD;
  if ('unreadable' in seen) {
    return { key, level: 'unknown', observed: null, threshold, note: seen.unreadable };
  }
  // `null` for a queue that runs hourly or oftener.
  const standing = seen.standing ?? null;
  if (standing !== null) {
    return {
      key,
      level: levelOf(standing, threshold),
      observed: standing,
      threshold,
      note:
        standing > 0
          ? `failed ${queue} jobs that no later run has made good (it runs only every few hours, or once a day)`
          : `failed ${queue} jobs that no later run has made good`,
    };
  }
  const waited = seen.poolWaitLastHour ?? 0;
  return {
    key,
    level: levelOf(seen.failedLastHour, threshold),
    observed: seen.failedLastHour,
    threshold,
    note:
      waited > 0
        ? `failed ${queue} jobs in the last hour (and ${String(waited)} more that only waited too long for a database connection, counted under ${POOL_WAIT_KEY})`
        : `failed ${queue} jobs in the last hour`,
  };
}

/** What `standingFailures` reads of a BullMQ job. */
export interface FinishedJob {
  readonly name: string;
  readonly finishedOn?: number | undefined;
}

/**
 * The failures a slow schedule has not made good (T-2266). A daily job that
 * failed at 04:20 used to read "recovered" at 05:20, an hour without another
 * failure, though nothing had run since and the day's work was not done. Such
 * a failure stands until a later run of the same job completes, for whatever
 * reason it failed (a run lost to a full pool is lost all the same), and no
 * longer than `standsMs`: by then the next run is due and is judged itself.
 */
export function standingFailures(
  failed: readonly FinishedJob[],
  completed: readonly FinishedJob[],
  now: Date,
  standsMs: number,
): number {
  const lastGood = new Map<string, number>();
  for (const job of completed) {
    lastGood.set(job.name, Math.max(lastGood.get(job.name) ?? 0, job.finishedOn ?? 0));
  }
  return failed.filter((job) => {
    const at = job.finishedOn ?? 0;
    return at >= now.getTime() - standsMs && at > (lastGood.get(job.name) ?? 0);
  }).length;
}

/**
 * Jobs that failed in the last hour only because no database connection came
 * in time (T-2087, D-508 point 7): pg's "timeout exceeded when trying to
 * connect" and its kin (`isConnectionWaitMessage`), summed over the watched
 * queues. Workers run outside any request, so this is the jobs pool
 * (`DATABASE_JOBS_POOL_MAX`, `DATABASE_JOBS_POOL_WAIT_MS`) saturated, not the
 * provider or the job: on 2026-12-10 the `live` run failed 74 times this way
 * while the provider answered. Counted apart from `jobs:<queue>`, which keeps
 * every other failure, so a real live failure still raises it.
 *
 * One is worth a look (the jobs pool waits 30 s before giving up); five in
 * the hour is the live feed losing ticks to it, and, with the request pool
 * idle, D-508 point 6's reason to split the api. The hour is the hysteresis.
 */
export const POOL_WAIT_KEY = 'db_pool_wait';
export const POOL_WAIT_THRESHOLD: WatchdogThreshold = { unit: 'count', degraded: 1, failing: 5 };

export function poolWait(
  queues: readonly (
    { queue: string; poolWaitLastHour?: number } | { queue: string; unreadable: string }
  )[],
): Reading {
  const threshold = POOL_WAIT_THRESHOLD;
  const read = queues.filter(
    (q): q is { queue: string; poolWaitLastHour?: number } => !('unreadable' in q),
  );
  if (read.length === 0) {
    const reason = queues.find((q) => 'unreadable' in q);
    return {
      key: POOL_WAIT_KEY,
      level: 'unknown',
      observed: null,
      threshold,
      note: reason !== undefined && 'unreadable' in reason ? reason.unreadable : 'no queue read',
    };
  }
  const waited = read.filter((q) => (q.poolWaitLastHour ?? 0) > 0);
  const observed = waited.reduce((sum, q) => sum + (q.poolWaitLastHour ?? 0), 0);
  const where = waited.map((q) => `${q.queue} ${String(q.poolWaitLastHour)}`).join(', ');
  return {
    key: POOL_WAIT_KEY,
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note:
      observed > 0
        ? `jobs that failed in the last hour only waiting for a database connection (${where}): the jobs pool is saturated`
        : 'jobs that failed in the last hour only waiting for a database connection',
  };
}

/**
 * A queue's backlog (T-2045, D-494): seconds its waiting and delayed jobs
 * together have stayed at or above `WATCHDOG_QUEUE_BACKLOG_JOBS` (default
 * 200), `degraded` once that has lasted `WATCHDOG_QUEUE_BACKLOG_MINUTES`
 * (default 10) and `failing` at three times as long. Each job scheduler
 * holds one delayed job of its own (the ingestion queue about fifteen), so
 * the default is far above a quiet queue; a backlog that drains within the
 * window is a burst, not a stuck worker, and raises nothing.
 *
 * The start of the backlog is carried by the stored condition the way
 * `highlightly_refused` carries its refusal: after a restart
 * a queue that was `degraded` or `failing` keeps its level instead of
 * recovering for one tick and raising again.
 */
export interface QueueBacklogSettings {
  jobs: number;
  minutes: number;
}

export const DEFAULT_QUEUE_BACKLOG: QueueBacklogSettings = { jobs: 200, minutes: 10 };

/** Both env values whole and above zero, unset or empty for the default; else a boot error. */
export function queueBacklogFromEnv(env: NodeJS.ProcessEnv): QueueBacklogSettings {
  const read = (name: string, fallback: number): number => {
    const raw = (env[name] ?? '').trim();
    if (raw === '') return fallback;
    if (!/^\d+$/.test(raw) || Number(raw) === 0) {
      throw new Error(`${name} must be a whole number above zero, not "${raw}"`);
    }
    return Number(raw);
  };
  return {
    jobs: read('WATCHDOG_QUEUE_BACKLOG_JOBS', DEFAULT_QUEUE_BACKLOG.jobs),
    minutes: read('WATCHDOG_QUEUE_BACKLOG_MINUTES', DEFAULT_QUEUE_BACKLOG.minutes),
  };
}

export function queueBacklogThreshold(settings: QueueBacklogSettings): WatchdogThreshold {
  return {
    unit: 'seconds',
    degraded: settings.minutes * MINUTE,
    failing: 3 * settings.minutes * MINUTE,
  };
}

export interface QueueBacklogSeen {
  waiting: number;
  delayed: number;
  /** When this process first saw the depth at or above the threshold without a break; null when below. */
  overSince: Date | null;
}

export function queueBacklog(
  queue: string,
  seen: QueueBacklogSeen | { unreadable: string },
  now: Date,
  settings: QueueBacklogSettings,
  previous: { level: WatchdogLevel; since: Date } | null = null,
): Reading {
  const key = `backlog:${queue}`;
  const threshold = queueBacklogThreshold(settings);
  if ('unreadable' in seen) {
    return { key, level: 'unknown', observed: null, threshold, note: seen.unreadable };
  }
  const depth = seen.waiting + seen.delayed;
  const counts = `${String(depth)} jobs (${String(seen.waiting)} waiting, ${String(seen.delayed)} delayed)`;
  if (seen.overSince === null || depth < settings.jobs) {
    return {
      key,
      level: 'ok',
      observed: 0,
      threshold,
      note: `${counts}; the backlog line is ${String(settings.jobs)}`,
    };
  }
  // A stored level began `degraded` (or `failing`) seconds after the backlog did.
  const carried =
    previous === null || (previous.level !== 'degraded' && previous.level !== 'failing')
      ? null
      : new Date(previous.since.getTime() - threshold[previous.level] * 1000);
  const since = carried !== null && carried < seen.overSince ? carried : seen.overSince;
  const observed = Math.max(0, Math.round((now.getTime() - since.getTime()) / 1000));
  return {
    key,
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note: `${counts}, at or above ${String(settings.jobs)} since ${since.toISOString()}`,
  };
}

/**
 * A surge of 5xx answers from the API (T-2070, D-507): the share of this API
 * process's answers in the last `HTTP_5XX_WINDOW_MINUTES` that were 5xx,
 * `degraded` at 5 % and `failing` at 20 %, and only once at least
 * `HTTP_5XX_MIN_ERRORS` of them are 5xx, so a quiet night's one 500 in ten
 * answers wakes no one. The evidence: 2026-12-09 had no 5xx for twelve hours,
 * then 619 `busy` 503s in ten minutes (D-501) and, at Caddy, half of 7,138
 * requests in fifteen minutes; either is far past both lines. Once raised it
 * recovers only after the window has been calm on two ticks in a row
 * (`HTTP_5XX_CALM_TICKS`, T-2071), at the earliest about five minutes after
 * the surge.
 *
 * What it cannot see: answers Caddy or the web gave without asking the API --
 * a 502 because the web is down or swamped, a page the web failed to render --
 * are in Caddy's log only. A web page whose API reads failed shows here as
 * those reads' 5xx. The counts are this process's, from its start
 * (`since`); production runs one API process, the one this tick runs in.
 */
export const HTTP_5XX_THRESHOLD: WatchdogThreshold = {
  unit: 'percent',
  degraded: 5,
  failing: 20,
};
export const HTTP_5XX_WINDOW_MINUTES = 5;
export const HTTP_5XX_MIN_ERRORS = 20;
/**
 * The hysteresis (T-2071): once raised, `http_5xx` stays at least `degraded`
 * until the window has been calm -- fewer than half the floor (10) 5xx, or
 * under half the `degraded` share (2.5 %) -- on this many ticks in a row. A
 * night's trickle of about four 5xx a minute, whose window rocks between 19
 * and 21, raises once and does not recover and raise again every minute.
 */
export const HTTP_5XX_CALM_TICKS = 2;

export interface Http5xxSeen {
  answered: number;
  serverErrors: number;
  /** Of the 5xx, 503s: `busy` and upstreams named unavailable. */
  unavailable: number;
  since: Date;
  /** Ticks in a row, this one included, on which the window was calm (`http5xxCalm`); counted by the probe. */
  calmTicks?: number;
}

/** Below half of both lines: fewer than half the floor, or under half the `degraded` share. */
export function http5xxCalm(seen: Pick<Http5xxSeen, 'answered' | 'serverErrors'>): boolean {
  if (seen.serverErrors < HTTP_5XX_MIN_ERRORS / 2) return true;
  return (100 * seen.serverErrors) / seen.answered < HTTP_5XX_THRESHOLD.degraded / 2;
}

export function http5xx(
  seen: Http5xxSeen | { unreadable: string },
  now: Date,
  previous: { level: WatchdogLevel } | null = null,
): Reading {
  const key = 'http_5xx';
  const threshold = HTTP_5XX_THRESHOLD;
  if ('unreadable' in seen) {
    return { key, level: 'unknown', observed: null, threshold, note: seen.unreadable };
  }
  const share = seen.answered === 0 ? 0 : (100 * seen.serverErrors) / seen.answered;
  const observed = Math.round(share * 10) / 10;
  const minutes = Math.max(1, Math.round((now.getTime() - seen.since.getTime()) / 60_000));
  const counts =
    `${String(seen.serverErrors)} of ${String(seen.answered)} API answers in the last ` +
    `${String(minutes)} min were 5xx (${String(seen.unavailable)} of them 503)`;
  const level = seen.serverErrors < HTTP_5XX_MIN_ERRORS ? 'ok' : levelOf(observed, threshold);
  const raised = previous?.level === 'degraded' || previous?.level === 'failing';
  const calm = seen.calmTicks ?? 0;
  if (level === 'ok' && raised && calm < HTTP_5XX_CALM_TICKS) {
    return {
      key,
      level: 'degraded',
      observed,
      threshold,
      note: `${counts}; held until ${String(HTTP_5XX_CALM_TICKS)} calm ticks in a row (${String(calm)} so far)`,
    };
  }
  return {
    key,
    level,
    observed,
    threshold,
    note:
      level === 'ok'
        ? `${counts}; it takes ${String(HTTP_5XX_MIN_ERRORS)} to raise`
        : `${counts}; Caddy's own 502s are not counted here`,
  };
}

/**
 * Consecutive failed health checks of the model service, one a tick:
 * `degraded` at the first, `failing` at three in a row. The count is carried
 * from the previous tick's reading, so a single timeout is not an outage.
 */
export const MODEL_SERVICE_THRESHOLD: WatchdogThreshold = {
  unit: 'count',
  degraded: 1,
  failing: 3,
};

export function modelService(
  seen:
    | { configured: false }
    | { configured: true; ok: true }
    | { configured: true; ok: false; reason: string },
  previousObserved: number | null,
): Reading {
  const threshold = MODEL_SERVICE_THRESHOLD;
  if (!seen.configured) {
    return {
      key: 'model_service',
      level: 'unknown',
      observed: null,
      threshold,
      note: 'no model service is configured for this deployment',
    };
  }
  if (seen.ok) {
    return {
      key: 'model_service',
      level: 'ok',
      observed: 0,
      threshold,
      note: 'health check answered',
    };
  }
  const observed = (previousObserved ?? 0) + 1;
  return {
    key: 'model_service',
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note: seen.reason,
  };
}

/**
 * Seconds since Club Elo last answered (T-920, D-111): since the newest
 * snapshot that loaded, or, when none ever has, since the first failed ask.
 * The model service asks for yesterday's snapshot at most every six hours.
 *
 * `degraded` after three days: the forecasts are still made, from results
 * alone, and say so ("no Elo prior this time"), so this is worth a look, not
 * a wake-up. `failing` after fourteen, when the published model has gone a
 * fortnight without its long-term prior and D-111's own-records Elo (T-921)
 * or N-4's retirement of the source is the week's question.
 *
 * `ok` when the service is told not to ask (`MODEL_CLUBELO_REFRESH=off`):
 * a source retired on purpose is not a fault. `unknown` when the model service
 * does not answer (that is `model_service`'s condition), does not report the
 * source, or never asked it.
 */
export const ELO_SOURCE_THRESHOLD: WatchdogThreshold = {
  unit: 'seconds',
  degraded: 3 * 24 * HOUR,
  failing: 14 * 24 * HOUR,
};

export interface EloSourceSeen {
  refresh: boolean;
  /** D-162: no served version reads Club Elo; see `eloSourceRetired`. Absent from an older service. */
  retired?: boolean;
  state: 'recorded' | 'unreadable';
  last_succeeded_day: string | null;
  last_error: string | null;
  last_error_at: string | null;
  unanswered_since: string | null;
  detail: string | null;
}

export function eloSource(
  seen: { configured: false } | { unreadable: string } | { source: EloSourceSeen | null },
  now: Date,
): Reading {
  const key = 'elo_source';
  const threshold = ELO_SOURCE_THRESHOLD;
  const unknown = (note: string): Reading => ({
    key,
    level: 'unknown',
    observed: null,
    threshold,
    note,
  });
  if ('configured' in seen) return unknown('no model service is configured for this deployment');
  if ('unreadable' in seen) {
    return unknown(`the model service did not answer, so Club Elo's state is not known`);
  }
  const source = seen.source;
  if (source === null) return unknown('the model service does not report Club Elo');
  if (!source.refresh) {
    return {
      key,
      level: 'ok',
      observed: null,
      threshold,
      note: 'Club Elo is not asked on this deployment (MODEL_CLUBELO_REFRESH=off)',
    };
  }
  if (source.state === 'unreadable') {
    return unknown(`the training store did not answer: ${source.detail ?? 'no detail'}`);
  }
  if (source.unanswered_since === null) return unknown('Club Elo has not been asked yet');

  const observed = Math.max(
    0,
    Math.round((now.getTime() - new Date(source.unanswered_since).getTime()) / 1000),
  );
  const answered =
    source.last_succeeded_day === null
      ? 'Club Elo has never answered here'
      : `Club Elo last answered for ${source.last_succeeded_day}`;
  const error =
    source.last_error === null
      ? ''
      : `; last error${source.last_error_at === null ? '' : ` ${source.last_error_at.slice(0, 16).replace('T', ' ')} UTC`}${detailOf(source.last_error)}`;
  return { key, level: levelOf(observed, threshold), observed, threshold, note: answered + error };
}

/**
 * Club Elo retired (D-162, T-947): from the promotion that replaces
 * `dixon-coles-elo@0.1.0`, no version the model service serves reads it and
 * the service says `retired`. The condition then goes: an incident still open
 * is closed by this one `ok`, and a condition with none is removed from the
 * watchdog (`retiredConditions` in `readings.ts`), so the System page's line
 * goes with it.
 */
export function eloSourceRetired(): Reading {
  return {
    key: 'elo_source',
    level: 'ok',
    observed: null,
    threshold: ELO_SOURCE_THRESHOLD,
    note: 'Club Elo is retired (D-162): no model version reads it any more',
  };
}

/**
 * How many ranges differ between the list Caddy enforces
 * (`deploy/cloudflare-ranges.caddy`) and the one Cloudflare publishes
 * (T-930, D-112), compared once a week. Any difference is `failing`, like
 * T-1165's candidate: a range Cloudflare added and we lack refuses real
 * readers, and a range it dropped and we still allow is an address that can
 * reach the origin without Cloudflare again. The note names every range.
 *
 * `ok` when the check is off on this deployment (`CLOUDFLARE_RANGES_CHECK`,
 * on only in production, where Caddy enforces the list). `unknown` when
 * Cloudflare's lists did not answer, or answered something that is not a list.
 */
export const CLOUDFLARE_RANGES_THRESHOLD: WatchdogThreshold = {
  unit: 'count',
  degraded: 1,
  failing: 1,
};

export type CloudflareRangesSeen =
  | { configured: false }
  | { unreadable: string; at: Date }
  | { notCommitted: string[]; noLongerPublished: string[]; at: Date };

export function cloudflareRanges(seen: CloudflareRangesSeen): Reading {
  const key = 'cloudflare_ranges';
  const threshold = CLOUDFLARE_RANGES_THRESHOLD;
  if ('configured' in seen) {
    return {
      key,
      level: 'ok',
      observed: null,
      threshold,
      note: 'not compared on this deployment (CLOUDFLARE_RANGES_CHECK=off)',
    };
  }
  const when = seen.at.toISOString().slice(0, 16).replace('T', ' ');
  if ('unreadable' in seen) {
    return {
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note: `Cloudflare's published ranges could not be read at ${when} UTC${detailOf(seen.unreadable)}`,
    };
  }
  const observed = seen.notCommitted.length + seen.noLongerPublished.length;
  const parts: string[] = [];
  if (seen.notCommitted.length > 0) {
    parts.push(
      `published and not in deploy/cloudflare-ranges.caddy: ${seen.notCommitted.join(' ')}`,
    );
  }
  if (seen.noLongerPublished.length > 0) {
    parts.push(
      `in deploy/cloudflare-ranges.caddy and no longer published: ${seen.noLongerPublished.join(' ')}`,
    );
  }
  return {
    key,
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note:
      observed === 0
        ? `the committed list matches Cloudflare's (compared ${when} UTC)`
        : `${parts.join('; ')} (compared ${when} UTC)`,
  };
}

/**
 * The share of the last 24 hours' forecasts a candidate in shadow stored
 * nothing for (T-1165): the call to it failed, which is logged as
 * `forecast.shadow_failed` with the reason. A refusal is an answer and is not
 * counted. Raised only when it failed on every forecast of the day -- one
 * failed call among answers is a timeout, and a candidate is off the
 * critical path by construction (D-140) -- so `degraded` and `failing` are
 * both 100 %. It recovers on the first forecast it answers.
 *
 * `unknown` when it has never answered: nothing is stored, so there is no day
 * to judge and "zero failures" would be a lie; the System page says so. `ok`
 * with no forecast asked of it in the day, and when it has left shadow (so an
 * incident open for it closes).
 */
export const CANDIDATE_SHADOW_THRESHOLD: WatchdogThreshold = {
  unit: 'percent',
  degraded: 100,
  failing: 100,
};

export function candidateShadow(
  version: string,
  seen:
    | { state: 'in_shadow'; health: CandidateShadowHealth | undefined }
    | { state: 'left' }
    | { state: 'unreadable'; reason: string },
): Reading {
  const key = `candidate:${version}`;
  const threshold = CANDIDATE_SHADOW_THRESHOLD;
  if (seen.state === 'left') {
    return { key, level: 'ok', observed: null, threshold, note: 'no longer in shadow' };
  }
  if (seen.state === 'unreadable') {
    return { key, level: 'unknown', observed: null, threshold, note: seen.reason };
  }
  const health = seen.health;
  if (health === undefined || health.first_answered_at === null) {
    return {
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note: 'in shadow and has never answered: no shadow forecast is stored for it',
    };
  }
  const { asked, failed } = health.day;
  if (asked === 0) {
    return {
      key,
      level: 'ok',
      observed: null,
      threshold,
      note: 'no forecast was asked of it in the last 24 hours',
    };
  }
  // Floored, so 99.6 % is not read as every forecast.
  const observed = Math.floor((failed * 100) / asked);
  return {
    key,
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note: `${String(failed)} of ${String(asked)} forecasts in the last 24 hours stored nothing for it (the reason is logged as forecast.shadow_failed)`,
  };
}

/**
 * The share of one channel's deliveries in the last hour that failed, once
 * there are at least `DELIVERY_MIN_ATTEMPTS` to judge: `degraded` at 25 %,
 * `failing` at 75 %. A push that fails because a member's browser dropped its
 * subscription is ordinary; a quarter of them failing is not.
 */
export const DELIVERY_THRESHOLD: WatchdogThreshold = {
  unit: 'percent',
  degraded: 25,
  failing: 75,
};
export const DELIVERY_MIN_ATTEMPTS = 3;
/** How many of the newest outcomes the probe hands on, newest first (T-1967). */
export const DELIVERY_RECENT_KEPT = 10;

/**
 * One channel as the probe saw it: the outcomes of the last hour, the newest
 * outcomes of the last day newest first (`recent`), and for e-mail whether
 * the newest sign-up, verification or reset mail of the last day failed
 * (`accountMailFailing`). E-mail counts those account mails beside the
 * notifications: one channel carries both (D-073).
 */
export type DeliverySeen =
  | { configured: false }
  | {
      configured: true;
      sent: number;
      failed: number;
      /** Optional so a probe written before T-1967 still type-checks; absent reads as none. */
      recent?: readonly ('sent' | 'failed')[];
      accountMailFailing?: boolean;
    };

/** The newest run of one outcome: `['failed', 'failed', 'sent']` is two failures in a row. */
function newestRun(recent: readonly ('sent' | 'failed')[]): {
  outcome: 'sent' | 'failed' | null;
  length: number;
} {
  const outcome = recent[0] ?? null;
  let length = 0;
  while (length < recent.length && recent[length] === outcome) length += 1;
  return { outcome, length };
}

/**
 * With hysteresis (T-1967): a run of failures raises one incident, and it
 * recovers once, on evidence that the channel carries again, never because
 * the hour went quiet. Before, three failures raised `failing` and an hour
 * later "2 deliveries, too few to judge" read as `ok`: nineteen raises and
 * nineteen recoveries in a week for one fault that never went away.
 *
 * 1. Three or more deliveries in the last hour: judged by the failed share.
 * 2. Otherwise, the newest three or more failed in a row (however spread over
 *    the day): `failing`.
 * 3. Otherwise, with an incident open: `ok` only when the newest three were
 *    sent in a row; until then the level is held (too few to judge is not a
 *    recovery). A condition that could not be read stays `unknown`.
 * 4. Otherwise: `ok`, too few to judge.
 *
 * For e-mail, while the newest sign-up, verification or reset mail failed the
 * condition does not recover (rules 1 and 3): a member who cannot verify or
 * reset is the failure that matters most, and the channel is not well while
 * it lasts.
 */
export function deliveryChannel(
  channel: 'email' | 'push',
  seen: DeliverySeen,
  previous: {
    level: WatchdogLevel;
    observed: number | null;
    incidentId: number | null;
  } | null = null,
): Reading {
  const key = `delivery:${channel}`;
  const threshold = DELIVERY_THRESHOLD;
  if (!seen.configured) {
    return {
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note: `no ${channel} provider is configured; notifications stay in the product`,
    };
  }
  const bad = (level: WatchdogLevel): boolean => level === 'degraded' || level === 'failing';
  const open = previous !== null && (previous.incidentId !== null || bad(previous.level));
  const account = seen.accountMailFailing === true;
  const accountNote = account ? '; the newest sign-up, verification or reset mail failed' : '';
  const run = newestRun(seen.recent ?? []);
  const attempts = seen.sent + seen.failed;
  const hold = (why: string): Reading => ({
    key,
    level: previous !== null && bad(previous.level) ? previous.level : 'unknown',
    observed: previous?.observed ?? null,
    threshold,
    note: `${why}; held until ${DELIVERY_MIN_ATTEMPTS} in a row are sent${accountNote}`,
  });

  if (attempts >= DELIVERY_MIN_ATTEMPTS) {
    const observed = Math.round((1000 * seen.failed) / attempts) / 10;
    const level = levelOf(observed, threshold);
    const note = `${seen.failed} of ${attempts} deliveries failed in the last hour`;
    if (level === 'ok' && open && account) return hold(note);
    return { key, level, observed, threshold, note: note + accountNote };
  }
  if (run.outcome === 'failed' && run.length >= DELIVERY_MIN_ATTEMPTS) {
    return {
      key,
      level: 'failing',
      observed: 100,
      threshold,
      note: `the newest ${run.length} deliveries failed in a row (${attempts} in the last hour)${accountNote}`,
    };
  }
  if (open) {
    if (run.outcome === 'sent' && run.length >= DELIVERY_MIN_ATTEMPTS && !account) {
      return {
        key,
        level: 'ok',
        observed: 0,
        threshold,
        note: `the newest ${run.length} deliveries were sent in a row`,
      };
    }
    return hold(`${attempts} deliveries in the last hour, too few to judge`);
  }
  return {
    key,
    level: 'ok',
    observed: null,
    threshold,
    note: `${attempts} deliveries in the last hour, too few to judge${accountNote}`,
  };
}

/**
 * Data-quality findings about a live match (T-821, D-097): open, unreviewed
 * findings about a match live or kicked off in the last six hours, open for
 * ten minutes or more (the data-quality boundary counts them). One is a match
 * whose page contradicts itself right now; three is a feed doing it widely.
 * A short line-up on a live match, or in a season whose line-ups are declared
 * limited or delayed, is not counted (T-1873, D-447): the page lists it.
 *
 * `unknown` when the sweep has never run or its newest run is older than
 * three of its five-minute intervals: no findings from a sweep that stopped is
 * not a clean bill (rule 4). A sweep that keeps failing is `jobs:data-quality`.
 */
export const DATA_QUALITY_THRESHOLD: WatchdogThreshold = {
  unit: 'count',
  degraded: 1,
  failing: 3,
};
export const DATA_QUALITY_STALE_SECONDS = 15 * MINUTE;

export function dataQuality(seen: { open: number; sweptAt: Date | null }, now: Date): Reading {
  const threshold = DATA_QUALITY_THRESHOLD;
  if (seen.sweptAt === null) {
    return {
      key: 'data_quality',
      level: 'unknown',
      observed: null,
      threshold,
      note: 'the data-quality checks have not run yet',
    };
  }
  const age = Math.round((now.getTime() - seen.sweptAt.getTime()) / 1000);
  if (age > DATA_QUALITY_STALE_SECONDS) {
    return {
      key: 'data_quality',
      level: 'unknown',
      observed: null,
      threshold,
      note: `the newest data-quality sweep is ${Math.floor(age / MINUTE)} minutes old`,
    };
  }
  return {
    key: 'data_quality',
    level: levelOf(seen.open, threshold),
    observed: seen.open,
    threshold,
    note: 'open, unreviewed findings about a match live or kicked off in the last six hours',
  };
}

/**
 * Covered matches kicking off in the next 48 hours with no forecast the model
 * made (T-1997; the model scientist's launch review of 2026-11-30, item 12:
 * forecasts can stop silently, and the pages then say "not computed yet").
 * Covered is what `ForecastService.compute` puts to the model: a competition
 * with a football-data division, or a match between clubs of different
 * leagues (D-085), with both sides known. A version the model declined in its
 * own words is its answer, not a gap; our side's `model_unreachable` or
 * `contract_violation` is one, because nothing asks again on its own. A match
 * is counted once the forecast tick has had half an hour for it (six of its
 * five-minute runs) since it was stored or last changed -- a reschedule into
 * the window starts the half hour again: the tick once "succeeded" for weeks
 * while writing nothing (`ingestion-scheduler.service.ts`, `dispatch`).
 *
 * One is worth a look (`degraded`); three is the tick or the model failing
 * widely (`failing`) -- on 2026-11-30 every one of 84 matches in the next 72
 * hours had one. Read only while the model service answers its health check:
 * when it does not, `model_service` says so and this is `unknown`, so the
 * outage itself raises one alert, not two. It can raise a later one: a match
 * whose early version was written `model_unreachable` during the outage is
 * not asked again on its own (`dueKind`, `forecast-triggers.ts`), so it is
 * counted when it comes within 48 hours, possibly days after the outage. That
 * alert is true -- the page has no forecast -- and its note says how many of
 * the gap are such leftovers, which an administrator asks again
 * (docs/19-launch-runbook.md, section 7). The note adds the gaps from 48 hours
 * to the end of the early window (7 days), where a stopped tick shows first.
 */
export const FORECAST_GAP_THRESHOLD: WatchdogThreshold = {
  unit: 'count',
  degraded: 1,
  failing: 3,
};
export const FORECAST_GAP_HORIZON_SECONDS = 48 * HOUR;
export const FORECAST_GAP_GRACE_SECONDS = 30 * MINUTE;

/** Covered matches without a forecast the model made (T-1997). */
export interface ForecastGapSeen {
  /** Kicking off in the next 48 hours. */
  gap: number;
  /** The soonest of those. */
  firstKickoff: Date | null;
  /**
   * Of the gap, those holding only our side's failed ask (`model_unreachable`,
   * `contract_violation`): an outage's leftovers. Absent reads as none.
   */
  unreachable?: number;
  /** From 48 hours to the end of the early window. */
  later: number;
}

export function forecastGap(
  seen: ForecastGapSeen,
  model:
    | { configured: false }
    | { configured: true; ok: true }
    | { configured: true; ok: false; reason: string },
): Reading {
  const key = 'forecast_gap';
  const threshold = FORECAST_GAP_THRESHOLD;
  if (!model.configured) {
    return {
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note: 'no model service is configured for this deployment',
    };
  }
  if (!model.ok) {
    return {
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note: 'the model service does not answer its health check (model_service); the gap is read while it does',
    };
  }
  const later = seen.later > 0 ? `; ${String(seen.later)} more from 48 hours to 7 days ahead` : '';
  const unreachable = seen.unreachable ?? 0;
  const leftovers =
    unreachable > 0
      ? `; ${String(unreachable)} of them asked while the model could not answer, and not asked again since (re-ask: docs/19-launch-runbook.md, section 7)`
      : '';
  return {
    key,
    level: levelOf(seen.gap, threshold),
    observed: seen.gap,
    threshold,
    note:
      seen.gap === 0
        ? `every covered match in the next 48 hours has a forecast the model made${later}`
        : `covered matches kicking off in the next 48 hours with no forecast the model made, the first at ${seen.firstKickoff?.toISOString() ?? '?'}${leftovers}${later}`,
  };
}

/**
 * Seconds the oldest open report -- about a member or a group, the two queues
 * `/admin/moderation` shows -- has waited (T-1997; the content-community
 * launch review of 2026-11-30, item 2). Nothing tells a moderator that a
 * report arrived: the queue is seen only when someone opens /admin/moderation,
 * and a report could wait more than 48 hours. This condition is how it
 * reaches an administrator: its `raised` event is a `system_alert` like every
 * other (T-802: the inbox, Web Push, and e-mail where this deployment has it).
 *
 * `degraded` at 12 hours: a report filed at any hour reaches an administrator
 * within half a day. `failing` at 48 hours, the wait the review found
 * possible, when "a person reads every report" (docs/13-policy.md) is plainly
 * not being kept. `ok`, 0, with nothing open.
 */
export const MODERATION_WAITING_THRESHOLD: WatchdogThreshold = {
  unit: 'seconds',
  degraded: 12 * HOUR,
  failing: 48 * HOUR,
};

/** The open reports about members and groups (T-1997). */
export interface ModerationQueueSeen {
  open: number;
  /** Open longer than `MODERATION_WAITING_THRESHOLD.degraded`. */
  waiting: number;
  oldestAt: Date | null;
}

export function moderationWaiting(seen: ModerationQueueSeen, now: Date): Reading {
  const key = 'moderation_waiting';
  const threshold = MODERATION_WAITING_THRESHOLD;
  if (seen.open === 0 || seen.oldestAt === null) {
    return { key, level: 'ok', observed: 0, threshold, note: 'no report is waiting' };
  }
  const observed = Math.max(0, Math.round((now.getTime() - seen.oldestAt.getTime()) / 1000));
  return {
    key,
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note:
      `${String(seen.open)} open report${seen.open === 1 ? '' : 's'} about members or groups, ` +
      `${String(seen.waiting)} waiting more than ${String(threshold.degraded / HOUR)} hours; ` +
      `the oldest was filed ${seen.oldestAt.toISOString()} (/admin/moderation)`,
  };
}

/**
 * What `backup_run` says about one kind of run (T-805): the newest successful
 * one, and the newest of any outcome. `newest: null` means nothing was ever
 * recorded on this deployment. `skipped` is the newest run that did nothing
 * where that is no success (`practice` alone, T-2507): it is in neither.
 */
export interface RunRecord {
  lastSucceededAt: Date | null;
  newest: { at: Date; ok: boolean; detail: string | null } | null;
  skipped?: { at: Date; detail: string | null } | null;
}

const DAY = 24 * HOUR;
const NOTE_DETAIL = 300;

function detailOf(detail: string | null): string {
  if (detail === null || detail === '') return '';
  return `: ${detail.length > NOTE_DETAIL ? `${detail.slice(0, NOTE_DETAIL)}...` : detail}`;
}

/**
 * Seconds since the newest successful backup. The backup runs daily
 * (D-032), so `degraded` at 26 hours (one missed day, with slack for a slow
 * one) and `failing` at 50 (two). A newest run that failed is at least
 * `degraded` at once (T-805, D-101): a failed backup reaches an administrator
 * within minutes, not a day later when the age catches up.
 *
 * `unknown` when nothing was ever recorded here -- a development machine, or a
 * server whose timer is not installed -- rather than `ok` because nothing
 * said otherwise; `undefined` when the record itself could not be read.
 */
export const BACKUP_THRESHOLD: WatchdogThreshold = {
  unit: 'seconds',
  degraded: 26 * HOUR,
  failing: 50 * HOUR,
};

/**
 * Postgres's WAL archiver as `pg_stat_archiver` reports it (T-845, D-157):
 * point-in-time recovery is only as good as the newest segment archived.
 * `waiting` is the finished segments not yet archived (null when it cannot
 * be told, as during recovery).
 */
export interface WalArchiveRecord {
  on: boolean;
  lastArchivedAt: Date | null;
  lastFailedAt: Date | null;
  lastFailedWal: string | null;
  waiting: number | null;
}

/**
 * How long finished WAL may wait to be archived. Postgres switches segments at
 * least every five minutes (`archive_timeout`) and the shipper runs every five
 * (`fmip-wal-ship.timer`); `wal-archive.sh` refuses once a spooled segment has
 * waited 30 minutes. So `degraded` at 30 minutes (the recovery point has
 * slipped past what D-157 promises) and `failing` at two hours (pg_wal is
 * growing on the server's disk).
 */
export const WAL_ARCHIVE_THRESHOLD: WatchdogThreshold = {
  unit: 'seconds',
  degraded: 30 * MINUTE,
  failing: 2 * HOUR,
};

/**
 * The WAL archiver's part of the `backup` condition: null while archiving is
 * off (the daily dump is then the whole story), else a level and a note.
 */
export function walArchive(
  seen: WalArchiveRecord | undefined,
  now: Date,
): { level: WatchdogLevel; note: string } | null {
  if (seen === undefined || !seen.on) return null;
  const threshold = WAL_ARCHIVE_THRESHOLD;
  const age =
    seen.lastArchivedAt === null
      ? null
      : Math.max(0, Math.round((now.getTime() - seen.lastArchivedAt.getTime()) / 1000));
  const minutes = (s: number): string => `${Math.floor(s / MINUTE)} min`;
  const failingNow =
    seen.lastFailedAt !== null &&
    (seen.lastArchivedAt === null || seen.lastFailedAt > seen.lastArchivedAt);
  if (failingNow) {
    const byAge = age === null ? 'degraded' : levelOf(age, threshold);
    return {
      level: byAge === 'failing' ? 'failing' : 'degraded',
      note:
        `WAL archiving is failing (${seen.lastFailedWal ?? 'a segment'} was refused` +
        `${age === null ? ', none archived yet' : `; the newest archived is ${minutes(age)} old`})` +
        ': is fmip-wal-ship.timer running? docs/07-backups.md',
    };
  }
  if (age !== null && (seen.waiting ?? 0) > 0) {
    const level = levelOf(age, threshold);
    if (level !== 'ok') {
      return {
        level,
        note: `${seen.waiting} WAL segment(s) waiting to be archived; the newest archived is ${minutes(age)} old`,
      };
    }
  }
  return {
    level: 'ok',
    note:
      age === null
        ? 'point-in-time recovery: no WAL segment archived yet'
        : `point-in-time recovery: newest WAL segment archived ${minutes(age)} ago`,
  };
}

const LEVEL_RANK: Record<WatchdogLevel, number> = { ok: 0, unknown: 1, degraded: 2, failing: 3 };

/**
 * The `backup` condition: the daily dump (below) and, when point-in-time
 * recovery is on, the WAL archiver (T-845, D-157). The worse of the two
 * decides the level; `observed` stays the dump's age, which is what the
 * threshold is stated in.
 */
export function backup(seen: RunRecord | undefined, now: Date, wal?: WalArchiveRecord): Reading {
  const dump = dumpBackup(seen, now);
  const archive = walArchive(wal, now);
  if (archive === null) return dump;
  if (LEVEL_RANK[archive.level] > LEVEL_RANK[dump.level]) {
    return { ...dump, level: archive.level, note: archive.note };
  }
  return { ...dump, note: `${dump.note ?? ''}; ${archive.note}` };
}

function dumpBackup(seen: RunRecord | undefined, now: Date): Reading {
  const threshold = BACKUP_THRESHOLD;
  if (seen === undefined) {
    return {
      key: 'backup',
      level: 'unknown',
      observed: null,
      threshold,
      note: 'the backup record could not be read',
    };
  }
  if (seen.newest === null) {
    return {
      key: 'backup',
      level: 'unknown',
      observed: null,
      threshold,
      note: 'no backup has recorded a result on this deployment (is fmip-backup.timer installed? docs/07-backups.md)',
    };
  }
  if (seen.lastSucceededAt === null) {
    return {
      key: 'backup',
      level: 'failing',
      observed: null,
      threshold,
      note: `no successful backup on record; the newest run failed${detailOf(seen.newest.detail)}`,
    };
  }
  const observed = Math.max(0, Math.round((now.getTime() - seen.lastSucceededAt.getTime()) / 1000));
  const level = levelOf(observed, threshold);
  if (!seen.newest.ok) {
    return {
      key: 'backup',
      level: level === 'failing' ? 'failing' : 'degraded',
      observed,
      threshold,
      note: `the newest backup failed${detailOf(seen.newest.detail)}`,
    };
  }
  return {
    key: 'backup',
    level,
    observed,
    threshold,
    note: 'seconds since the newest successful backup',
  };
}

/**
 * The off-provider remote's size against its cap (T-1997). The remote is
 * Backblaze B2's free tier: 10 GB of storage (decimal), for the dumps,
 * `media/` and the point-in-time base together. On 2026-11-02 it filled and
 * the day's upload failed (T-1724). `BACKUP_REMOTE_BUDGET_GB` (7 GiB, D-259)
 * prunes dumps to fit, but the media and the weekly base are added after the
 * prune and three dumps are kept whatever their size, so the cap can still be
 * reached. The size is what `backup.sh` measured on the remote at the end of
 * its run (`backup_run.remote_bytes`).
 *
 * `degraded` at 80 %: under 2 GB left, less than two of 2026-11-30's dumps
 * (1,198,253,126 bytes). `failing` at 90 %: under 1 GB left, so the next
 * dump does not fit and its upload fails as on 2026-11-02. `unknown` when no
 * backup recorded the size (a local-only run, or a script from before
 * T-1997), or when the newest size is older than `backup`'s own `failing`
 * (50 hours): yesterday's size is not today's (rule 4).
 */
export const BACKUP_REMOTE_CAP_BYTES = 10_000_000_000;
export const BACKUP_SIZE_THRESHOLD: WatchdogThreshold = {
  unit: 'percent',
  degraded: 80,
  failing: 90,
};

/** The newest remote size a backup recorded (T-1997). */
export interface BackupSizeRecord {
  bytes: number;
  at: Date;
}

const gigabytes = (bytes: number): string => `${(bytes / 1e9).toFixed(2)} GB`;

export function backupSize(seen: BackupSizeRecord | null | undefined, now: Date): Reading {
  const key = 'backup_size';
  const threshold = BACKUP_SIZE_THRESHOLD;
  if (seen === undefined) {
    return {
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note: 'the size the backup recorded could not be read',
    };
  }
  if (seen === null) {
    return {
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note: 'no backup has recorded the off-provider size (a local-only backup, or backup.sh from before T-1997)',
    };
  }
  const age = Math.round((now.getTime() - seen.at.getTime()) / 1000);
  if (age > BACKUP_THRESHOLD.failing) {
    return {
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note: `the newest size, ${gigabytes(seen.bytes)}, was measured ${String(Math.floor(age / HOUR))} hours ago; the backup is late (see backup)`,
    };
  }
  const observed = Math.round((1000 * seen.bytes) / BACKUP_REMOTE_CAP_BYTES) / 10;
  return {
    key,
    level: levelOf(observed, threshold),
    observed,
    threshold,
    note: `${gigabytes(seen.bytes)} of the off-provider remote's 10 GB cap, measured by the backup of ${seen.at.toISOString()}`,
  };
}

/**
 * Seconds since the newest restore drill that passed (T-805, D-101). The
 * drill runs on the first Monday of each month (`fmip-restore-drill.timer`),
 * so at most five weeks apart: `degraded` past 35 days (one drill missed),
 * `failing` past 70 (two). A newest drill that failed is `failing` whatever
 * its age: the off-provider copy did not restore, and that is the week's
 * first task (docs/07-backups.md).
 */
export const RESTORE_DRILL_THRESHOLD: WatchdogThreshold = {
  unit: 'seconds',
  degraded: 35 * DAY,
  failing: 70 * DAY,
};

export function restoreDrill(seen: RunRecord | undefined, now: Date): Reading {
  const threshold = RESTORE_DRILL_THRESHOLD;
  const key = 'restore_drill';
  if (seen === undefined) {
    return {
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note: 'the restore drill record could not be read',
    };
  }
  if (seen.newest === null) {
    return {
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note: 'no restore drill has recorded a result on this deployment (is fmip-restore-drill.timer installed? docs/07-backups.md)',
    };
  }
  const observed =
    seen.lastSucceededAt === null
      ? null
      : Math.max(0, Math.round((now.getTime() - seen.lastSucceededAt.getTime()) / 1000));
  if (!seen.newest.ok) {
    return {
      key,
      level: 'failing',
      observed,
      threshold,
      note: `the newest restore drill failed${detailOf(seen.newest.detail)}`,
    };
  }
  return {
    key,
    level: levelOf(observed ?? 0, threshold),
    observed,
    threshold,
    note: 'seconds since the newest restore drill that passed',
  };
}

/**
 * The host's data jobs (T-2123, D-517), moved from the maintainer's PC to
 * systemd timers on the server (scripts/data-jobs/). Each run, pass, skip or
 * fail, writes a row in `backup_run` under its own kind, so the age measured
 * is the time since the job last ran to its end, whatever it decided.
 * `person_adoption` runs daily: `degraded` past two days and an hour (one
 * missed run with slack), `failing` past four. `training_aliases` runs on Mondays: `degraded`
 * past eight days, `failing` past fifteen. `practice` (T-2506, T-2507) runs
 * twice a day, and a match it has no row for before kick-off is missed for
 * good: `degraded` past a day and an hour, so that the second of two runs has
 * the time to end, and `failing` past two days. A newest run that failed is at
 * least `degraded` at once: its note says why. What `person_adoption` skips by
 * its own rules is a run like any other. A job skipped for a rollout did
 * nothing: the age goes on, and a failure stays one (T-2507, T-2520).
 */
export type DataJobKind = 'person_adoption' | 'training_aliases' | 'practice';

export const DATA_JOB_THRESHOLDS: Record<DataJobKind, WatchdogThreshold> = {
  person_adoption: { unit: 'seconds', degraded: 2 * DAY + HOUR, failing: 4 * DAY },
  training_aliases: { unit: 'seconds', degraded: 8 * DAY, failing: 15 * DAY },
  practice: { unit: 'seconds', degraded: DAY + HOUR, failing: 2 * DAY },
};

const DATA_JOB_TIMER: Record<DataJobKind, string> = {
  person_adoption: 'fmip-person-adoption.timer',
  training_aliases: 'fmip-training-aliases.timer',
  practice: 'fmip-practice.timer',
};

export function dataJob(kind: DataJobKind, seen: RunRecord | undefined, now: Date): Reading {
  const threshold = DATA_JOB_THRESHOLDS[kind];
  const key = kind;
  if (seen === undefined) {
    return {
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note: 'the job record could not be read',
    };
  }
  const { skipped = null } = seen;
  if (seen.newest === null && skipped !== null) {
    return {
      key,
      level: 'degraded',
      observed: null,
      threshold,
      note: `no run has done its work yet${detailOf(skipped.detail)}`,
    };
  }
  if (seen.newest === null) {
    return {
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note: `no run has recorded a result on this deployment (is ${DATA_JOB_TIMER[kind]} installed? scripts/data-jobs/)`,
    };
  }
  const observed =
    seen.lastSucceededAt === null
      ? null
      : Math.max(0, Math.round((now.getTime() - seen.lastSucceededAt.getTime()) / 1000));
  const byAge = observed === null ? 'failing' : levelOf(observed, threshold);
  const since =
    skipped !== null && skipped.at > seen.newest.at
      ? `; the one after it did nothing${detailOf(skipped.detail)}`
      : '';
  if (!seen.newest.ok) {
    return {
      key,
      level: byAge === 'failing' ? 'failing' : 'degraded',
      observed,
      threshold,
      note: `the newest run failed${detailOf(seen.newest.detail)}${since}`,
    };
  }
  return {
    key,
    level: byAge,
    observed,
    threshold,
    note: `seconds since the newest run that finished${detailOf(seen.newest.detail)}${since}`,
  };
}

/**
 * What the six-hourly check from the maintainer's PC looked for by hand until
 * T-2515 (D-664): each was a query and a rule, so the server asks itself.
 *
 * `ingest_errors` is a job repeating an error nobody expects. A run that ends
 * `partial` is usual -- a person waiting for adoption does it every match
 * day -- so the usual parts are set aside (`EXPECTED_INGEST_ERRORS`), and of
 * the rest one kind must come back: a single timeout is the provider's own
 * bad minute. In the nine days to 2027-01-01 no kind came twice.
 */
export const INGEST_ERRORS_WINDOW_HOURS = 6;
export const INGEST_ERRORS_THRESHOLD: WatchdogThreshold = {
  unit: 'count',
  degraded: 3,
  failing: 12,
};
/**
 * Parts of a run's error that another condition or a person's queue already
 * holds, as Postgres regular expressions.
 */
export const EXPECTED_INGEST_ERRORS: readonly string[] = [
  // People and grounds waiting for the daily adoption (`person_adoption`).
  'provider ids have no mapping and are queued for review',
  // A deploy or a restart, in the API's own words (`ingest-runs.service.ts`).
  '^interrupted: ',
  // The provider never sent this match's line-ups.
  '(no lineup|no line-up) for (fixture|match)',
  // `api_football_refused` and `highlightly_refused`, which leave the ceiling
  // of a minute alone: that one is said here.
  'quota: (?!rateLimit)',
  // Our own ceiling for bulk jobs, met by design (D-183).
  '^budget: ',
  // `db_pool_wait`.
  'timeout exceeded when trying to connect',
  // `table_behind`, which waits until the gap has lasted.
  ': provider [0-9]+ played, we (have|hold)',
];

/** One kind of error a job repeated: its numbers and ids taken out. */
export interface IngestErrorSeen {
  job: string;
  kind: string;
  /** One of them in full: what its numbers were is what a person asks first. */
  sample: string;
  runs: number;
}

export function ingestErrors(seen: readonly IngestErrorSeen[]): Reading {
  const [worst] = [...seen].sort((a, b) => b.runs - a.runs);
  const observed = worst?.runs ?? 0;
  const within = `in the last ${String(INGEST_ERRORS_WINDOW_HOURS)} hours`;
  return {
    key: 'ingest_errors',
    level: levelOf(observed, INGEST_ERRORS_THRESHOLD),
    observed,
    threshold: INGEST_ERRORS_THRESHOLD,
    note:
      worst === undefined
        ? `no job met an error nobody expects ${within}`
        : `runs of the ${worst.job} job with the same unexpected error ${within}: ${worst.sample.slice(0, 160)}`,
  };
}

/**
 * Clubs whose number of matches played has differed from the provider's table
 * in each of the last twelve standings runs (hourly), and current seasons
 * whose league or group matches have been played without a complete table.
 * The provider's table moves before our result does, so a gap of one to four
 * hours is every match day's; of 930 gaps in the thirty days to 2027-01-01
 * seven lasted twelve runs, and each was a real one (the four days of
 * 2026-12-02 to 12-07). One is worth a look; five is a competition.
 */
export const TABLE_BEHIND_RUNS = 12;
export const TABLE_BEHIND_THRESHOLD: WatchdogThreshold = {
  unit: 'count',
  degraded: 1,
  failing: 5,
};

export interface TablesSeen {
  /** As the standings job names them in its messages; for the note alone. */
  clubs: readonly string[];
  /** Competitions of the current seasons without a complete table. */
  competitions: readonly string[];
}

/** The first few of a list, and how many more. */
const someOf = (names: readonly string[]): string =>
  names.slice(0, 4).join(', ') + (names.length > 4 ? ` and ${String(names.length - 4)} more` : '');

export function tableBehind(seen: TablesSeen): Reading {
  const observed = seen.clubs.length + seen.competitions.length;
  const parts = [
    ...(seen.clubs.length > 0
      ? [
          `matches played differ from the provider's table in the last ${String(TABLE_BEHIND_RUNS)} runs: ${someOf(seen.clubs)}`,
        ]
      : []),
    ...(seen.competitions.length > 0
      ? [`played and without a complete table: ${someOf(seen.competitions)}`]
      : []),
  ];
  return {
    key: 'table_behind',
    level: levelOf(observed, TABLE_BEHIND_THRESHOLD),
    observed,
    threshold: TABLE_BEHIND_THRESHOLD,
    note:
      parts.length > 0
        ? parts.join('; ')
        : `no club has differed from the provider's table in all of the last ${String(TABLE_BEHIND_RUNS)} runs, and every season being played has its table`,
  };
}

/**
 * Matches of the next seven days in a round of a cup nobody has added as a
 * stage, in a season that has stages (docs/14-maintainer.md, step 4): the
 * page's list of rounds then ends before the round being played. A label is
 * missing and nothing else, so it is never `failing`. A cup with no stage at
 * all is not counted: its pages go by the round's own name.
 */
export const STAGE_GAP_DAYS = 7;
export const STAGE_GAP_THRESHOLD: WatchdogThreshold = {
  unit: 'count',
  degraded: 1,
  failing: 1_000,
};

export interface StageGapSeen {
  matches: number;
  /** "Competition: round", the soonest first. */
  rounds: readonly string[];
}

export function stageGap(seen: StageGapSeen): Reading {
  return {
    key: 'stage_gap',
    level: levelOf(seen.matches, STAGE_GAP_THRESHOLD),
    observed: seen.matches,
    threshold: STAGE_GAP_THRESHOLD,
    note:
      seen.matches === 0
        ? `every cup round of the next ${String(STAGE_GAP_DAYS)} days has its stage`
        : `matches in a round with no stage yet: ${someOf(seen.rounds)}`,
  };
}

/**
 * The server itself (T-2274, D-566): the shares `SERVER_THRESHOLDS` names,
 * the same numbers the console's page colours by. Processor and memory are
 * the lowest of the last `SERVER_LASTING_MINUTES`, so a deploy's or a
 * backup's peak wakes nobody; the disk is the newest, since a disk does not
 * empty by itself. `unknown` when no sample was written lately (rule 4) or
 * too few to say that it lasted.
 */
export const SERVER_LASTING_MINUTES = 10;
/** Of the window's ten samples, how many must be there. */
export const SERVER_LASTING_MIN_SAMPLES = 8;

export function serverReadings(
  seen: LastingFigures | { unreadable: string },
  now: Date,
): Reading[] {
  const resources = [
    ['server_cpu', SERVER_THRESHOLDS.cpu, 'the processor'],
    ['server_memory', SERVER_THRESHOLDS.memory, 'the memory'],
    ['server_disk', SERVER_THRESHOLDS.disk, 'the disk'],
  ] as const;
  return resources.map(([key, limit, name]) => {
    const threshold: WatchdogThreshold = { unit: 'percent', ...limit };
    const unknown = (note: string): Reading => ({
      key,
      level: 'unknown',
      observed: null,
      threshold,
      note,
    });
    if ('unreadable' in seen) return unknown(seen.unreadable);
    if (
      seen.newestAt === null ||
      now.getTime() - seen.newestAt.getTime() > SERVER_STALE_SECONDS * 1000
    ) {
      return unknown('no server sample in the last three minutes');
    }
    const lasting = key !== 'server_disk';
    if (lasting && seen.samples < SERVER_LASTING_MIN_SAMPLES) {
      return unknown(
        `${String(seen.samples)} samples in the last ${String(SERVER_LASTING_MINUTES)} minutes, too few to say what lasted`,
      );
    }
    const value =
      key === 'server_cpu' ? seen.cpuFloor : key === 'server_memory' ? seen.memoryFloor : seen.disk;
    if (value === null) return unknown(`${name} could not be read on this machine`);
    const observed = Math.round(value * 10) / 10;
    return {
      key,
      level: levelOf(observed, threshold),
      observed,
      threshold,
      note: lasting
        ? `${name} never fell below this share in the last ${String(SERVER_LASTING_MINUTES)} minutes`
        : `the share of ${name} in use`,
    };
  });
}
