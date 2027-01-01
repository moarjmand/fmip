import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../database/database.module';
import { ConsoleAudit } from '../agents-console/console-audit.service';
import { ForecastService } from '../forecast/forecast.service';
import { PracticeStore } from './internal/practice-store';
import { inOneWrite } from './internal/practice-writes';
import { SETTINGS_LOCK } from './internal/settings';
import {
  type Counted,
  type Ending,
  VERDICT_DAYS,
  VERDICT_METHOD,
  judgementOf,
} from './internal/verdict';

const MADE = 'practice.verdict_made';

/**
 * The matches a setting `s` of a run `r` is judged on, with its forecast `p`
 * of them and the numbers `c` it was made from: a league match of its edition
 * played to its end, on the day and the way round of those numbers, with the
 * forecast made before it was in play. The page counts by the same rule
 * (`internal/settings.ts`), and the database holds the verdict to it.
 */
const COUNTED = `
  FROM practice_forecast p
  JOIN practice_coming c ON c.id = p.coming_id
  JOIN fixture f ON f.id = c.fixture_id
  JOIN fixture_score x ON x.fixture_id = f.id AND x.kind = 'full_time'
  LEFT JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
  LEFT JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
 WHERE p.setting_id = s.id AND f.status = 'finished' AND f.kickoff_at > s.frozen_at
   AND c.match_day = (f.kickoff_at AT TIME ZONE 'UTC')::date
   AND h.team_id IS DISTINCT FROM c.away_team_id AND a.team_id IS DISTINCT FROM c.home_team_id
   AND p.made_at < least(f.kickoff_at, coalesce(f.first_live_at, f.kickoff_at))`;

interface Due {
  id: string;
  name: string;
  level: number;
  edition_id: string;
  through_day: string;
}

interface Row {
  coming_id: string;
  fixture_id: string;
  made_at: Date;
  day: number;
  base_home: number;
  base_away: number;
  numbers: (number | null)[];
  p_home: number;
  p_draw: number;
  p_away: number;
  ending: Ending;
}

/**
 * Judges each frozen setting once (T-2510, D-662): two days after the day that
 * filled its count, on every match counted by then. Nothing is looked at
 * before that day, and nothing is said again after it.
 */
@Injectable()
export class PracticeVerdicts {
  private readonly log = new Logger('Practice');

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly store: PracticeStore,
    private readonly audit: ConsoleAudit,
    private readonly forecasts: ForecastService,
  ) {}

  /** Makes those that are due. One that breaks costs no other its verdict, and then it is thrown. */
  async run(now: Date = new Date()): Promise<{ made: number }> {
    const { rows: due } = await this.pool.query<Due>(
      `SELECT s.id, s.name, s.level, r.edition_id, n.day::text AS through_day
         FROM practice_setting s
         JOIN practice_run r ON r.id = s.run_id
        CROSS JOIN LATERAL (
            SELECT c.match_day AS day ${COUNTED}
             ORDER BY c.match_day OFFSET s.matches_needed - 1 LIMIT 1) n
        WHERE s.ended_at IS NULL AND n.day + $2::int <= ($1::timestamptz AT TIME ZONE 'UTC')::date
        ORDER BY s.place`,
      [now, VERDICT_DAYS],
    );
    let made = 0;
    const broken: unknown[] = [];
    for (const one of due)
      try {
        if (await this.judge(one)) made += 1;
      } catch (error) {
        broken.push(error);
      }
    if (broken.length > 0)
      throw new AggregateError(
        broken,
        `practice verdicts not made for ${broken.length}: ${String(broken[0])}`,
      );
    return { made };
  }

  /** False when it ended meanwhile: stopped by a person, or judged by another process. */
  private async judge({ id, name, level, edition_id, through_day }: Due): Promise<boolean> {
    const { rows, left } = await this.atOnce(async (client) => {
      const counted = await client.query<Row>(
        `SELECT one.* FROM practice_setting s CROSS JOIN LATERAL (
         SELECT c.id AS coming_id, c.fixture_id, c.made_at, c.match_day - DATE '1970-01-01' AS day,
                c.base_home, c.base_away, c.numbers, p.p_home, p.p_draw, p.p_away,
                CASE WHEN x.home > x.away THEN 0 WHEN x.home = x.away THEN 1 ELSE 2 END AS ending
         ${COUNTED} AND c.match_day <= $2::date) one
        WHERE s.id = $1 ORDER BY one.day, one.coming_id`,
        [id, through_day],
      );
      return { rows: counted.rows, left: await leftOut(client, id, through_day, counted.rows) };
    });
    const { table } = await this.store.editionOf(edition_id);
    const site = await this.forecasts.publishedAt(
      rows.map((row) => ({ fixture_id: row.fixture_id, at: row.made_at })),
    );
    const said = judgementOf(
      table,
      rows.map((row) => countedOf(row, site.get(row.fixture_id) ?? null)),
      level,
    );
    const { strength, machine, matches, days, bar, lines } = said;
    return inOneWrite(this.pool, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [SETTINGS_LOCK]);
      const { rows: running } = await client.query<{ place: number; frozen_at: Date }>(
        `SELECT place, frozen_at FROM practice_setting WHERE id = $1 AND ended_at IS NULL FOR UPDATE`,
        [id],
      );
      const [was] = running;
      if (was === undefined) return false;
      // The setting ends with it: the database's own rule.
      await client.query(
        `INSERT INTO practice_verdict (setting_id, through_day, matches, gain, low, high, answer,
                                       method, result, evidence)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          through_day,
          matches,
          strength.gain,
          strength.low,
          strength.high,
          strength.answer,
          VERDICT_METHOD,
          JSON.stringify({ days, bar, spread: strength.spread, machine, lines, ...left }),
          JSON.stringify(rows.map((row) => [row.coming_id, row.ending])),
        ],
      );
      await this.audit.write(client, {
        actorId: null,
        actorName: 'automation',
        action: MADE,
        targetType: 'practice_setting',
        targetId: id,
        reason: 'the matches it waited for are played',
        previous: { place: was.place, name, frozen_at: was.frozen_at.toISOString() },
        next: { through_day, matches, answer: strength.answer, machine: machine.answer },
      });
      return true;
    }).then((made) => {
      // That it was made, and nothing of what it says.
      if (made) this.log.log('practice verdict made', { event: 'practice.verdict', setting: id });
      return made;
    });
  }

  /** Reads of one moment: a result that comes in between them is in all of them, or in none. */
  private async atOnce<T>(read: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const found = await read(client);
      await client.query('COMMIT');
      client.release();
      return found;
    } catch (error) {
      // Its transaction goes with it.
      client.release(true);
      throw error;
    }
  }
}

/**
 * What a verdict is not on, up to its day: `missed` were played then without a
 * forecast that counts; `left_out` had one for such a day, and were put off,
 * broken off or awarded, or had no result in time.
 */
async function leftOut(
  client: PoolClient,
  id: string,
  through_day: string,
  counted: readonly Row[],
): Promise<{ missed: number; left_out: number }> {
  const played = await client.query<{ id: string }>(
    `SELECT f.id
       FROM practice_setting s
       JOIN practice_run r ON r.id = s.run_id
       JOIN practice_edition e ON e.id = r.edition_id
       JOIN season se ON se.competition_id = ANY (e.competitions)
       JOIN fixture f ON f.season_id = se.id
      WHERE s.id = $1 AND f.status = 'finished'
        AND f.kickoff_at >= s.frozen_at + interval '15 minutes'
        AND (f.kickoff_at AT TIME ZONE 'UTC')::date <= $2::date
        AND EXISTS (SELECT 1 FROM fixture_score x WHERE x.fixture_id = f.id AND x.kind = 'full_time')`,
    [id, through_day],
  );
  const forecast = await client.query<{ id: string }>(
    `SELECT DISTINCT c.fixture_id AS id
       FROM practice_forecast p JOIN practice_coming c ON c.id = p.coming_id
      WHERE p.setting_id = $1 AND c.match_day <= $2::date`,
    [id, through_day],
  );
  const has = new Set(counted.map((row) => row.fixture_id));
  const missed = new Set(played.rows.map((match) => match.id).filter((match) => !has.has(match)));
  return {
    missed: missed.size,
    left_out: forecast.rows.filter((match) => !has.has(match.id) && !missed.has(match.id)).length,
  };
}

const countedOf = (row: Row, published: Counted['published']): Counted => ({
  day: row.day,
  base: [row.base_home, row.base_away],
  numbers: row.numbers,
  said: { home: row.p_home, draw: row.p_draw, away: row.p_away },
  published,
  ending: row.ending,
});
