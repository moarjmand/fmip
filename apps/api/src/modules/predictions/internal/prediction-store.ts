import { Inject, Injectable } from '@nestjs/common';
import type {
  FriendPrediction,
  GroupPredictionCall,
  Prediction,
  PredictionHistoryItem,
  PredictionOutcome,
  PredictionReasonTag,
  PredictionVersion,
  Settlement,
  SettlementVoidReason,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { LOCK_REACHED_SQL } from './lock';
import { isSameSubmission } from './resubmission';
import type { PredictionInput } from './validation';

export interface FixtureLock {
  id: string;
  kickoffAt: Date;
  firstLiveAt: Date | null;
  status: string;
}

interface VersionRow {
  id: string;
  version_number: number;
  outcome: PredictionOutcome;
  home_goals: number | null;
  away_goals: number | null;
  confidence: number;
  reason_tags: PredictionReasonTag[];
  explanation: string | null;
  submitted_at: Date;
}

const toVersion = (row: VersionRow): PredictionVersion => ({
  id: row.id,
  version_number: row.version_number,
  outcome: row.outcome,
  score:
    row.home_goals !== null && row.away_goals !== null
      ? { home: row.home_goals, away: row.away_goals }
      : null,
  confidence: row.confidence,
  reason_tags: row.reason_tags,
  explanation: row.explanation,
  submitted_at: row.submitted_at.toISOString(),
});

interface SettlementRow {
  id: string;
  status: 'settled' | 'void';
  void_reason: SettlementVoidReason | null;
  actual_home: number | null;
  actual_away: number | null;
  outcome_correct: boolean | null;
  score_predicted: boolean;
  score_correct: boolean | null;
  confidence: number;
  settled_at: Date;
  version_number: number;
}

/**
 * A settlement row as the contract's `Settlement`.
 *
 * One mapper for the single read and the bulk one (T-246), because the
 * comparison must show *the* settlement and not a second reading of it.
 */
const toSettlement = (row: SettlementRow): Settlement => ({
  id: row.id,
  status: row.status,
  void_reason: row.void_reason,
  actual:
    row.actual_home !== null && row.actual_away !== null
      ? { home: row.actual_home, away: row.actual_away }
      : null,
  outcome_correct: row.outcome_correct,
  score_predicted: row.score_predicted,
  score_correct: row.score_correct,
  confidence: row.confidence,
  settled_at: row.settled_at.toISOString(),
  version_number: row.version_number,
});

const SETTLEMENT_COLUMNS = `s.id, s.status, s.void_reason, s.actual_home, s.actual_away,
              s.outcome_correct, s.score_predicted, s.score_correct, s.confidence,
              s.settled_at, v.version_number`;

/** SQLSTATE raised by refuse_prediction_after_kickoff() (migrations 1758900000000, 1765901902400). */
export const LOCKED_SQLSTATE = 'PL001';

export class PredictionLockedError extends Error {
  constructor() {
    super('predictions are locked');
    this.name = 'PredictionLockedError';
  }
}

/** The match's home and away were turned since the pick was worked out (T-2392). */
export class SidesTurnedError extends Error {
  constructor() {
    super('the match was turned round');
    this.name = 'SidesTurnedError';
  }
}

/**
 * SQLSTATE raised by `refuse_over_rate()` and `refuse_prediction_over_rate()`
 * (migrations 1760000000000, 1765901902500).
 */
export const OVER_RATE_SQLSTATE = 'PL005';

/** More versions this hour than the `prediction` ceiling allows (T-2037). */
export class PredictionRateLimitedError extends Error {
  constructor() {
    super('more predictions this hour than the ceiling allows');
    this.name = 'PredictionRateLimitedError';
  }
}

/** Who of a set of accounts called a match which way. */
export interface CallsOnFixture {
  kickoffAt: Date;
  locked: boolean;
  /** How many of the accounts asked about are people. */
  people: number;
  calls: GroupPredictionCall[];
  /** The robots' calls, shown apart. */
  robots: GroupPredictionCall[];
}

/** SQL for the predictions boundary (D-025). Versions are only ever inserted. */
@Injectable()
export class PostgresPredictionStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Of `userIds`, the live accounts that follow either team or the
   * competition of this match, or have predicted it themselves (T-832).
   * People: a robot who is a friend is told nothing (D-658).
   */
  async interested(fixtureId: string, userIds: string[]): Promise<string[]> {
    if (userIds.length === 0) return [];
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT u.id
         FROM person_account u
        WHERE u.id = ANY($2::uuid[])
          AND u.status <> 'deleted'
          AND (EXISTS (SELECT 1 FROM user_prediction p
                        WHERE p.user_id = u.id AND p.fixture_id = $1)
               OR EXISTS (SELECT 1 FROM followed_entity fe
                           WHERE fe.user_id = u.id
                             AND ((fe.entity_type = 'team'
                                   AND fe.entity_id IN (SELECT team_id FROM fixture_participant
                                                         WHERE fixture_id = $1))
                                  OR (fe.entity_type = 'competition'
                                      AND fe.entity_id = (SELECT s.competition_id
                                                            FROM fixture f
                                                            JOIN season s ON s.id = f.season_id
                                                           WHERE f.id = $1)))))
        ORDER BY u.id`,
      [fixtureId, userIds],
    );
    return rows.map((row) => row.id);
  }

  async fixtureLock(fixtureId: string): Promise<FixtureLock | null> {
    const { rows } = await this.pool.query<{
      id: string;
      kickoff_at: Date;
      first_live_at: Date | null;
      status: string;
    }>(`SELECT id, kickoff_at, first_live_at, status FROM fixture WHERE id = $1`, [fixtureId]);
    const row = rows[0];
    return row === undefined
      ? null
      : {
          id: row.id,
          kickoffAt: row.kickoff_at,
          firstLiveAt: row.first_live_at,
          status: row.status,
        };
  }

  /**
   * Writes the next version inside one transaction: the prediction row is
   * created on first submission and only touched (updated_at) afterwards;
   * the version number is MAX + 1 under the row's lock, so two submissions
   * racing each other cannot share a number.
   *
   * A submission identical to the newest version (`isSameSubmission`, T-2037)
   * writes nothing -- not even `updated_at` -- and answers the prediction as
   * it stands, `appended: false`. A version the hour's ceiling refuses
   * (`prediction_version_volume_guard`, PL005) is `PredictionRateLimitedError`.
   *
   * With `homeTeamId`, the pick is written only while that side is at home: under
   * the lock `fixture-turn.mjs` takes for the match, so that a turn sets it
   * aside or it is `SidesTurnedError`, never a pick on the old sides.
   */
  async submit(
    userId: string,
    fixtureId: string,
    input: PredictionInput,
    homeTeamId?: string,
  ): Promise<{ prediction: Prediction; appended: boolean }> {
    const client = await this.pool.connect();
    let appended = true;
    try {
      await client.query('BEGIN');
      if (homeTeamId !== undefined) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('settlement:' || $1::text))`, [
          fixtureId,
        ]);
        const home = await client.query(
          `SELECT 1 FROM fixture_participant
            WHERE fixture_id = $1 AND side = 'home' AND team_id = $2`,
          [fixtureId, homeTeamId],
        );
        if (home.rows.length === 0) throw new SidesTurnedError();
      }
      const upsert = await client.query<{ id: string }>(
        `INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2)
           ON CONFLICT (user_id, fixture_id) DO UPDATE SET updated_at = now()
           RETURNING id`,
        [userId, fixtureId],
      );
      const predictionId = upsert.rows[0]?.id;
      if (predictionId === undefined) throw new Error('user_prediction upsert returned no row');
      await client.query(`SELECT id FROM user_prediction WHERE id = $1 FOR UPDATE`, [predictionId]);
      const newest = await client.query<VersionRow>(
        `SELECT id, version_number, outcome, home_goals, away_goals, confidence, reason_tags,
                explanation, submitted_at
           FROM prediction_version WHERE prediction_id = $1
          ORDER BY version_number DESC LIMIT 1`,
        [predictionId],
      );
      const latest = newest.rows[0];
      if (latest !== undefined && isSameSubmission(toVersion(latest), input)) {
        appended = false;
        await client.query('ROLLBACK');
      } else {
        await client.query(
          `INSERT INTO prediction_version
             (prediction_id, version_number, outcome, home_goals, away_goals, confidence, reason_tags, explanation)
           SELECT $1, COALESCE(MAX(version_number), 0) + 1, $2, $3, $4, $5, $6::text[], $7
             FROM prediction_version WHERE prediction_id = $1`,
          [
            predictionId,
            input.outcome,
            input.score?.home ?? null,
            input.score?.away ?? null,
            input.confidence,
            input.reasonTags,
            input.explanation,
          ],
        );
        await client.query('COMMIT');
      }
    } catch (error: unknown) {
      await client.query('ROLLBACK');
      const code = (error as { code?: string }).code;
      if (code === LOCKED_SQLSTATE) throw new PredictionLockedError();
      if (code === OVER_RATE_SQLSTATE) throw new PredictionRateLimitedError();
      throw error;
    } finally {
      client.release();
    }
    const prediction = await this.find(userId, fixtureId);
    if (prediction === null) throw new Error('prediction vanished after submit');
    return { prediction, appended };
  }

  /** Whether the account is one of the site's robots (D-610); an account that is not there is none. */
  async isRobot(accountId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ robot: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM user_account WHERE id = $1 AND kind = 'robot') AS robot`,
      [accountId],
    );
    return rows[0]?.robot === true;
  }

  async find(userId: string, fixtureId: string): Promise<Prediction | null> {
    const { rows } = await this.pool.query<{ id: string; kickoff_at: Date; locked: boolean }>(
      `SELECT p.id, f.kickoff_at, ${LOCK_REACHED_SQL} AS locked
         FROM user_prediction p JOIN fixture f ON f.id = p.fixture_id
        WHERE p.user_id = $1 AND p.fixture_id = $2`,
      [userId, fixtureId],
    );
    const head = rows[0];
    if (head === undefined) return null;
    const versions = await this.pool.query<VersionRow>(
      `SELECT id, version_number, outcome, home_goals, away_goals, confidence, reason_tags,
              explanation, submitted_at
         FROM prediction_version WHERE prediction_id = $1 ORDER BY version_number`,
      [head.id],
    );
    const list = versions.rows.map(toVersion);
    const latest = list.at(-1);
    if (latest === undefined) return null;
    const settlement = await this.currentSettlement(head.id);
    return {
      id: head.id,
      fixture_id: fixtureId,
      locks_at: head.kickoff_at.toISOString(),
      locked: head.locked,
      latest,
      versions: list,
      settlement,
    };
  }

  /**
   * A member's predictions, newest kick-off first (T-056), with the fixture
   * as the match centre names it, every version and the current settlement.
   * `total` counts the whole history; the page is `limit` from `offset`.
   *
   * With `reader` (a robot's history, D-610 point 9) a pick on a match still
   * open is left out, and counted in `withheld`, unless that reader has
   * picked the match too; `viewerId` is null for a visitor.
   */
  async history(
    userId: string,
    limit: number,
    offset: number,
    reader?: { viewerId: string | null },
  ): Promise<{ total: number; withheld: number; items: PredictionHistoryItem[] }> {
    const seen =
      reader === undefined
        ? 'true'
        : `(${LOCK_REACHED_SQL} OR EXISTS (SELECT 1 FROM user_prediction own
                                       WHERE own.fixture_id = p.fixture_id AND own.user_id = $2))`;
    const whose = reader === undefined ? [userId] : [userId, reader.viewerId];
    const { rows: counts } =
      reader === undefined
        ? await this.pool.query<{ total: number; withheld: number }>(
            `SELECT count(*)::int AS total, 0 AS withheld FROM user_prediction WHERE user_id = $1`,
            whose,
          )
        : await this.pool.query<{ total: number; withheld: number }>(
            `SELECT count(*) FILTER (WHERE ${seen})::int AS total,
                    count(*) FILTER (WHERE NOT ${seen})::int AS withheld
               FROM user_prediction p JOIN fixture f ON f.id = p.fixture_id
              WHERE p.user_id = $1`,
            whose,
          );
    const { total, withheld } = counts[0]!;
    if (total === 0) return { total, withheld, items: [] };

    const { rows } = await this.pool.query<{
      id: string;
      fixture_id: string;
      kickoff_at: Date;
      locked: boolean;
      status: string;
      competition_id: string;
      competition_name: string;
      home_id: string;
      home_name: string;
      home_short_name: string | null;
      away_id: string;
      away_name: string;
      away_short_name: string | null;
      score_home: number | null;
      score_away: number | null;
    }>(
      `SELECT p.id, p.fixture_id, f.kickoff_at, ${LOCK_REACHED_SQL} AS locked, f.status,
              c.id AS competition_id, c.name AS competition_name,
              h.team_id AS home_id, th.name AS home_name, th.short_name AS home_short_name,
              a.team_id AS away_id, ta.name AS away_name, ta.short_name AS away_short_name,
              COALESCE(ft.home, cur.home) AS score_home, COALESCE(ft.away, cur.away) AS score_away
         FROM user_prediction p
         JOIN fixture f ON f.id = p.fixture_id
         JOIN season se ON se.id = f.season_id
         JOIN competition c ON c.id = se.competition_id
         JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
         JOIN team th ON th.id = h.team_id
         JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
         JOIN team ta ON ta.id = a.team_id
         LEFT JOIN fixture_score ft ON ft.fixture_id = f.id AND ft.kind = 'full_time'
         LEFT JOIN fixture_score cur ON cur.fixture_id = f.id AND cur.kind = 'current'
        WHERE p.user_id = $1 AND ${seen}
        ORDER BY f.kickoff_at DESC, p.id
        LIMIT $${whose.length + 1} OFFSET $${whose.length + 2}`,
      [...whose, limit, offset],
    );
    if (rows.length === 0) return { total, withheld, items: [] };

    const ids = rows.map((r) => r.id);
    const versions = await this.pool.query<VersionRow & { prediction_id: string }>(
      `SELECT prediction_id, id, version_number, outcome, home_goals, away_goals, confidence,
              reason_tags, explanation, submitted_at
         FROM prediction_version WHERE prediction_id = ANY($1::uuid[])
        ORDER BY prediction_id, version_number`,
      [ids],
    );
    const byPrediction = new Map<string, PredictionVersion[]>();
    for (const row of versions.rows) {
      const list = byPrediction.get(row.prediction_id) ?? [];
      list.push(toVersion(row));
      byPrediction.set(row.prediction_id, list);
    }

    const items: PredictionHistoryItem[] = [];
    for (const r of rows) {
      const list = byPrediction.get(r.id) ?? [];
      const latest = list.at(-1);
      if (latest === undefined) continue;
      items.push({
        fixture: {
          id: r.fixture_id,
          kickoff_at: r.kickoff_at.toISOString(),
          status: r.status,
          competition: { id: r.competition_id, name: r.competition_name },
          home: { id: r.home_id, name: r.home_name, short_name: r.home_short_name },
          away: { id: r.away_id, name: r.away_name, short_name: r.away_short_name },
          score:
            r.score_home !== null && r.score_away !== null
              ? { home: r.score_home, away: r.score_away }
              : null,
        },
        prediction: {
          id: r.id,
          fixture_id: r.fixture_id,
          locks_at: r.kickoff_at.toISOString(),
          locked: r.locked,
          latest,
          versions: list,
          settlement: await this.currentSettlement(r.id),
        },
      });
    }
    return { total, withheld, items };
  }

  /** The newest settlement row of a prediction (T-052), or null. */
  private async currentSettlement(predictionId: string): Promise<Settlement | null> {
    const { rows } = await this.pool.query<SettlementRow>(
      `SELECT ${SETTLEMENT_COLUMNS}
         FROM settlement s JOIN prediction_version v ON v.id = s.version_id
        WHERE s.prediction_id = $1 ORDER BY s.settled_at DESC, s.id DESC LIMIT 1`,
      [predictionId],
    );
    const row = rows[0];
    return row === undefined ? null : toSettlement(row);
  }

  /**
   * What a set of members called one fixture (blueprint 8.2, T-246).
   *
   * Three queries whatever the size of the group: the calls, their versions,
   * and the newest settlement of each. The settlement is **read**, never
   * recomputed -- a comparison that scored the calls itself would be a second
   * settlement, and on the day the two disagreed there would be no saying which
   * was the product's answer (rule 8).
   *
   * People's calls and robots' apart, and how many of `userIds` are people: a
   * robot is nobody who said nothing (T-2450, D-658).
   */
  async callsOn(fixtureId: string, userIds: string[]): Promise<CallsOnFixture | null> {
    const fixture = await this.pool.query<{ kickoff_at: Date; locked: boolean }>(
      `SELECT f.kickoff_at, ${LOCK_REACHED_SQL} AS locked FROM fixture f WHERE f.id = $1`,
      [fixtureId],
    );
    const match = fixture.rows[0];
    if (match === undefined) return null;
    const { rows: counted } = await this.pool.query<{ people: number }>(
      `SELECT count(*)::int AS people FROM person_account WHERE id = ANY($1::uuid[])`,
      [userIds],
    );
    const found: CallsOnFixture = {
      kickoffAt: match.kickoff_at,
      locked: match.locked,
      people: counted[0]?.people ?? 0,
      calls: [],
      robots: [],
    };

    const { rows: predictions } = await this.pool.query<{
      id: string;
      username: string;
      display_name: string;
      robot: boolean;
    }>(
      `SELECT p.id, u.username, u.display_name, u.kind <> 'person' AS robot
         FROM user_prediction p
         JOIN user_account u ON u.id = p.user_id
        WHERE p.fixture_id = $1 AND p.user_id = ANY($2::uuid[]) AND u.status = 'active'`,
      [fixtureId, userIds],
    );
    if (predictions.length === 0) return found;

    const ids = predictions.map((row) => row.id);
    const [versions, settlements] = await Promise.all([
      this.pool.query<VersionRow & { prediction_id: string; revisions: string }>(
        `SELECT DISTINCT ON (prediction_id)
                prediction_id, id, version_number, outcome, home_goals, away_goals, confidence,
                reason_tags, explanation, submitted_at,
                count(*) OVER (PARTITION BY prediction_id)::text AS revisions
           FROM prediction_version
          WHERE prediction_id = ANY($1::uuid[])
          ORDER BY prediction_id, version_number DESC`,
        [ids],
      ),
      this.pool.query<SettlementRow & { prediction_id: string }>(
        `SELECT DISTINCT ON (s.prediction_id) s.prediction_id, ${SETTLEMENT_COLUMNS}
           FROM settlement s JOIN prediction_version v ON v.id = s.version_id
          WHERE s.prediction_id = ANY($1::uuid[])
          ORDER BY s.prediction_id, s.settled_at DESC, s.id DESC`,
        [ids],
      ),
    ]);

    const heads = new Map(versions.rows.map((row) => [row.prediction_id, row]));
    const settled = new Map(settlements.rows.map((row) => [row.prediction_id, row]));
    for (const row of predictions) {
      const head = heads.get(row.id);
      // A prediction with no version cannot happen -- the first version is
      // written with it -- and if it ever did, the member has called nothing.
      if (head === undefined) continue;
      const settlement = settled.get(row.id);
      (row.robot ? found.robots : found.calls).push({
        username: row.username,
        display_name: row.display_name,
        version: toVersion(head),
        revisions: Number(head.revisions),
        settlement: settlement === undefined ? null : toSettlement(settlement),
      });
    }
    for (const calls of [found.calls, found.robots])
      calls.sort(
        (a, b) =>
          b.version.confidence - a.version.confidence ||
          a.version.submitted_at.localeCompare(b.version.submitted_at) ||
          a.username.localeCompare(b.username),
      );
    return found;
  }

  /**
   * The standing calls of `userIds` whose latest version was submitted since
   * `since`, newest first (T-942). Three queries whatever the number of
   * friends: the calls with their fixtures and heads, the version counts, and
   * the newest settlement of each -- **read**, never recomputed (D-063).
   * People's: the newest calls of twenty robots would leave no friend's (T-2450).
   * Whose calls these may be is the caller's to have decided already.
   */
  async recentCalls(userIds: string[], since: Date, limit: number): Promise<FriendPrediction[]> {
    if (userIds.length === 0) return [];
    const { rows } = await this.pool.query<
      VersionRow & {
        prediction_id: string;
        username: string;
        display_name: string;
        revisions: string;
        fixture_id: string;
        kickoff_at: Date;
        status: string;
        competition_id: string;
        competition_name: string;
        home_id: string;
        home_name: string;
        home_short_name: string | null;
        away_id: string;
        away_name: string;
        away_short_name: string | null;
        score_home: number | null;
        score_away: number | null;
      }
    >(
      `SELECT p.id AS prediction_id, u.username, u.display_name,
              v.id, v.version_number, v.outcome, v.home_goals, v.away_goals, v.confidence,
              v.reason_tags, v.explanation, v.submitted_at,
              v.version_number::text AS revisions,
              f.id AS fixture_id, f.kickoff_at, f.status,
              c.id AS competition_id, c.name AS competition_name,
              h.team_id AS home_id, th.name AS home_name, th.short_name AS home_short_name,
              a.team_id AS away_id, ta.name AS away_name, ta.short_name AS away_short_name,
              COALESCE(ft.home, cur.home) AS score_home, COALESCE(ft.away, cur.away) AS score_away
         FROM user_prediction p
         JOIN person_account u ON u.id = p.user_id AND u.status = 'active'
         JOIN LATERAL (
           SELECT * FROM prediction_version pv
            WHERE pv.prediction_id = p.id
            ORDER BY pv.version_number DESC
            LIMIT 1
         ) v ON true
         JOIN fixture f ON f.id = p.fixture_id
         JOIN season se ON se.id = f.season_id
         JOIN competition c ON c.id = se.competition_id
         JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
         JOIN team th ON th.id = h.team_id
         JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
         JOIN team ta ON ta.id = a.team_id
         LEFT JOIN fixture_score ft ON ft.fixture_id = f.id AND ft.kind = 'full_time'
         LEFT JOIN fixture_score cur ON cur.fixture_id = f.id AND cur.kind = 'current'
        WHERE p.user_id = ANY($1::uuid[]) AND v.submitted_at >= $2
        ORDER BY v.submitted_at DESC, p.id
        LIMIT $3`,
      [userIds, since, limit],
    );
    if (rows.length === 0) return [];

    // Versions are numbered from one with no gaps (MAX + 1 under the row
    // lock), so the head's number is how many there are.
    const settlements = await this.pool.query<SettlementRow & { prediction_id: string }>(
      `SELECT DISTINCT ON (s.prediction_id) s.prediction_id, ${SETTLEMENT_COLUMNS}
         FROM settlement s JOIN prediction_version v ON v.id = s.version_id
        WHERE s.prediction_id = ANY($1::uuid[])
        ORDER BY s.prediction_id, s.settled_at DESC, s.id DESC`,
      [rows.map((row) => row.prediction_id)],
    );
    const settled = new Map(settlements.rows.map((row) => [row.prediction_id, row]));
    return rows.map((r) => {
      const settlement = settled.get(r.prediction_id);
      return {
        username: r.username,
        display_name: r.display_name,
        fixture: {
          id: r.fixture_id,
          kickoff_at: r.kickoff_at.toISOString(),
          status: r.status,
          competition: { id: r.competition_id, name: r.competition_name },
          home: { id: r.home_id, name: r.home_name, short_name: r.home_short_name },
          away: { id: r.away_id, name: r.away_name, short_name: r.away_short_name },
          score:
            r.score_home !== null && r.score_away !== null
              ? { home: r.score_home, away: r.score_away }
              : null,
        },
        version: toVersion(r),
        revisions: Number(r.revisions),
        settlement: settlement === undefined ? null : toSettlement(settlement),
      };
    });
  }
}
