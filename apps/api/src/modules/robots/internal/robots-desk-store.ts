import { Inject, Injectable } from '@nestjs/common';
import type {
  ConsoleRobot,
  ConsoleRobotCall,
  ConsoleRobotMark,
  ConsoleRobotOutcome,
  ConsoleRobotRecord,
  ConsoleRobotResponse,
  ConsoleRobotRule,
} from '@fmip/contracts';
import { ROBOT_PICKS_PAGE } from '@fmip/contracts';
import { CONSOLE_ROBOT_CALLS_PAGE } from '@fmip/contracts/console';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';

/** What a change did, or why it did nothing. */
export type RobotsChange =
  | { kind: 'done'; changed: string[] }
  /** No robot of that name, or none at all. */
  | { kind: 'missing' }
  /** Every one named stands so already. */
  | { kind: 'already' }
  /** One of them was started or stopped after the page was read. */
  | { kind: 'stale' };

/** One robot by the word of its username, or null for all of them. */
export type Which = string | null;

interface RobotRow extends ConsoleRobotRecord {
  id: string;
  name: string;
  username: string;
  display_name: string;
  acting: boolean;
  shown: boolean;
  switched_at: Date;
  version: number;
  rule_en: string;
  rule_fa: string;
  rule_since: Date;
  last_answer_at: Date | null;
  change: string | null;
  change_by: string | null;
  change_at: Date | null;
  change_reason: string | null;
}

interface Standing {
  id: string;
  name: string;
  acting: boolean;
  shown: boolean;
  switched_at: Date;
}

const NAME = `substr(u.username, length('agent-') + 1)`;

/**
 * Whether the reader `$2` may read a robot's pick on the match `f` (D-610 point
 * 9): once picks on it are locked, or once they have picked it themself.
 */
const MAY_READ = `(prediction_lock_reached(f.kickoff_at, f.first_live_at, f.status)
                   OR EXISTS (SELECT 1 FROM user_prediction own
                               WHERE own.fixture_id = f.id AND own.user_id = $2))`;

/**
 * Not a pick set aside when the match's two sides were turned round (T-2392):
 * under the sides as they stand now it would say the opposite of what the
 * robot said, so a visitor is not shown it. The team's page has it, as void.
 */
const NOT_TURNED = `NOT EXISTS (SELECT 1 FROM settlement turned
                                 WHERE turned.prediction_id = c.prediction_id
                                   AND turned.void_reason = 'sides_turned')`;

/**
 * The robots as the team sees and stops them (T-2363, D-615): each one's rule,
 * what it did, and its record, counted from the stored picks and the newest
 * settlement of each, so that it can be worked out again (rule 8). Nothing
 * here goes into a member's rating, a board or the consensus.
 */
@Injectable()
export class RobotsDeskStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Who is shown, and nothing counted: cheap enough to ask on every read (T-2366). */
  async shownOnes(): Promise<{ id: string; username: string }[]> {
    const { rows } = await this.pool.query<{ id: string; username: string }>(
      `SELECT u.id, u.username FROM robot r JOIN user_account u ON u.id = r.user_id
        WHERE u.status = 'active' ORDER BY u.username`,
    );
    return rows;
  }

  /** With `shownOnly`, nothing of a hidden robot is read, or counted. */
  async robots(which: Which, shownOnly = false): Promise<(ConsoleRobot & { id: string })[]> {
    const { rows } = await this.pool.query<RobotRow>(
      `SELECT r.user_id AS id, ${NAME} AS name, u.username, u.display_name, r.acting,
              u.status = 'active' AS shown, r.updated_at AS switched_at,
              rule.version, rule.rule_en, rule.rule_fa, rule.created_at AS rule_since,
              calls.*, record.*,
              mark.change, mark.change_by, mark.change_at, mark.change_reason
         FROM robot r
         JOIN user_account u ON u.id = r.user_id
         JOIN LATERAL (
           SELECT version, rule_en, rule_fa, created_at FROM robot_rule
            WHERE robot_id = r.user_id ORDER BY version DESC LIMIT 1) rule ON true
         CROSS JOIN LATERAL (
           SELECT count(*) FILTER (WHERE c.outcome = 'picked')::int AS picked,
                  count(*) FILTER (WHERE c.outcome = 'passed')::int AS passed,
                  count(*) FILTER (WHERE c.outcome = 'missed')::int AS missed,
                  max(c.called_at) FILTER (WHERE c.outcome <> 'missed') AS last_answer_at
             FROM robot_call c WHERE c.robot_id = r.user_id) calls
         CROSS JOIN LATERAL (
           SELECT count(*) FILTER (WHERE last.status = 'settled')::int AS settled,
                  count(*) FILTER (WHERE last.status = 'void')::int AS void,
                  count(*) FILTER (WHERE last.outcome_correct)::int AS outcome_right,
                  count(*) FILTER (WHERE last.score_correct)::int AS score_right
             FROM (SELECT DISTINCT ON (s.prediction_id) s.status, s.outcome_correct, s.score_correct
                     FROM robot_call c JOIN settlement s ON s.prediction_id = c.prediction_id
                    WHERE c.robot_id = r.user_id
                    ORDER BY s.prediction_id, s.settled_at DESC, s.id DESC) last) record
         LEFT JOIN LATERAL (
           SELECT substr(a.action, length('robot.') + 1) AS change, by.username AS change_by,
                  a.created_at AS change_at, a.reason AS change_reason
             FROM audit_log a JOIN user_account by ON by.id = a.actor_id
            WHERE a.target_type = 'robot' AND a.target_id = r.user_id::text
            ORDER BY a.created_at DESC, a.id DESC LIMIT 1) mark ON true
        WHERE ($1::text IS NULL OR u.username = 'agent-' || $1)
          AND (NOT $2::boolean OR u.status = 'active')
        ORDER BY u.username`,
      [which, shownOnly],
    );
    return rows.map(robotOf);
  }

  /** When the robots last gathered the facts of a match. */
  async lookedAt(): Promise<Date | null> {
    const { rows } = await this.pool.query<{ at: Date | null }>(
      `SELECT max(gathered_at) AS at FROM robot_facts`,
    );
    return rows[0]?.at ?? null;
  }

  async rules(robotId: string): Promise<ConsoleRobotRule[]> {
    const { rows } = await this.pool.query<{
      version: number;
      en: string;
      fa: string;
      since: Date;
    }>(
      `SELECT version, rule_en AS en, rule_fa AS fa, created_at AS since
         FROM robot_rule WHERE robot_id = $1 ORDER BY version DESC`,
      [robotId],
    );
    return rows.map((row) => ({ ...row, since: row.since.toISOString() }));
  }

  async reasons(robotId: string): Promise<ConsoleRobotResponse['reasons']> {
    const { rows } = await this.pool.query<ConsoleRobotResponse['reasons'][number]>(
      `SELECT outcome, reason, count(*)::int AS count FROM robot_call
        WHERE robot_id = $1 AND reason IS NOT NULL
        GROUP BY outcome, reason ORDER BY count(*) DESC, reason`,
      [robotId],
    );
    return rows;
  }

  /** A page of its answers, the latest match first. */
  async calls(
    robotId: string,
    outcome: ConsoleRobotOutcome | null,
    page: number,
  ): Promise<ConsoleRobotCall[]> {
    const calls = await this.callsOf(
      `SELECT c.*, f.kickoff_at FROM robot_call c JOIN fixture f ON f.id = c.fixture_id
        WHERE c.robot_id = $1 AND ($2::text IS NULL OR c.outcome = $2)
        ORDER BY f.kickoff_at DESC, f.id
        LIMIT ${CONSOLE_ROBOT_CALLS_PAGE} OFFSET $3`,
      [robotId, outcome, (page - 1) * CONSOLE_ROBOT_CALLS_PAGE],
    );
    return calls.map(({ robot_id: _, ...call }) => call);
  }

  /** The answers `chosen` selects from `robot_call`, with their matches and what came of them. */
  private async callsOf(
    chosen: string,
    values: unknown[],
  ): Promise<(ConsoleRobotCall & { robot_id: string })[]> {
    const { rows } = await this.pool.query<CallRow>(
      `SELECT c.robot_id, c.outcome, c.reason, c.said_en, c.said_fa, c.rule_version, c.called_at,
              f.id AS fixture_id, f.kickoff_at, f.status,
              comp.id AS competition_id, comp.name AS competition_name,
              home.id AS home_id, home.name AS home_name, away.id AS away_id, away.name AS away_name,
              pick.home_goals, pick.away_goals, pick.confidence,
              last.status AS settlement, last.actual_home, last.actual_away,
              last.outcome_correct, last.score_correct
         FROM (${chosen}) c
         JOIN fixture f ON f.id = c.fixture_id
         JOIN season s ON s.id = f.season_id
         JOIN competition comp ON comp.id = s.competition_id
         JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
         JOIN team home ON home.id = h.team_id
         JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
         JOIN team away ON away.id = a.team_id
         LEFT JOIN LATERAL (
           SELECT home_goals, away_goals, confidence FROM prediction_version
            WHERE prediction_id = c.prediction_id ORDER BY version_number DESC LIMIT 1) pick ON true
         LEFT JOIN LATERAL (
           SELECT status, actual_home, actual_away, outcome_correct, score_correct FROM settlement
            WHERE prediction_id = c.prediction_id
            ORDER BY settled_at DESC, id DESC LIMIT 1) last ON true
        ORDER BY f.kickoff_at DESC, f.id`,
      values,
    );
    return rows.map(callOf);
  }

  /**
   * A page of its picks as `viewerId` may read them (T-2367, D-610 point 9), and
   * how many it may and may not: one on a match still open waits for the
   * reader's own pick, or for the lock. Null is a visitor, who has none.
   */
  async picks(
    robotId: string,
    viewerId: string | null,
    page: number,
  ): Promise<{ picks: ConsoleRobotCall[]; total: number; withheld: number }> {
    const { rows: counts } = await this.pool.query<{ total: number; withheld: number }>(
      `SELECT count(*) FILTER (WHERE ${MAY_READ})::int AS total,
              count(*) FILTER (WHERE NOT ${MAY_READ})::int AS withheld
         FROM robot_call c JOIN fixture f ON f.id = c.fixture_id
        WHERE c.robot_id = $1 AND c.outcome = 'picked' AND ${NOT_TURNED}`,
      [robotId, viewerId],
    );
    const picks = await this.callsOf(
      `SELECT c.*, f.kickoff_at FROM robot_call c JOIN fixture f ON f.id = c.fixture_id
        WHERE c.robot_id = $1 AND c.outcome = 'picked' AND ${NOT_TURNED} AND ${MAY_READ}
        ORDER BY f.kickoff_at DESC, f.id
        LIMIT ${ROBOT_PICKS_PAGE} OFFSET $3`,
      [robotId, viewerId, (page - 1) * ROBOT_PICKS_PAGE],
    );
    return { picks, ...counts[0]! };
  }

  /**
   * What `robots` picked on one match (T-2368), whether `viewerId` may read it
   * yet, and whom of them that reader follows. Null for a match that is none.
   */
  async onMatch(
    fixtureId: string,
    viewerId: string | null,
    robots: string[],
  ): Promise<{
    open: boolean;
    count: number;
    followed: string[];
    calls: (ConsoleRobotCall & { robot_id: string })[];
  } | null> {
    const { rows } = await this.pool.query<{ open: boolean; count: number; followed: string[] }>(
      `SELECT ${MAY_READ} AS open,
              (SELECT count(*)::int FROM robot_call c
                WHERE c.fixture_id = f.id AND c.outcome = 'picked' AND ${NOT_TURNED}
                  AND c.robot_id = ANY($3::uuid[])) AS count,
              ARRAY(SELECT followed_id::text FROM member_follow
                     WHERE follower_id = $2 AND followed_id = ANY($3::uuid[])) AS followed
         FROM fixture f WHERE f.id = $1`,
      [fixtureId, viewerId, robots],
    );
    const found = rows[0];
    if (found === undefined) return null;
    const calls =
      found.open && found.count > 0
        ? await this.callsOf(
            `SELECT c.*, f.kickoff_at FROM robot_call c JOIN fixture f ON f.id = c.fixture_id
              WHERE c.fixture_id = $1 AND c.outcome = 'picked' AND ${NOT_TURNED}
                AND c.robot_id = ANY($2::uuid[])`,
            [fixtureId, robots],
          )
        : [];
    return { ...found, calls };
  }

  /**
   * One person and each of `robots` on the matches both picked and both had
   * settled (T-2369). A prediction has one settled row at most, which an
   * index holds; a void one has none, and leaves the match out.
   */
  async against(
    personId: string,
    robots: string[],
  ): Promise<
    {
      robot_id: string;
      matches: number;
      you_outcome: number;
      you_score: number;
      robot_outcome: number;
      robot_score: number;
    }[]
  > {
    const { rows } = await this.pool.query(
      `SELECT c.robot_id, count(*)::int AS matches,
              count(*) FILTER (WHERE mine.outcome_correct)::int AS you_outcome,
              count(*) FILTER (WHERE mine.score_correct)::int AS you_score,
              count(*) FILTER (WHERE its.outcome_correct)::int AS robot_outcome,
              count(*) FILTER (WHERE its.score_correct)::int AS robot_score
         FROM person_prediction own
         JOIN person_settlement mine ON mine.prediction_id = own.id AND mine.status = 'settled'
         JOIN robot_call c ON c.fixture_id = own.fixture_id AND c.outcome = 'picked'
                          AND c.robot_id = ANY($2::uuid[])
         JOIN settlement its ON its.prediction_id = c.prediction_id AND its.status = 'settled'
        WHERE own.user_id = $1
        GROUP BY c.robot_id`,
      [personId, robots],
    );
    return rows;
  }

  /** `acting` for one robot or all, in the caller's transaction, with a row in the site's audit for each. */
  async switchWithin(
    client: PoolClient,
    which: Which,
    acting: boolean,
    by: { actorId: string; reason: string; seen: string | null },
  ): Promise<RobotsChange> {
    const all = await this.standing(client, which, 'r');
    if (all.length === 0) return { kind: 'missing' };
    const moved = all.filter((robot) => robot.acting !== acting);
    if (moved.length === 0) return { kind: 'already' };
    // The last switch among them, and no other instant: a later one than any was never on the page.
    const last = new Date(Math.max(...all.map((robot) => robot.switched_at.getTime())));
    if (by.seen !== null && last.toISOString() !== by.seen) return { kind: 'stale' };
    await client.query(`UPDATE robot SET acting = $2 WHERE user_id = ANY($1::uuid[])`, [
      moved.map((robot) => robot.id),
      acting,
    ]);
    const action = acting ? 'robot.started' : 'robot.stopped';
    await this.record(client, action, moved, by, { acting: !acting }, { acting });
    return { kind: 'done', changed: moved.map((robot) => robot.name) };
  }

  /** Hides one robot or all from visitors, in one statement: nobody sees half of them gone. */
  async hideWithin(
    client: PoolClient,
    which: Which,
    by: { actorId: string; reason: string },
  ): Promise<RobotsChange> {
    const all = await this.standing(client, which, 'r, u');
    if (all.length === 0) return { kind: 'missing' };
    const moved = all.filter((robot) => robot.shown);
    if (moved.length === 0) return { kind: 'already' };
    await client.query(
      `UPDATE user_account SET status = 'suspended'
        WHERE id = ANY($1::uuid[]) AND kind = 'robot'`,
      [moved.map((robot) => robot.id)],
    );
    await this.record(
      client,
      'robot.hidden',
      moved,
      by,
      { status: 'active' },
      { status: 'suspended' },
    );
    return { kind: 'done', changed: moved.map((robot) => robot.name) };
  }

  private async standing(client: PoolClient, which: Which, held: string): Promise<Standing[]> {
    const { rows } = await client.query<Standing>(
      `SELECT r.user_id AS id, ${NAME} AS name, r.acting, u.status = 'active' AS shown,
              r.updated_at AS switched_at
         FROM robot r JOIN user_account u ON u.id = r.user_id
        WHERE $1::text IS NULL OR u.username = 'agent-' || $1
        ORDER BY u.username
          FOR UPDATE OF ${held}`,
      [which],
    );
    return rows;
  }

  private async record(
    client: PoolClient,
    action: string,
    robots: Standing[],
    by: { actorId: string; reason: string },
    previous: object,
    next: object,
  ): Promise<void> {
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
       SELECT $1, $2, 'robot', id, $3, $4::jsonb, $5::jsonb FROM unnest($6::text[]) AS moved(id)`,
      [
        by.actorId,
        action,
        by.reason,
        JSON.stringify(previous),
        JSON.stringify(next),
        robots.map((robot) => robot.id),
      ],
    );
  }
}

function robotOf(row: RobotRow): ConsoleRobot & { id: string } {
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    display_name: row.display_name,
    acting: row.acting,
    shown: row.shown,
    rule: {
      version: row.version,
      en: row.rule_en,
      fa: row.rule_fa,
      since: row.rule_since.toISOString(),
    },
    record: {
      picked: row.picked,
      passed: row.passed,
      missed: row.missed,
      settled: row.settled,
      void: row.void,
      outcome_right: row.outcome_right,
      score_right: row.score_right,
    },
    last_answer_at: row.last_answer_at?.toISOString() ?? null,
    switched_at: row.switched_at.toISOString(),
    last_change:
      row.change === null
        ? null
        : {
            change: row.change as ConsoleRobotMark['change'],
            by: row.change_by!,
            at: row.change_at!.toISOString(),
            reason: row.change_reason!,
          },
  };
}

interface CallRow {
  robot_id: string;
  outcome: ConsoleRobotOutcome;
  reason: string | null;
  said_en: string | null;
  said_fa: string | null;
  rule_version: number;
  called_at: Date;
  fixture_id: string;
  kickoff_at: Date;
  status: string;
  competition_id: string;
  competition_name: string;
  home_id: string;
  home_name: string;
  away_id: string;
  away_name: string;
  home_goals: number | null;
  away_goals: number | null;
  confidence: number | null;
  settlement: 'settled' | 'void' | null;
  actual_home: number | null;
  actual_away: number | null;
  outcome_correct: boolean | null;
  score_correct: boolean | null;
}

function callOf(row: CallRow): ConsoleRobotCall & { robot_id: string } {
  const { said_en: en, said_fa: fa, home_goals, away_goals, confidence } = row;
  return {
    robot_id: row.robot_id,
    match: {
      id: row.fixture_id,
      kickoff_at: row.kickoff_at.toISOString(),
      status: row.status,
      competition: { id: row.competition_id, name: row.competition_name },
      home: { id: row.home_id, name: row.home_name },
      away: { id: row.away_id, name: row.away_name },
    },
    outcome: row.outcome,
    reason: row.reason,
    pick:
      home_goals === null || away_goals === null || confidence === null
        ? null
        : { home: home_goals, away: away_goals, confidence },
    said: en === null || fa === null ? null : { en, fa },
    rule_version: row.rule_version,
    answered_at: row.called_at.toISOString(),
    result:
      row.settlement === null
        ? null
        : row.settlement === 'void'
          ? { kind: 'void' }
          : {
              kind: 'settled',
              home: row.actual_home!,
              away: row.actual_away!,
              outcome_right: row.outcome_correct!,
              score_right: row.score_correct === true,
            },
  };
}
