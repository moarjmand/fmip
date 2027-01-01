import type { CandidateShadowHealth } from '@fmip/contracts';
import type { LastingFigures } from '../../server-metrics/server-metrics.service';
import {
  type ApiFootballQuotaSeen,
  type BackupSizeRecord,
  type ForecastGapSeen,
  type ModerationQueueSeen,
  type Reading,
  apiFootballRefused,
  backup,
  backupSize,
  candidateShadow,
  cloudflareRanges,
  type CloudflareRangesSeen,
  dataJob,
  dataQuality,
  deliveryChannel,
  type DeliverySeen,
  eloSource,
  eloSourceRetired,
  type EloSourceSeen,
  forecastGap,
  http5xx,
  type Http5xxSeen,
  ingestErrors,
  type IngestErrorSeen,
  ingestJob,
  liveFeed,
  type LiveMatchSeen,
  modelService,
  moderationWaiting,
  highlightlyBudget,
  highlightlyRefused,
  queueBacklog,
  type QueueBacklogSeen,
  type QueueBacklogSettings,
  poolWait,
  queueFailures,
  requestBudget,
  restoreDrill,
  type RunRecord,
  serverReadings,
  stageGap,
  type StageGapSeen,
  tableBehind,
  type TablesSeen,
  type WalArchiveRecord,
} from './conditions';
import type { StoredCondition } from './transition';

/** A section of the observations the tick could not read, and why. */
export interface Unreadable {
  unreadable: string;
}

const unreadable = (value: unknown): value is Unreadable =>
  typeof value === 'object' && value !== null && 'unreadable' in value;

/**
 * What one tick read from the health views, before any judgement. Every
 * section can be `Unreadable` on its own: one view that fails to answer makes
 * its conditions `unknown`, not the whole tick fail.
 */
export interface Observations {
  ingest:
    | {
        job: string;
        provider: string | null;
        reason: string | null;
        lastCompletedAt: Date | null;
        lastStartedAt: Date | null;
      }[]
    | Unreadable;
  /** Every match in progress (T-1486). */
  live: readonly LiveMatchSeen[] | Unreadable;
  budget: { requestsToday: number; budget: number | null } | Unreadable;
  /**
   * Failed jobs per queue in the last hour. `poolWaitLastHour` (T-2087) is
   * those that failed only waiting for a database connection, kept out of
   * `failedLastHour`; absent reads as none.
   */
  queues: (
    | { queue: string; failedLastHour: number; poolWaitLastHour?: number; standing?: number | null }
    | { queue: string; unreadable: string }
  )[];
  model:
    | { configured: false }
    | { configured: true; ok: true }
    | { configured: true; ok: false; reason: string };
  /**
   * Club Elo as the model service reported it on the same health check
   * (T-920): unreadable when that check failed. Optional so a probe written
   * before it still type-checks; absent reads as not reported.
   */
  elo?: { configured: false } | Unreadable | { source: EloSourceSeen | null };
  /** Per channel: the last hour's outcomes and the newest of the day (T-330, T-1967). */
  delivery: { email: DeliverySeen; push: DeliverySeen } | Unreadable;
  /**
   * What the backup and the restore drill recorded in `backup_run` (T-805),
   * and the WAL archiver's state for point-in-time recovery (T-845); `wal`
   * absent when it could not be read. `size` is the newest off-provider size
   * a backup recorded (T-1997): null when none did, absent when it could not
   * be read.
   */
  backups:
    | {
        backup: RunRecord;
        drill: RunRecord;
        /**
         * The host's data jobs (T-2123). Optional so an observation written
         * before them still type-checks; absent reads as not read.
         */
        adoption?: RunRecord;
        aliases?: RunRecord;
        practice?: RunRecord;
        wal?: WalArchiveRecord;
        size?: BackupSizeRecord | null;
      }
    | Unreadable;
  /** Open findings about live matches and the newest complete sweep (T-821). */
  dataQuality: { open: number; sweptAt: Date | null } | Unreadable;
  /**
   * The candidates in shadow, as the model service's health check lists them
   * (`offered`, null from a service that does not), and whether each answers
   * (T-1165). Unreadable when that check failed. Optional like `elo`.
   */
  candidates?:
    | { configured: false }
    | Unreadable
    | {
        offered: string[] | null;
        health: ReadonlyMap<string, CandidateShadowHealth> | Unreadable;
      };
  /**
   * The newest weekly comparison of the committed Cloudflare ranges with the
   * published ones (T-930). Optional like `elo`; absent reads as not compared.
   */
  cloudflare?: CloudflareRangesSeen;
  /**
   * Highlightly's shared daily ceiling and today's count (T-1432), and since
   * when the provider itself has refused (T-1855). Optional like `elo`;
   * absent reads as no key.
   */
  highlightly?:
    | { configured: false }
    | {
        configured: true;
        requestsToday: number;
        budget: number;
        heard?: boolean;
        refusedSince?: Date | null;
      }
    | Unreadable;
  /**
   * What API-Football's own answers said about its day, and our ceiling
   * (T-1997). Optional like `elo`; absent reads as not this deployment's source.
   */
  apiFootball?: ApiFootballQuotaSeen | Unreadable;
  /**
   * What the data's own rules say, one query each (T-2515). Optional; absent
   * is not listed.
   */
  followUp?: {
    errors: readonly IngestErrorSeen[] | Unreadable;
    tables: TablesSeen | Unreadable;
    stages: StageGapSeen | Unreadable;
  };
  /** The server's own figures over the last minutes (T-2274). Optional; absent is not listed. */
  server?: LastingFigures | Unreadable;
  /** Covered matches ahead with no forecast the model made (T-1997). Optional; absent is unknown. */
  forecastGap?: ForecastGapSeen | Unreadable;
  /** The open member reports (T-1997). Optional; absent is unknown. */
  moderation?: ModerationQueueSeen | Unreadable;
  /**
   * Each queue's waiting and delayed jobs and since when they have stood at
   * or above the line (T-2045). Optional; absent reads no backlog condition.
   */
  backlog?: {
    settings: QueueBacklogSettings;
    queues: ({ queue: string } & (QueueBacklogSeen | Unreadable))[];
  };
  /** This API process's answers and their 5xx (T-2070). Optional; absent reads no `http_5xx`. */
  http?: Http5xxSeen | Unreadable;
}

/**
 * Observations to readings, one per condition. Pure: the previous state is an
 * argument because the model service's condition counts consecutive failures.
 * `jobs` names the ingestion jobs so each keeps its key when the ingestion
 * view could not be read.
 */
export function readingsOf(
  seen: Observations,
  previous: ReadonlyMap<string, StoredCondition>,
  now: Date,
  jobs: readonly string[],
): Reading[] {
  const out: Reading[] = [];

  if (unreadable(seen.ingest)) {
    const why = seen.ingest.unreadable;
    for (const job of jobs) {
      out.push({ ...ingestJob(job, noSource(why), now), note: why });
    }
  } else {
    for (const row of seen.ingest) out.push(ingestJob(row.job, row, now));
  }

  out.push(
    unreadable(seen.live)
      ? {
          ...liveFeed([], now),
          level: 'unknown',
          note: seen.live.unreadable,
        }
      : liveFeed(seen.live, now),
  );

  out.push(
    unreadable(seen.budget)
      ? { ...requestBudget({ requestsToday: 0, budget: null }), note: seen.budget.unreadable }
      : requestBudget(seen.budget),
  );

  const apiFootball = seen.apiFootball ?? { configured: false };
  out.push(
    unreadable(apiFootball)
      ? {
          ...apiFootballRefused({ configured: false }, now),
          level: 'unknown',
          note: apiFootball.unreadable,
        }
      : apiFootballRefused(apiFootball, now, previous.get('api_football_refused') ?? null),
  );

  const highlightly = seen.highlightly ?? { configured: false };
  out.push(
    unreadable(highlightly)
      ? {
          ...highlightlyBudget({ configured: true, requestsToday: 0, budget: 1 }),
          level: 'unknown',
          observed: null,
          note: highlightly.unreadable,
        }
      : highlightlyBudget(highlightly),
  );
  out.push(
    unreadable(highlightly)
      ? {
          ...highlightlyRefused({ configured: false }, now),
          level: 'unknown',
          note: highlightly.unreadable,
        }
      : highlightlyRefused(highlightly, now, previous.get('highlightly_refused') ?? null),
  );

  for (const q of seen.queues) {
    out.push(
      'unreadable' in q
        ? queueFailures(q.queue, { unreadable: q.unreadable })
        : queueFailures(q.queue, {
            failedLastHour: q.failedLastHour,
            poolWaitLastHour: q.poolWaitLastHour ?? 0,
            standing: q.standing ?? null,
          }),
    );
  }
  if (seen.queues.length > 0) out.push(poolWait(seen.queues));
  if (seen.backlog !== undefined) {
    const { settings } = seen.backlog;
    for (const q of seen.backlog.queues) {
      const key = `backlog:${q.queue}`;
      out.push(queueBacklog(q.queue, q, now, settings, previous.get(key) ?? null));
    }
  }

  if (seen.http !== undefined) out.push(http5xx(seen.http, now, previous.get('http_5xx') ?? null));

  const model = previous.get('model_service');
  out.push(
    modelService(seen.model, model !== undefined && model.level !== 'ok' ? model.observed : null),
  );

  if (!clubEloRetired(seen)) out.push(eloSource(seen.elo ?? { source: null }, now));
  else if (previous.get('elo_source')?.incidentId != null) out.push(eloSourceRetired());

  const gap = seen.forecastGap ?? { unreadable: 'the forecast gap was not read' };
  out.push(
    unreadable(gap)
      ? {
          ...forecastGap({ gap: 0, firstKickoff: null, later: 0 }, { configured: false }),
          note: gap.unreadable,
        }
      : forecastGap(gap, seen.model),
  );

  if (unreadable(seen.delivery)) {
    const why = seen.delivery.unreadable;
    for (const channel of ['email', 'push'] as const) {
      out.push({ ...deliveryChannel(channel, { configured: false }), note: why });
    }
  } else {
    // The stored state is the hysteresis (T-1967): an open incident recovers on sends, not on a quiet hour.
    out.push(deliveryChannel('email', seen.delivery.email, previous.get('delivery:email') ?? null));
    out.push(deliveryChannel('push', seen.delivery.push, previous.get('delivery:push') ?? null));
  }

  out.push(
    unreadable(seen.dataQuality)
      ? {
          ...dataQuality({ open: 0, sweptAt: null }, now),
          note: seen.dataQuality.unreadable,
        }
      : dataQuality(seen.dataQuality, now),
  );

  const moderation = seen.moderation ?? { unreadable: 'the moderation queue was not read' };
  out.push(
    unreadable(moderation)
      ? {
          ...moderationWaiting({ open: 0, waiting: 0, oldestAt: null }, now),
          level: 'unknown',
          observed: null,
          note: moderation.unreadable,
        }
      : moderationWaiting(moderation, now),
  );

  if (unreadable(seen.backups)) {
    const why = seen.backups.unreadable;
    out.push({ ...backup(undefined, now), note: why });
    out.push({ ...backupSize(undefined, now), note: why });
    out.push({ ...restoreDrill(undefined, now), note: why });
    out.push({ ...dataJob('person_adoption', undefined, now), note: why });
    out.push({ ...dataJob('training_aliases', undefined, now), note: why });
    out.push({ ...dataJob('practice', undefined, now), note: why });
  } else {
    out.push(backup(seen.backups.backup, now, seen.backups.wal));
    out.push(backupSize(seen.backups.size, now));
    out.push(restoreDrill(seen.backups.drill, now));
    out.push(dataJob('person_adoption', seen.backups.adoption, now));
    out.push(dataJob('training_aliases', seen.backups.aliases, now));
    out.push(dataJob('practice', seen.backups.practice, now));
  }

  if (seen.followUp !== undefined) {
    const { errors, tables, stages } = seen.followUp;
    const unread = (reading: Reading, why: Unreadable): Reading => ({
      ...reading,
      level: 'unknown',
      observed: null,
      note: why.unreadable,
    });
    out.push(unreadable(errors) ? unread(ingestErrors([]), errors) : ingestErrors(errors));
    out.push(
      unreadable(tables)
        ? unread(tableBehind({ clubs: [], competitions: [] }), tables)
        : tableBehind(tables),
    );
    out.push(
      unreadable(stages) ? unread(stageGap({ matches: 0, rounds: [] }), stages) : stageGap(stages),
    );
  }

  if (seen.server !== undefined) out.push(...serverReadings(seen.server, now));

  out.push(...candidateReadings(seen.candidates, previous));

  out.push(cloudflareRanges(seen.cloudflare ?? { configured: false }));

  return out;
}

/**
 * One reading per candidate the service lists, and an `ok` "no longer in
 * shadow" for one it stopped listing while its condition was not `ok`, so an
 * open incident closes. When the list cannot be read (the model service is
 * down: `model_service`'s condition) nothing is read for any candidate: the
 * conditions keep their level and age, and an open incident stays open.
 */
function candidateReadings(
  seen: Observations['candidates'],
  previous: ReadonlyMap<string, StoredCondition>,
): Reading[] {
  if (seen === undefined || 'configured' in seen || unreadable(seen) || seen.offered === null) {
    return [];
  }
  const { offered, health } = seen;
  const out = offered.map((version) =>
    candidateShadow(
      version,
      unreadable(health)
        ? { state: 'unreadable', reason: health.unreadable }
        : { state: 'in_shadow', health: health.get(version) },
    ),
  );
  for (const [key, stored] of previous) {
    if (!key.startsWith('candidate:') || stored.level === 'ok') continue;
    const version = key.slice('candidate:'.length);
    if (!offered.includes(version)) out.push(candidateShadow(version, { state: 'left' }));
  }
  return out;
}

/** Whether the model service says no version it serves reads Club Elo (D-162). */
function clubEloRetired(seen: Observations): boolean {
  const elo = seen.elo;
  return elo !== undefined && 'source' in elo && elo.source?.retired === true;
}

/**
 * The stored conditions a tick removes (T-947): a condition whose subject is
 * gone for good and that has no incident open -- Club Elo's once it is retired
 * (D-162). One with an incident open is first closed by an `ok` reading
 * (`readingsOf`), and removed on the next tick.
 */
export function retiredConditions(
  seen: Observations,
  previous: ReadonlyMap<string, StoredCondition>,
): string[] {
  const elo = previous.get('elo_source');
  return clubEloRetired(seen) && elo !== undefined && elo.incidentId === null ? ['elo_source'] : [];
}

function noSource(reason: string) {
  return { provider: null, reason, lastCompletedAt: null, lastStartedAt: null };
}
