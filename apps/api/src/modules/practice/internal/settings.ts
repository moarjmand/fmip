import { Inject, Injectable } from '@nestjs/common';
import type {
  ConsoleMe,
  CoverageState,
  PracticeAnswer,
  PracticeComparison,
  PracticeFreezeRequest,
  PracticeLine,
  PracticeResponse,
  PracticeSetting,
  PracticeVerdict,
} from '@fmip/contracts';
import { PRACTICE_MATCHES_NEEDED, PRACTICE_PLACES } from '@fmip/contracts/console';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { ConsoleAudit } from '../../agents-console/console-audit.service';
import type { StoredQuestion } from './practice-rules';
import { RUNS, type RunRow, rowOf, rounded } from './practice-store';
import { type NoRoom, inOneWrite, isOpen, roomFor } from './practice-writes';

/**
 * The frozen settings of the practice page (T-2508, D-662): a run is kept as it
 * is in one of five places, and matches that have not been played then judge
 * it, once. Until that verdict nothing here tells how a setting is doing: no
 * score is read, only that a match has one.
 */
export const SETTING_CEILING = 'console_practice_setting';
const FROZEN = 'practice.setting_frozen';
const STOPPED = 'practice.setting_stopped';
/** Held while a place is taken or given back: there are five, for everybody. */
export const SETTINGS_LOCK = 'practice-setting';

/** The refusals, as sentences the page words in both its languages. */
export const SETTING_REFUSED = {
  older: 'This run is of an older table. Run it again on the newest one, then freeze it.',
  part: 'Only a run on every league and half-year can be frozen: matches of all of them will judge it.',
  running: 'This setting is already frozen.',
  full: 'The five places are taken. Stop one first.',
  ended: 'This setting has already ended.',
} as const;

export type SettingOutcome =
  { kind: 'done'; id: string } | { kind: 'absent' } | { kind: 'refused'; reason: string } | NoRoom;

/**
 * How often chance alone may pass for a difference, both ways, in the verdict
 * of the `n`-th setting ever frozen: one in a hundred for each of the first
 * five, and 5% shared by them all after that. Each is fixed at its freeze.
 */
export const levelOf = (n: number): number => (n <= PRACTICE_PLACES ? 0.01 : 0.05 / n);

interface SettingRow {
  id: string;
  run_id: string;
  place: number;
  name: string;
  reason: string;
  matches_needed: number;
  level: number;
  frozen_by: string;
  frozen_at: Date;
  ended_at: Date | null;
  ended_by: string | null;
  ended_why: string | null;
  counted: number;
  missed: number;
  last_at: Date | null;
  late: boolean;
  expected_on: string | null;
  through_day: string | null;
  verdict_at: Date;
  judged: number;
  gain: number;
  low: number;
  high: number;
  answer: PracticeAnswer;
  result: StoredVerdict;
}

/** What a verdict keeps beside its own columns. */
interface StoredVerdict {
  days: number;
  missed: number;
  left_out: number;
  machine: Omit<PracticeComparison, 'against'>;
  lines: PracticeLine[];
}

/**
 * A forecast of this setting that counts for this match: of the day it was
 * really played on, the same way round, and made before it was in play by
 * everything known of it now. The database holds a verdict to the same rule.
 */
const HAS_FORECAST = `EXISTS (
  SELECT 1 FROM practice_coming c
    JOIN practice_forecast p ON p.coming_id = c.id AND p.setting_id = s.id
    LEFT JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
    LEFT JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
   WHERE c.fixture_id = f.id AND c.match_day = (f.kickoff_at AT TIME ZONE 'UTC')::date
     AND h.team_id IS DISTINCT FROM c.away_team_id AND a.team_id IS DISTINCT FROM c.home_team_id
     AND p.made_at < least(f.kickoff_at, coalesce(f.first_live_at, f.kickoff_at)))`;

/**
 * Every setting with its counts. A match that began within a quarter of an
 * hour of the freeze had no forecast to wait for, so it is not a missed one.
 * The verdict is made two days after the last day it counts. The model service
 * makes a day's rows from 23:40 UTC on its eve, so a match of the next day is
 * not late before ten to midnight, however near its kick-off is. Nor is a
 * setting late in its first quarter of an hour, before the job has met it. What
 * was judged keeps the counts of its verdict, and is not counted again.
 */
const SETTINGS = `
  SELECT s.id, s.run_id, s.place, s.name, s.reason, s.matches_needed, s.level, s.frozen_at,
         s.ended_at, s.ended_why, fu.display_name AS frozen_by, eu.display_name AS ended_by,
         n.counted, n.missed, v.through_day::text, v.made_at AS verdict_at, v.matches AS judged,
         v.gain, v.low, v.high, v.answer, v.result,
         (SELECT max(p.made_at) FROM practice_forecast p WHERE p.setting_id = s.id) AS last_at,
         s.ended_at IS NULL AND s.frozen_at < $1::timestamptz - interval '15 minutes' AND EXISTS (
           SELECT 1 FROM fixture f JOIN season se ON se.id = f.season_id
            WHERE se.competition_id = ANY (e.competitions) AND f.status = 'scheduled'
              AND f.kickoff_at > $1 AND f.kickoff_at < $1::timestamptz + interval '6 hours'
              AND (f.kickoff_at AT TIME ZONE 'UTC')::date
                  <= (($1::timestamptz + interval '10 minutes') AT TIME ZONE 'UTC')::date
              AND NOT ${HAS_FORECAST}) AS late,
         CASE WHEN s.ended_at IS NULL THEN ((coalesce(n.filled_at, (
           SELECT f.kickoff_at FROM fixture f JOIN season se ON se.id = f.season_id
            WHERE se.competition_id = ANY (e.competitions) AND f.status = 'scheduled'
              AND f.kickoff_at > $1
            ORDER BY f.kickoff_at OFFSET greatest(s.matches_needed - n.counted, 1) - 1 LIMIT 1
         )) AT TIME ZONE 'UTC')::date + 3)::text END AS expected_on
    FROM practice_setting s
    JOIN practice_run r ON r.id = s.run_id
    JOIN practice_edition e ON e.id = r.edition_id
    JOIN console_user fu ON fu.id = s.frozen_by
    LEFT JOIN console_user eu ON eu.id = s.ended_by
    LEFT JOIN practice_verdict v ON v.setting_id = s.id
   CROSS JOIN LATERAL (
     SELECT count(*) FILTER (WHERE one.has)::int AS counted,
            count(*) FILTER (WHERE NOT one.has
                               AND one.kickoff_at >= s.frozen_at + interval '15 minutes')::int AS missed,
            (array_agg(one.kickoff_at ORDER BY one.kickoff_at)
               FILTER (WHERE one.has))[s.matches_needed] AS filled_at
       FROM (SELECT f.kickoff_at, ${HAS_FORECAST} AS has
               FROM fixture f JOIN season se ON se.id = f.season_id
              WHERE v.setting_id IS NULL
                AND se.competition_id = ANY (e.competitions) AND f.status = 'finished'
                AND f.kickoff_at > s.frozen_at AND f.kickoff_at < coalesce(s.ended_at, $1)
                AND EXISTS (SELECT 1 FROM fixture_score x
                             WHERE x.fixture_id = f.id AND x.kind = 'full_time')) one) n
   ORDER BY s.ended_at DESC NULLS FIRST, s.place`;

@Injectable()
export class PracticeSettings {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly audit: ConsoleAudit,
  ) {}

  /** The five places, the settings that ran before, and what the next freeze is held to. */
  async shown(now: Date): Promise<Pick<PracticeResponse, 'places' | 'ended' | 'next_level'>> {
    const { rows } = await this.pool.query<SettingRow>(SETTINGS, [now]);
    const { rows: runs } = await this.pool.query<RunRow>(`${RUNS} WHERE r.id = ANY ($1::uuid[])`, [
      rows.map((row) => row.run_id),
    ]);
    const byId = new Map(runs.map((run) => [run.id, run]));
    const all = rows.map((row) => settingOf(row, byId.get(row.run_id)!));
    const running = all.filter((one) => one.ended_at === null);
    return {
      places: Array.from(
        { length: PRACTICE_PLACES },
        (_, at) => running.find((one) => one.place === at + 1) ?? null,
      ),
      ended: all.filter((one) => one.ended_at !== null),
      next_level: rounded(levelOf(rows.length + 1)),
    };
  }

  /** The place, the count of matches and the level are the server's: nobody chooses their own test. */
  freeze({ run_id, name, reason }: PracticeFreezeRequest, by: ConsoleMe): Promise<SettingOutcome> {
    return this.held(async (client) => {
      const room = await roomFor(client, by, SETTING_CEILING, FROZEN);
      if (room !== null) return room;
      const { rows: found } = await client.query<{
        question: StoredQuestion;
        question_sha256: string;
        newest: boolean;
      }>(
        `SELECT r.question, r.question_sha256, e.number = (SELECT max(number) FROM practice_edition) AS newest
           FROM practice_run r JOIN practice_edition e ON e.id = r.edition_id WHERE r.id = $1`,
        [run_id],
      );
      const run = found[0];
      if (run === undefined) return { kind: 'absent' };
      if (!run.newest) return { kind: 'refused', reason: SETTING_REFUSED.older };
      if (run.question.competitions !== null || run.question.periods !== null)
        return { kind: 'refused', reason: SETTING_REFUSED.part };
      const { rows: ever } = await client.query<{ asked: string; place: number; runs: boolean }>(
        `SELECT s.place, r.question_sha256 AS asked, s.ended_at IS NULL AS runs
           FROM practice_setting s JOIN practice_run r ON r.id = s.run_id`,
      );
      const running = ever.filter((one) => one.runs);
      if (running.some((one) => one.asked === run.question_sha256))
        return { kind: 'refused', reason: SETTING_REFUSED.running };
      const place = Array.from({ length: PRACTICE_PLACES }, (_, at) => at + 1).find(
        (one) => !running.some((other) => other.place === one),
      );
      if (place === undefined) return { kind: 'refused', reason: SETTING_REFUSED.full };
      const level = levelOf(ever.length + 1);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO practice_setting (run_id, place, name, reason, matches_needed, level, frozen_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [run_id, place, name, reason, PRACTICE_MATCHES_NEEDED, level, by.id],
      );
      const id = rows[0]!.id;
      await this.audit.write(client, {
        actorId: by.id,
        actorName: by.username,
        action: FROZEN,
        targetType: 'practice_setting',
        targetId: id,
        reason,
        previous: null,
        next: { run_id, place, name, matches_needed: PRACTICE_MATCHES_NEEDED, level },
      });
      return { kind: 'done', id };
    });
  }

  /** Never refused for the hour's ceiling: whoever froze one by mistake can always stop it. */
  stop(id: string, reason: string, by: ConsoleMe): Promise<SettingOutcome> {
    return this.held(async (client) => {
      if (!(await isOpen(client, by))) return { kind: 'closed' };
      const { rows } = await client.query<{ place: number; name: string; frozen_at: Date }>(
        `UPDATE practice_setting SET ended_at = now(), ended_by = $2, ended_why = $3
          WHERE id = $1 AND ended_at IS NULL RETURNING place, name, frozen_at`,
        [id, by.id, reason],
      );
      const was = rows[0];
      if (was === undefined) {
        const { rows: there } = await client.query(`SELECT 1 FROM practice_setting WHERE id = $1`, [
          id,
        ]);
        return there.length === 0
          ? { kind: 'absent' }
          : { kind: 'refused', reason: SETTING_REFUSED.ended };
      }
      await this.audit.write(client, {
        actorId: by.id,
        actorName: by.username,
        action: STOPPED,
        targetType: 'practice_setting',
        targetId: id,
        reason,
        previous: { place: was.place, name: was.name, frozen_at: was.frozen_at.toISOString() },
        next: null,
      });
      return { kind: 'done', id };
    });
  }

  private held(work: (client: PoolClient) => Promise<SettingOutcome>): Promise<SettingOutcome> {
    return inOneWrite(this.pool, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [SETTINGS_LOCK]);
      return work(client);
    });
  }
}

const settingOf = (row: SettingRow, run: RunRow): PracticeSetting => ({
  id: row.id,
  place: row.place,
  name: row.name,
  run: rowOf(run),
  frozen_by: row.frozen_by,
  frozen_at: row.frozen_at.toISOString(),
  reason: row.reason,
  matches_needed: row.matches_needed,
  level: rounded(row.level),
  counted: row.through_day === null ? row.counted : row.judged,
  missed: row.through_day === null ? row.missed : row.result.missed,
  last_updated_at: row.last_at?.toISOString() ?? null,
  coverage: coverageOf(row),
  expected_on: row.expected_on,
  ended_at: row.ended_at?.toISOString() ?? null,
  ended_by: row.ended_by,
  ended_why: row.ended_why,
  verdict: row.through_day === null ? null : verdictOf(row, row.through_day),
});

const verdictOf = (row: SettingRow, through_day: string): PracticeVerdict => {
  const { days, missed, left_out, machine, lines } = row.result;
  const { gain, low, high, answer } = row;
  const shown = ({ gain, low, high, answer }: StoredVerdict['machine']) =>
    rounded({ gain, low, high, answer });
  return {
    made_at: row.verdict_at.toISOString(),
    through_day,
    matches: row.judged,
    days,
    missed,
    left_out,
    comparisons: [
      { against: 'strength', ...shown({ gain, low, high, answer }) },
      { against: 'machine', ...shown(machine) },
    ],
    lines: rounded(lines),
  };
};

const coverageOf = ({ last_at, late }: SettingRow): CoverageState =>
  late ? 'delayed' : last_at === null ? 'not_supplied' : 'available';
