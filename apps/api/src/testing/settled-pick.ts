import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { withTriggersOff } from './cleanup';

const PREMIER_LEAGUE = '00000000-0000-4000-8000-000000000201';

/**
 * Settled picks for a database spec, each on a fixture of its own in a season
 * only this spec uses (T-2061). The all-time board lists a member only with a
 * settled prediction in the last `activeWithinDays` days (D-500), so a spec
 * that ranks snapshots it wrote by hand gives each member one of these.
 *
 * `settledAt` is the caller's clock, never the database's: the board counts
 * its window back from the API's `new Date()`, and the compose database's
 * clock is known to drift.
 *
 * A settled pick makes its member a candidate for any recompute another spec
 * runs (`POST /ratings/recompute`), which writes a snapshot from the picks
 * alone; a spec that asserts a hand-written snapshot therefore dates it after
 * any such recompute (`computed_at` in the future), so it stays the newest.
 */
export class SettledPicks {
  private readonly season = randomUUID();
  private readonly fixtures: string[] = [];
  private seasonMade = false;

  constructor(
    private readonly pool: Pool,
    private readonly label: string,
  ) {}

  /** One settled, correct pick for the member, settled at `settledAt`. */
  async add(userId: string, settledAt: Date): Promise<void> {
    if (!this.seasonMade) {
      await this.pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date)
         VALUES ($1, $2, $3, DATE '2020-08-01', DATE '2040-05-31')`,
        [this.season, PREMIER_LEAGUE, this.label],
      );
      this.seasonMade = true;
    }
    const fixtureId = randomUUID();
    this.fixtures.push(fixtureId);
    // Kick-off in the future so the lock lets the version in; nothing here reads it.
    await this.pool.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status)
       VALUES ($1, $2, now() + interval '1 day', 'scheduled')`,
      [fixtureId, this.season],
    );
    const prediction = await this.pool.query<{ id: string }>(
      `INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2) RETURNING id`,
      [userId, fixtureId],
    );
    const predictionId = prediction.rows[0]!.id;
    // The member's own count against the hour's version ceiling (T-2037).
    await this.pool.query(`DELETE FROM rate_window WHERE user_id = $1 AND action = 'prediction'`, [
      userId,
    ]);
    const version = await this.pool.query<{ id: string }>(
      `INSERT INTO prediction_version
         (prediction_id, version_number, outcome, home_goals, away_goals, confidence)
       VALUES ($1, 1, 'home', 2, 1, 3) RETURNING id`,
      [predictionId],
    );
    const run = await this.pool.query<{ id: string }>(
      `INSERT INTO settlement_run (fixture_id, settled) VALUES ($1, 1) RETURNING id`,
      [fixtureId],
    );
    await this.pool.query(
      `INSERT INTO settlement
         (run_id, prediction_id, version_id, fixture_id, settled_at, status, actual_home,
          actual_away, outcome_correct, score_predicted, score_correct, confidence)
       VALUES ($1, $2, $3, $4, $5, 'settled', 2, 1, true, true, true, 3)`,
      [run.rows[0]!.id, predictionId, version.rows[0]!.id, fixtureId, settledAt.toISOString()],
    );
  }

  /** Removes every pick, fixture and the season; call before the accounts go. */
  async remove(): Promise<void> {
    const fixtures = this.fixtures;
    await withTriggersOff(this.pool, async (client) => {
      await client.query(`DELETE FROM settlement WHERE fixture_id = ANY($1::uuid[])`, [fixtures]);
      await client.query(`DELETE FROM settlement_run WHERE fixture_id = ANY($1::uuid[])`, [
        fixtures,
      ]);
      await client.query(
        `DELETE FROM prediction_version WHERE prediction_id IN
           (SELECT id FROM user_prediction WHERE fixture_id = ANY($1::uuid[]))`,
        [fixtures],
      );
    });
    await this.pool.query(`DELETE FROM user_prediction WHERE fixture_id = ANY($1::uuid[])`, [
      fixtures,
    ]);
    await this.pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
    if (this.seasonMade) await this.pool.query(`DELETE FROM season WHERE id = $1`, [this.season]);
  }
}
