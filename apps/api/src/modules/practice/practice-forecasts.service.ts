import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PracticeDials } from '@fmip/contracts';
import type { Pool } from 'pg';
import { PG_POOL } from '../../database/database.module';
import { type Chances, type Coming, forecaster } from './internal/arithmetic';
import { type Edition, PracticeStore } from './internal/practice-store';

interface Missing {
  setting_id: string;
  coming_id: string;
  base_home: number;
  base_away: number;
  numbers: (number | null)[];
}

/**
 * What the database refuses between our reading and our writing: the match has
 * begun, or a person has stopped the setting. Neither is a fault.
 */
const TOO_LATE = (error: unknown): boolean =>
  error instanceof Error &&
  ((error as { code?: string }).code === 'PL001' ||
    (error as { constraint?: string }).constraint === 'practice_forecast_own');

/**
 * What each frozen setting says of the matches to come (T-2508, D-662), written
 * before they begin. The model service makes a match's numbers on the eve of
 * its day; here they only meet the setting's own weights, which never change.
 * Every run looks for what has no forecast yet, so a stopped one is caught up
 * by the next; what has begun meanwhile is missed for good, and never made up.
 */
@Injectable()
export class PracticeForecasts {
  private readonly log = new Logger('Practice');
  /** Of the running settings: worked out once, since neither dials nor edition ever change. */
  private readonly says = new Map<string, (match: Coming) => Chances>();

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly store: PracticeStore,
  ) {}

  /**
   * Writes what is missing, and says how many were written. What breaks costs
   * its own match or setting alone: the rest are written, and then it is thrown,
   * so that the job has failed and the watchdog says so.
   */
  async run(): Promise<{ written: number; late: number }> {
    const { rows: running } = await this.pool.query<{
      id: string;
      edition_id: string;
      dials: PracticeDials;
    }>(
      `SELECT s.id, r.edition_id, r.question -> 'dials' AS dials
         FROM practice_setting s JOIN practice_run r ON r.id = s.run_id
        WHERE s.ended_at IS NULL ORDER BY s.place`,
    );
    for (const id of this.says.keys())
      if (!running.some((setting) => setting.id === id)) this.says.delete(id);
    const { rows: missing } = await this.pool.query<Missing>(
      `SELECT s.id AS setting_id, c.id AS coming_id, c.base_home, c.base_away, c.numbers
         FROM practice_setting s
         JOIN practice_run r ON r.id = s.run_id
         JOIN practice_coming c ON c.edition_id = r.edition_id
         JOIN fixture f ON f.id = c.fixture_id
        WHERE s.ended_at IS NULL AND f.kickoff_at > now()
          AND NOT prediction_lock_reached(f.kickoff_at, f.first_live_at, f.status)
          AND c.match_day = (f.kickoff_at AT TIME ZONE 'UTC')::date
          AND NOT EXISTS (SELECT 1 FROM practice_forecast p
                           WHERE p.setting_id = s.id AND p.coming_id = c.id)
        ORDER BY f.kickoff_at`,
    );
    const counts = { written: 0, late: 0 };
    /** Read once a run: after a start the five may all wait for the same one. */
    const tables = new Map<string, Edition['table']>();
    const broken: unknown[] = [];
    for (const { id, edition_id, dials } of running) {
      const own = missing.filter((one) => one.setting_id === id);
      if (own.length === 0) continue;
      let says = this.says.get(id);
      if (says === undefined) {
        try {
          const table = tables.get(edition_id) ?? (await this.store.editionOf(edition_id)).table;
          tables.set(edition_id, table);
          says = forecaster(table, dials);
        } catch (error) {
          broken.push(error);
          continue;
        }
        this.says.set(id, says);
      }
      // One at a time, so that a match that begins now costs no other its forecast.
      for (const one of own) {
        try {
          const { home, draw, away } = says({
            base: [one.base_home, one.base_away],
            numbers: one.numbers,
          });
          const { rowCount } = await this.pool.query(
            `INSERT INTO practice_forecast (setting_id, coming_id, p_home, p_draw, p_away)
             VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
            [id, one.coming_id, home, draw, away],
          );
          counts.written += rowCount ?? 0;
        } catch (error) {
          if (TOO_LATE(error)) counts.late += 1;
          else broken.push(error);
        }
      }
    }
    // How many, and nothing of what they say.
    if (counts.written > 0 || counts.late > 0)
      this.log.log('practice forecasts written', { event: 'practice.forecasts', ...counts });
    if (broken.length > 0)
      throw new AggregateError(
        broken,
        `practice forecasts not made for ${broken.length}: ${String(broken[0])}`,
      );
    return counts;
  }
}
