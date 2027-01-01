import { Inject, Injectable } from '@nestjs/common';
import type {
  WatchdogCondition,
  WatchdogEvent,
  WatchdogEventKind,
  WatchdogLevel,
  WatchdogUnit,
} from '@fmip/contracts';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import {
  type BackupSizeRecord,
  type ForecastGapSeen,
  type LiveMatchSeen,
  type ModerationQueueSeen,
  type Reading,
  type RunRecord,
  type WalArchiveRecord,
  EXPECTED_INGEST_ERRORS,
  TABLE_BEHIND_RUNS,
  type IngestErrorSeen,
  type TablesSeen,
  type StageGapSeen,
} from './conditions';
import { type StoredCondition, isAlert } from './transition';

/**
 * The key of the transaction-scoped advisory lock one tick holds (T-801). Two
 * processes that both schedule would otherwise read the same previous state
 * and both write the same `raised` event; with the lock the second skips.
 */
export const WATCHDOG_LOCK = 801_801;

/** The kinds of run `backup_run` holds (T-805, T-2123). */
type RunKind = 'backup' | 'restore_drill' | 'person_adoption' | 'training_aliases' | 'practice';

interface ConditionRow {
  key: string;
  level: WatchdogLevel;
  since: Date;
  checked_at: Date;
  observed: number | null;
  unit: WatchdogUnit;
  degraded_at: number;
  failing_at: number;
  note: string | null;
  incident_id: string | null;
}

interface EventRow {
  id: string;
  condition: string;
  at: Date;
  from_level: WatchdogLevel;
  to_level: WatchdogLevel;
  kind: WatchdogEventKind;
  incident_id: string | null;
  observed: number | null;
  note: string | null;
}

const EVENT_COLUMNS = 'id, condition, at, from_level, to_level, kind, incident_id, observed, note';

function eventOf(row: EventRow): WatchdogEvent {
  return {
    id: Number(row.id),
    condition: row.condition,
    at: row.at.toISOString(),
    from: row.from_level,
    to: row.to_level,
    kind: row.kind,
    alert: isAlert(row.kind),
    incident: row.incident_id === null ? null : Number(row.incident_id),
    observed: row.observed,
    note: row.note,
  };
}

/** Every statement the watchdog runs: its own two tables, and the reads it makes of others. */
@Injectable()
export class WatchdogStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Runs `work` inside one transaction holding the watchdog's advisory lock,
   * or returns `null` without running it when another tick holds the lock.
   */
  async locked<T>(work: (client: PoolClient) => Promise<T>): Promise<T | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ got: boolean }>(
        'SELECT pg_try_advisory_xact_lock($1) AS got',
        [WATCHDOG_LOCK],
      );
      if (rows[0]?.got !== true) {
        await client.query('ROLLBACK');
        return null;
      }
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async previous(client: PoolClient): Promise<Map<string, StoredCondition>> {
    const { rows } = await client.query<ConditionRow>(
      `SELECT key, level, since, checked_at, observed, unit, degraded_at, failing_at, note, incident_id
         FROM watchdog_condition`,
    );
    return new Map(
      rows.map((r) => [
        r.key,
        {
          key: r.key,
          level: r.level,
          since: r.since,
          observed: r.observed,
          incidentId: r.incident_id === null ? null : Number(r.incident_id),
        },
      ]),
    );
  }

  /**
   * Writes one transition. A `raised` event draws its id first so that it can
   * name itself as its incident in the same row.
   */
  async writeEvent(
    client: PoolClient,
    event: {
      condition: string;
      at: Date;
      from: WatchdogLevel;
      to: WatchdogLevel;
      kind: WatchdogEventKind;
      incident: number | null | 'new';
      observed: number | null;
      note: string | null;
    },
  ): Promise<WatchdogEvent> {
    const { rows } = await client.query<EventRow>(
      `WITH n AS (SELECT nextval(pg_get_serial_sequence('watchdog_event', 'id')) AS id)
       INSERT INTO watchdog_event (id, condition, at, from_level, to_level, kind, incident_id, observed, note)
       SELECT n.id, $1::text, $2::timestamptz, $3::text, $4::text, $5::text,
              CASE WHEN $8::boolean THEN n.id ELSE $6::bigint END, $7::double precision, $9::text
         FROM n
       RETURNING ${EVENT_COLUMNS}`,
      [
        event.condition,
        event.at,
        event.from,
        event.to,
        event.kind,
        event.incident === 'new' ? null : event.incident,
        event.observed,
        event.incident === 'new',
        event.note,
      ],
    );
    return eventOf(rows[0] as EventRow);
  }

  async saveCondition(
    client: PoolClient,
    reading: Reading,
    state: { level: WatchdogLevel; since: Date; incident: number | null },
    now: Date,
  ): Promise<void> {
    await client.query(
      `INSERT INTO watchdog_condition
         (key, level, since, checked_at, observed, unit, degraded_at, failing_at, note, incident_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (key) DO UPDATE SET
         level = EXCLUDED.level, since = EXCLUDED.since, checked_at = EXCLUDED.checked_at,
         observed = EXCLUDED.observed, unit = EXCLUDED.unit, degraded_at = EXCLUDED.degraded_at,
         failing_at = EXCLUDED.failing_at, note = EXCLUDED.note, incident_id = EXCLUDED.incident_id`,
      [
        reading.key,
        state.level,
        state.since,
        now,
        reading.observed,
        reading.threshold.unit,
        reading.threshold.degraded,
        reading.threshold.failing,
        reading.note,
        state.incident,
      ],
    );
  }

  /**
   * Removes a condition whose subject is gone for good (T-947, D-162). Its
   * events stay: the record of what happened is not rewritten.
   */
  async removeCondition(client: PoolClient, key: string): Promise<void> {
    await client.query('DELETE FROM watchdog_condition WHERE key = $1 AND incident_id IS NULL', [
      key,
    ]);
  }

  async conditions(): Promise<WatchdogCondition[]> {
    const { rows } = await this.pool.query<ConditionRow>(
      `SELECT key, level, since, checked_at, observed, unit, degraded_at, failing_at, note, incident_id
         FROM watchdog_condition ORDER BY key`,
    );
    return rows.map((r) => ({
      key: r.key,
      level: r.level,
      since: r.since.toISOString(),
      checked_at: r.checked_at.toISOString(),
      observed: r.observed,
      threshold: { unit: r.unit, degraded: r.degraded_at, failing: r.failing_at },
      note: r.note,
      incident: r.incident_id === null ? null : Number(r.incident_id),
    }));
  }

  /** The newest events first. */
  async events(limit: number): Promise<WatchdogEvent[]> {
    const { rows } = await this.pool.query<EventRow>(
      `SELECT ${EVENT_COLUMNS} FROM watchdog_event ORDER BY id DESC LIMIT $1`,
      [limit],
    );
    return rows.map(eventOf);
  }

  /** `raised` and `recovered` events after a cursor, oldest first: what T-802 delivers. */
  async alertsAfter(afterId: number, limit: number): Promise<WatchdogEvent[]> {
    const { rows } = await this.pool.query<EventRow>(
      `SELECT ${EVENT_COLUMNS} FROM watchdog_event
        WHERE id > $1 AND kind IN ('raised', 'recovered')
        ORDER BY id LIMIT $2`,
      [afterId, limit],
    );
    return rows.map(eventOf);
  }

  /** The newest alert events at or before a cursor, newest first: what T-802 delivered. */
  async alertsUpTo(lastId: number, limit: number): Promise<WatchdogEvent[]> {
    const { rows } = await this.pool.query<EventRow>(
      `SELECT ${EVENT_COLUMNS} FROM watchdog_event
        WHERE id <= $1 AND kind IN ('raised', 'recovered')
        ORDER BY id DESC LIMIT $2`,
      [lastId, limit],
    );
    return rows.map(eventOf);
  }

  /** How many alert events are after a cursor: not delivered yet. */
  async alertsPendingAfter(lastId: number): Promise<number> {
    const { rows } = await this.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM watchdog_event
        WHERE id > $1 AND kind IN ('raised', 'recovered')`,
      [lastId],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /**
   * Every match in progress (T-1486): its clock, its last change and when the
   * provider's live list last answered about it. The watchdog's condition
   * measures each (`liveFeed`); nothing is aged here, against either clock.
   */
  async liveFixtures(): Promise<LiveMatchSeen[]> {
    const { rows } = await this.pool.query<{
      id: string;
      status: 'live' | 'suspended';
      minute: number | null;
      changed: Date;
      live_answered_at: Date | null;
      followed: boolean;
    }>(
      // A match's last change is the one the scores page shows (D-045): the
      // newest of the fixture, its score and its incidents. Its live answer is
      // the pages' too (D-209, `liveAnsweredAtSql` in the fixtures module):
      // the newest completed `live` run, of a provider the match is mapped
      // to, that read at least one match while its window still held this
      // kick-off (210 minutes, T-1577). Written out here because the
      // watchdog reads the tables, not another module's internals.
      // Past the window the live job's follow-up answers too (T-2022, D-491):
      // `fixture_in_play_ask.answered_at`, as `liveAnsweredAtSql` reads it.
      `SELECT f.id, f.status, f.minute,
              -- Asked by the follow-up, not each minute: suspended past the
              -- window, or before a kick-off moved ahead (its restart, asked
              -- every 5 minutes from 30 minutes before; rev-2026-12-06-03).
              (f.status = 'suspended'
               AND (f.kickoff_at < now() - interval '210 minutes'
                    OR f.kickoff_at > now())) AS followed,
              GREATEST(
                f.updated_at,
                (SELECT max(sc.updated_at) FROM fixture_score sc WHERE sc.fixture_id = f.id),
                (SELECT max(i.updated_at) FROM incident i WHERE i.fixture_id = f.id)
              ) AS changed,
              GREATEST((SELECT max(run.finished_at)
                 FROM provider_mapping pm
                 CROSS JOIN LATERAL (
                   SELECT r.finished_at FROM ingest_run r
                    WHERE r.provider = pm.provider AND r.job = 'live'
                      AND r.status IN ('succeeded', 'partial') AND r.items_seen > 0
                      AND r.started_at <= f.kickoff_at + interval '210 minutes'
                    ORDER BY r.started_at DESC LIMIT 1) run
                WHERE pm.entity_type = 'fixture' AND pm.internal_id = f.id),
              (SELECT ipa.answered_at FROM fixture_in_play_ask ipa
                WHERE ipa.fixture_id = f.id)) AS live_answered_at
         FROM fixture f
        WHERE f.status IN ('live', 'suspended')
          -- A suspended match whose moved kick-off is more than 30 minutes
          -- off is waiting, not in progress: nothing asks about it until its
          -- restart's lead (T-2022, D-491), so it is not measured.
          AND NOT (f.status = 'suspended' AND f.kickoff_at > now() + interval '30 minutes')`,
    );
    return rows.map((r) => ({
      fixtureId: r.id,
      status: r.status,
      minute: r.minute,
      changedAt: r.changed,
      liveAnsweredAt: r.live_answered_at,
      followed: r.followed,
    }));
  }

  /**
   * Outcomes per channel of the deliveries carried since `since` (T-330's
   * record), and the newest `kept` outcomes since `recentSince`, newest first
   * (T-1967). E-mail counts the sign-up, verification and reset mails recorded
   * on `email_token` beside the notifications, and says whether the newest of
   * those failed.
   */
  async deliveryOutcomes(
    since: Date,
    recentSince: Date,
    kept: number,
  ): Promise<{
    email: {
      sent: number;
      failed: number;
      recent: ('sent' | 'failed')[];
      accountMailFailing: boolean;
    };
    push: { sent: number; failed: number; recent: ('sent' | 'failed')[] };
  }> {
    const { rows } = await this.pool.query<{
      email_sent: string;
      email_failed: string;
      push_sent: string;
      push_failed: string;
      email_recent: ('sent' | 'failed')[];
      push_recent: ('sent' | 'failed')[];
      account_failing: boolean;
    }>(
      `WITH outcome AS (
         SELECT email, push, carried_at AS at
           FROM notification_delivery
          WHERE carried_at >= least($1::timestamptz, $2::timestamptz)
         UNION ALL
         SELECT mail_outcome, NULL::text, mailed_at
           FROM email_token
          WHERE mailed_at >= least($1::timestamptz, $2::timestamptz)
       )
       SELECT count(*) FILTER (WHERE email = 'sent' AND at >= $1)::text AS email_sent,
              count(*) FILTER (WHERE email = 'failed' AND at >= $1)::text AS email_failed,
              count(*) FILTER (WHERE push = 'sent' AND at >= $1)::text AS push_sent,
              count(*) FILTER (WHERE push = 'failed' AND at >= $1)::text AS push_failed,
              (SELECT coalesce(array_agg(e.email ORDER BY e.at DESC), '{}')
                 FROM (SELECT email, at FROM outcome
                        WHERE email IN ('sent', 'failed') AND at >= $2
                        ORDER BY at DESC LIMIT $3) e) AS email_recent,
              (SELECT coalesce(array_agg(p.push ORDER BY p.at DESC), '{}')
                 FROM (SELECT push, at FROM outcome
                        WHERE push IN ('sent', 'failed') AND at >= $2
                        ORDER BY at DESC LIMIT $3) p) AS push_recent,
              coalesce((SELECT t.mail_outcome = 'failed'
                          FROM email_token t
                         WHERE t.mailed_at >= $2 AND t.mail_outcome IN ('sent', 'failed')
                         ORDER BY t.mailed_at DESC LIMIT 1), false) AS account_failing
         FROM outcome`,
      [since, recentSince, kept],
    );
    const row = rows[0];
    return {
      email: {
        sent: Number(row?.email_sent ?? 0),
        failed: Number(row?.email_failed ?? 0),
        recent: row?.email_recent ?? [],
        accountMailFailing: row?.account_failing ?? false,
      },
      push: {
        sent: Number(row?.push_sent ?? 0),
        failed: Number(row?.push_failed ?? 0),
        recent: row?.push_recent ?? [],
      },
    };
  }

  /**
   * What the backup, the restore drill and the data jobs recorded (T-805,
   * T-2123): per kind, the
   * newest successful run and the newest run of any outcome. Written by
   * `scripts/backup/*.sh` on the host through psql, never by the API.
   * A data job skipped for a rollout is recorded as no failure, but it did
   * nothing: it is told apart, and is neither of the two (T-2507, T-2520).
   * What `person_adoption` skips by its own rules is a run like any other.
   */
  async backupRuns(): Promise<{
    backup: RunRecord;
    drill: RunRecord;
    adoption: RunRecord;
    aliases: RunRecord;
    practice: RunRecord;
  }> {
    const { rows } = await this.pool.query<{
      kind: RunKind;
      last_ok: Date | null;
      newest_at: Date | null;
      newest_ok: boolean | null;
      newest_detail: string | null;
      skipped_at: Date | null;
      skipped_detail: string | null;
    }>(
      `SELECT kind,
              max(finished_at) FILTER (WHERE ok AND NOT skipped) AS last_ok,
              (array_agg(finished_at ORDER BY finished_at DESC, id DESC) FILTER (WHERE NOT skipped))[1] AS newest_at,
              (array_agg(ok ORDER BY finished_at DESC, id DESC) FILTER (WHERE NOT skipped))[1] AS newest_ok,
              (array_agg(detail ORDER BY finished_at DESC, id DESC) FILTER (WHERE NOT skipped))[1] AS newest_detail,
              max(finished_at) FILTER (WHERE skipped) AS skipped_at,
              (array_agg(detail ORDER BY finished_at DESC, id DESC) FILTER (WHERE skipped))[1] AS skipped_detail
         FROM (SELECT id, kind, ok, detail, finished_at,
                      ok AND coalesce(detail, '') LIKE 'skipped: a rollout%' AS skipped
                 FROM backup_run) run
        GROUP BY kind`,
    );
    const of = (kind: RunKind): RunRecord => {
      const row = rows.find((r) => r.kind === kind);
      if (row === undefined) return { lastSucceededAt: null, newest: null };
      return {
        lastSucceededAt: row.last_ok,
        newest:
          row.newest_at === null
            ? null
            : { at: row.newest_at, ok: row.newest_ok === true, detail: row.newest_detail },
        ...(row.skipped_at !== null && {
          skipped: { at: row.skipped_at, detail: row.skipped_detail },
        }),
      };
    };
    return {
      backup: of('backup'),
      drill: of('restore_drill'),
      // The host's data jobs share the table (T-2123, D-517).
      adoption: of('person_adoption'),
      aliases: of('training_aliases'),
      practice: of('practice'),
    };
  }

  /**
   * The newest off-provider size a backup recorded (T-1997), or null when
   * none has: `backup.sh` measures the remote at the end of a successful run.
   */
  async backupRemoteSize(): Promise<BackupSizeRecord | null> {
    const { rows } = await this.pool.query<{ remote_bytes: string; finished_at: Date }>(
      `SELECT remote_bytes, finished_at FROM backup_run
        WHERE kind = 'backup' AND remote_bytes IS NOT NULL
        ORDER BY finished_at DESC, id DESC LIMIT 1`,
    );
    const row = rows[0];
    return row === undefined ? null : { bytes: Number(row.remote_bytes), at: row.finished_at };
  }

  /**
   * Covered matches kicking off in `(now, horizon]` with no forecast the model
   * made, the soonest of them, how many of those hold only our side's failed
   * ask, and those from `horizon` to `windowEnd` (T-1997). Only matches the
   * forecast tick has had time to reach: stored, and last changed, before
   * `knownBefore`. A reschedule -- back from `postponed`, or a kick-off moved
   * into the window -- changes the row, and the ingestion store writes a
   * fixture only when something differs, so `updated_at` dates it.
   * "Covered" is what `ForecastService.compute`
   * puts to the model -- `fixtureForModel` in the forecast store: a division,
   * or a match between clubs of different leagues (not national teams), with
   * both sides known -- written out here because the watchdog reads the
   * tables, not another module's internals. A published version counts unless
   * our side wrote it for the model (`model_unreachable`,
   * `contract_violation`) or it was never asked (`competition_not_mapped`).
   */
  async forecastGap(
    now: Date,
    horizon: Date,
    windowEnd: Date,
    knownBefore: Date,
  ): Promise<ForecastGapSeen> {
    const { rows } = await this.pool.query<{
      gap: number;
      first_kickoff: Date | null;
      unreachable: number;
      later: number;
    }>(
      `SELECT count(*) FILTER (WHERE f.kickoff_at <= $2)::int AS gap,
              min(f.kickoff_at) FILTER (WHERE f.kickoff_at <= $2) AS first_kickoff,
              count(*) FILTER (
                WHERE f.kickoff_at <= $2
                  AND EXISTS (SELECT 1 FROM forecast fc
                               WHERE fc.fixture_id = f.id AND fc.role = 'published'
                                 AND fc.unavailable_reason IN ('model_unreachable', 'contract_violation'))
              )::int AS unreachable,
              count(*) FILTER (WHERE f.kickoff_at > $2)::int AS later
         FROM fixture f
         JOIN season se ON se.id = f.season_id
         JOIN competition c ON c.id = se.competition_id
        WHERE f.status = 'scheduled'
          AND f.kickoff_at > $1
          AND f.kickoff_at <= greatest($2::timestamptz, $3::timestamptz)
          AND greatest(f.created_at, f.updated_at) <= $4
          AND (c.football_data_division IS NOT NULL
               OR ((c.kind <> 'league' OR c.scope <> 'domestic') AND c.scope <> 'international'))
          AND EXISTS (SELECT 1 FROM fixture_participant p
                       WHERE p.fixture_id = f.id AND p.side = 'home')
          AND EXISTS (SELECT 1 FROM fixture_participant p
                       WHERE p.fixture_id = f.id AND p.side = 'away')
          AND NOT EXISTS (
            SELECT 1 FROM forecast fc
             WHERE fc.fixture_id = f.id AND fc.role = 'published'
               AND fc.unavailable_reason IS DISTINCT FROM 'model_unreachable'
               AND fc.unavailable_reason IS DISTINCT FROM 'contract_violation'
               AND fc.unavailable_reason IS DISTINCT FROM 'competition_not_mapped')`,
      [now, horizon, windowEnd, knownBefore],
    );
    const row = rows[0];
    return {
      gap: row?.gap ?? 0,
      firstKickoff: row?.first_kickoff ?? null,
      unreachable: row?.unreachable ?? 0,
      later: row?.later ?? 0,
    };
  }

  /**
   * The open reports of the two queues `/admin/moderation` shows, members'
   * and groups' (T-1997): how many, how many were filed before
   * `waitingSince`, and the oldest. Open is `decision_id IS NULL`, the queues'
   * own rule (T-210), and `report_open_idx` serves it. People's reports: one
   * filed by a robot stands in the queue and wakes nobody (T-2448, D-658).
   */
  async moderationQueue(waitingSince: Date): Promise<ModerationQueueSeen> {
    const { rows } = await this.pool.query<{ open: number; waiting: number; oldest: Date | null }>(
      `SELECT count(*)::int AS open,
              count(*) FILTER (WHERE r.created_at <= $1)::int AS waiting,
              min(r.created_at) AS oldest
         FROM report r JOIN person_account pa ON pa.id = r.reporter_id
        WHERE r.decision_id IS NULL AND r.subject_type IN ('member', 'group')`,
      [waitingSince],
    );
    const row = rows[0];
    return { open: row?.open ?? 0, waiting: row?.waiting ?? 0, oldestAt: row?.oldest ?? null };
  }

  /**
   * The WAL archiver (T-845, D-157), from Postgres itself: whether
   * `archive_mode` is on, the newest segment archived and refused, and how
   * many finished segments wait -- the current segment's number less the
   * newest archived one's, less the one being written. `last_archived_wal`
   * can name a `.backup` marker, whose first 24 characters are its segment.
   */
  async walArchive(): Promise<WalArchiveRecord> {
    const { rows } = await this.pool.query<{
      mode: string;
      last_archived_time: Date | null;
      last_failed_time: Date | null;
      last_failed_wal: string | null;
      waiting: number | null;
    }>(
      `SELECT current_setting('archive_mode') AS mode,
              a.last_archived_time, a.last_failed_time, a.last_failed_wal,
              CASE WHEN pg_is_in_recovery() OR a.last_archived_wal IS NULL
                        OR a.last_archived_wal !~ '^[0-9A-F]{24}' THEN NULL
                   ELSE greatest(0,
                          (pg_split_walfile_name(pg_walfile_name(pg_current_wal_lsn()))).segment_number
                          - (pg_split_walfile_name(left(a.last_archived_wal, 24))).segment_number
                          - 1)::int
              END AS waiting
         FROM pg_stat_archiver a`,
    );
    const row = rows[0];
    return {
      on: row?.mode === 'on' || row?.mode === 'always',
      lastArchivedAt: row?.last_archived_time ?? null,
      lastFailedAt: row?.last_failed_time ?? null,
      lastFailedWal: row?.last_failed_wal ?? null,
      waiting: row?.waiting ?? null,
    };
  }

  /**
   * The errors nobody expects in the runs since `since`, by job and kind
   * (T-2515): a run's error is its parts joined by "; ", and two parts are one
   * kind when they differ only in their numbers and ids.
   */
  async ingestErrors(since: Date): Promise<IngestErrorSeen[]> {
    const { rows } = await this.pool.query<IngestErrorSeen>(
      `SELECT job, kind, min(part) AS sample, count(DISTINCT id)::int AS runs
         FROM (SELECT r.id, r.job, part,
                      regexp_replace(
                        regexp_replace(part, '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}', '#', 'gi'),
                        '[0-9]+', '#', 'g') AS kind
                 FROM ingest_run r
                CROSS JOIN LATERAL unnest(string_to_array(r.error, '; ')) AS part
                WHERE r.started_at > $1 AND r.status IN ('partial', 'failed')
                  AND NOT (part ~ ANY ($2::text[]))) AS met
        GROUP BY job, kind
        ORDER BY runs DESC, job, kind
        LIMIT 5`,
      [since, EXPECTED_INGEST_ERRORS],
    );
    return rows;
  }

  /**
   * The clubs every one of the last twelve standings runs found behind, and
   * the current seasons whose played table is not complete (T-2515). The names
   * are the job's own message compared with itself, never an identity. A run
   * of one past season (T-2012) or one the provider gave no table at all says
   * nothing of these clubs, so it is none of the twelve.
   */
  async tablesBehind(): Promise<TablesSeen> {
    const { rows } = await this.pool.query<{ clubs: string[]; competitions: string[] }>(
      `WITH run AS (
         SELECT id, error FROM ingest_run
          WHERE job = 'standings' AND status IN ('succeeded', 'partial')
            AND scope IS NULL AND items_seen > 0
          ORDER BY started_at DESC, id DESC LIMIT $1),
       behind AS (
         SELECT split_part(part, ': provider ', 1) AS club
           FROM run CROSS JOIN LATERAL unnest(string_to_array(run.error, '; ')) AS part
          WHERE part ~ ': provider [0-9]+ played, we (have|hold)'
          GROUP BY 1 HAVING count(DISTINCT run.id) = $1)
       SELECT ARRAY(SELECT club FROM behind ORDER BY club) AS clubs,
              ARRAY(SELECT c.name
                      FROM season s
                      JOIN competition c ON c.id = s.competition_id
                      JOIN coverage_profile cp ON cp.season_id = s.id
                       AND cp.module = 'standings' AND cp.state <> 'available'
                     WHERE s.is_current
                       AND EXISTS (SELECT 1 FROM fixture f
                                     LEFT JOIN stage st ON st.id = f.stage_id
                                    WHERE f.season_id = s.id AND f.status = 'finished'
                                      AND (st.kind IN ('league', 'group')
                                           OR (f.stage_id IS NULL AND c.kind = 'league')))
                     ORDER BY c.name) AS competitions`,
      [TABLE_BEHIND_RUNS],
    );
    return rows[0] ?? { clubs: [], competitions: [] };
  }

  /** Scheduled cup matches up to `until` in a round no stage holds (T-2515). */
  async stageGap(now: Date, until: Date): Promise<StageGapSeen> {
    const { rows } = await this.pool.query<{ round: string; matches: number }>(
      `SELECT c.name || ': ' || coalesce(f.round, '?') AS round, count(*)::int AS matches
         FROM fixture f
         JOIN season s ON s.id = f.season_id AND s.is_current
         JOIN competition c ON c.id = s.competition_id AND c.kind <> 'league'
        WHERE f.stage_id IS NULL AND f.status = 'scheduled'
          AND f.kickoff_at >= $1 AND f.kickoff_at < $2
          AND EXISTS (SELECT 1 FROM stage st WHERE st.season_id = f.season_id)
        GROUP BY 1 ORDER BY min(f.kickoff_at), 1`,
      [now, until],
    );
    return {
      matches: rows.reduce((sum, row) => sum + row.matches, 0),
      rounds: rows.map((row) => row.round),
    };
  }
}
