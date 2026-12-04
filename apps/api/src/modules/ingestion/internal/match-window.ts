/**
 * Whether a covered match is in play or about to be, and what that leaves the
 * post-match backlog (T-2018, D-486). Pure; the job reads the rows.
 *
 * Found on 2026-12-04 (ops-release, finding ops-2026-12-04-01): every
 * post-match run spent about 200 backlog asks (`INGESTION_BACKLOG_BATCH=200`,
 * about two minutes), and the live tick queued behind it on the one ingestion
 * worker -- 48 gaps of more than two minutes in a day, the longest 298 s, all
 * after the :29 and :59 ticks. The live tick now has its own worker
 * (`ingestion-scheduler.service.ts`); this keeps the backlog small while a
 * match is on, so the database and the provider's per-minute limit are not
 * busy with old matches while the live tick needs them.
 */

/** How far ahead a kick-off already counts as "on" (the live job's own lead). */
export const MATCH_SOON_MINUTES = 30;

/**
 * How long past its kick-off a match still `scheduled` keeps the backlog
 * capped: the live job asks every minute, so a match it has not seen start
 * by then is one the provider never reported, and holding the cap for the
 * live window's 210 minutes would slow the backlog for nothing (review of
 * T-2018).
 */
export const NOT_STARTED_GRACE_MINUTES = 15;

/**
 * The most backlog asks one post-match run sends while a covered match is on:
 * twenty spaced asks fit in about 30 seconds (`LINEUP_REASK_DEADLINE_MS`).
 */
export const LIVE_BACKLOG_CAP = 20;

/** A fixture of the polled competitions in the live window, as the store reads it. */
export interface WindowFixture {
  status: string;
  kickoffAt: string;
}

/**
 * True when a fixture is in play or suspended, or is still `scheduled` with
 * its kick-off at most `MATCH_SOON_MINUTES` away or at most
 * `NOT_STARTED_GRACE_MINUTES` past (the live job has not yet seen it start).
 * A finished, postponed, cancelled, abandoned
 * or awarded match keeps nothing on.
 */
export function matchOn(fixtures: readonly WindowFixture[], now: Date): boolean {
  const soon = now.getTime() + MATCH_SOON_MINUTES * 60 * 1000;
  const late = now.getTime() - NOT_STARTED_GRACE_MINUTES * 60 * 1000;
  return fixtures.some((f) => {
    if (f.status === 'live' || f.status === 'suspended') return true;
    if (f.status !== 'scheduled') return false;
    const kickoff = Date.parse(f.kickoffAt);
    return Number.isFinite(kickoff) && kickoff <= soon && kickoff >= late;
  });
}

/** The backlog asks this run may send: the deployment's batch, capped while a match is on. */
export function backlogLimit(batch: number, on: boolean): number {
  return on ? Math.min(batch, LIVE_BACKLOG_CAP) : batch;
}
