import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { FACTS_SHAPE, type MatchFacts, type PlayedMatch, RECENT_MATCHES } from './facts';
import type { Said } from './say';
import { STORED_HISTORY_DAYS, type Result } from './strength';

export interface ActingRobot {
  id: string;
  /** The word of its username, the key of its rule. */
  name: string;
  version: number;
}

/** A match some robot still owes an answer on. */
export interface OwedMatch {
  fixture_id: string;
  season_id: string;
  kickoff_at: Date;
  neutral: boolean;
  home_team_id: string;
  away_team_id: string;
  /** Set when the match is one of a group's, whose table is then the one that counts. */
  group: { stageId: string; name: string } | null;
  /** The acting robots that have not answered. */
  robot_ids: string[];
}

/** The most matches of one day (UTC) the robots answer on, the first competitions first. */
export const MATCHES_A_DAY = 40;
/** How long before kick-off a match comes up, and until when it is not too late. */
export const HOURS_AHEAD = 24;
export const HOURS_TOO_LATE = 1;
/** Days a robot does not repeat a sentence. */
export const QUIET_DAYS = 7;

@Injectable()
export class RobotsStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** The robots that may act, each at its rule's newest version. */
  async acting(): Promise<ActingRobot[]> {
    const { rows } = await this.pool.query<ActingRobot>(
      `SELECT r.user_id AS id, substr(u.username, length('agent-') + 1) AS name,
              (SELECT max(v.version) FROM robot_rule v WHERE v.robot_id = r.user_id) AS version
         FROM robot r JOIN user_account u ON u.id = r.user_id
        WHERE r.acting
          AND EXISTS (SELECT 1 FROM robot_rule v WHERE v.robot_id = r.user_id)
        ORDER BY u.username`,
    );
    return rows;
  }

  /**
   * The matches these robots, if they act, have not answered on, the nearest first: the
   * first forty of their day, from a day ahead back to those that kicked off
   * within the last two days, so that a match slept through is written down as
   * missed. A match from before a robot was last started is not its own.
   */
  async owed(robotIds: string[], now: Date, limit: number): Promise<OwedMatch[]> {
    const { rows } = await this.pool.query<
      Omit<OwedMatch, 'group'> & { stage_id: string | null; group_name: string | null }
    >(
      `WITH listed AS (
         SELECT f.id, f.season_id, f.kickoff_at, f.is_neutral_venue, f.stage_id, f.group_name,
                row_number() OVER (
                  PARTITION BY (f.kickoff_at AT TIME ZONE 'UTC')::date
                  ORDER BY c.display_order NULLS LAST, c.tier NULLS LAST, f.kickoff_at, f.id
                ) AS place
           FROM fixture f
           JOIN season s ON s.id = f.season_id
           JOIN competition c ON c.id = s.competition_id
          WHERE f.kickoff_at >= date_trunc('day', $1::timestamptz - interval '2 days', 'UTC')
            AND f.kickoff_at < date_trunc('day', $1::timestamptz + interval '3 days', 'UTC')
            AND f.status NOT IN ('postponed', 'cancelled')
            AND c.is_active
       )
       SELECT l.id AS fixture_id, l.season_id, l.kickoff_at, l.is_neutral_venue AS neutral,
              l.stage_id, l.group_name, h.team_id AS home_team_id, a.team_id AS away_team_id,
              array_agg(r.user_id ORDER BY r.user_id) AS robot_ids
         FROM listed l
         JOIN fixture_participant h ON h.fixture_id = l.id AND h.side = 'home'
         JOIN fixture_participant a ON a.fixture_id = l.id AND a.side = 'away'
         JOIN robot r ON r.user_id = ANY($6::uuid[]) AND r.acting
                     AND l.kickoff_at > r.updated_at + make_interval(hours => $3)
         LEFT JOIN robot_call done ON done.robot_id = r.user_id AND done.fixture_id = l.id
        WHERE l.place <= $4
          AND l.kickoff_at > $1::timestamptz - interval '2 days'
          AND l.kickoff_at <= $1::timestamptz + make_interval(hours => $2)
          AND done.robot_id IS NULL
        GROUP BY l.id, l.season_id, l.kickoff_at, l.is_neutral_venue, l.stage_id, l.group_name,
                 h.team_id, a.team_id
        ORDER BY l.kickoff_at, l.id
        LIMIT $5`,
      [now, HOURS_AHEAD, HOURS_TOO_LATE, MATCHES_A_DAY, limit, robotIds],
    );
    return rows.map(({ stage_id, group_name, ...match }) => ({
      ...match,
      group:
        stage_id === null || group_name === null ? null : { stageId: stage_id, name: group_name },
    }));
  }

  /** The last matches of each side before `before`, newest first, by the score at full time. */
  async recent(teamIds: string[], before: Date): Promise<Map<string, PlayedMatch[]>> {
    const { rows } = await this.pool.query<{ team_id: string; matches: PlayedMatch[] }>(
      `SELECT t.id AS team_id, COALESCE(m.matches, '[]'::jsonb) AS matches
         FROM unnest($1::uuid[]) AS t(id)
         LEFT JOIN LATERAL (
           SELECT jsonb_agg(jsonb_build_object('scored', x.scored, 'conceded', x.conceded)
                            ORDER BY x.kickoff_at DESC, x.id DESC) AS matches
             FROM (SELECT f.id, f.kickoff_at,
                          CASE me.side WHEN 'home' THEN sc.home ELSE sc.away END AS scored,
                          CASE me.side WHEN 'home' THEN sc.away ELSE sc.home END AS conceded
                     FROM fixture_participant me
                     JOIN fixture f ON f.id = me.fixture_id
                     JOIN fixture_score sc ON sc.fixture_id = f.id AND sc.kind = 'full_time'
                    WHERE me.team_id = t.id AND f.status = 'finished' AND f.kickoff_at < $2
                    ORDER BY f.kickoff_at DESC, f.id DESC
                    LIMIT ${RECENT_MATCHES}) x
         ) m ON true`,
      [teamIds, before],
    );
    return new Map(rows.map((row) => [row.team_id, row.matches]));
  }

  /** Every result the strengths are worked out of, the oldest first. */
  async results(before: Date): Promise<Result[]> {
    const { rows } = await this.pool.query<Result>(
      `SELECT h.team_id AS home_team_id, a.team_id AS away_team_id,
              sc.home AS home_goals, sc.away AS away_goals, f.is_neutral_venue AS neutral
         FROM fixture f
         JOIN fixture_score sc ON sc.fixture_id = f.id AND sc.kind = 'full_time'
         JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
         JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
        WHERE f.status = 'finished' AND f.kickoff_at < $1
          AND f.kickoff_at >= $1::timestamptz - make_interval(days => $2)
        ORDER BY f.kickoff_at, f.id`,
      [before, STORED_HISTORY_DAYS],
    );
    return rows;
  }

  /** The facts of a match as first gathered: a second gathering changes nothing. */
  async keepFacts(facts: MatchFacts): Promise<{ id: string; facts: MatchFacts }> {
    await this.pool.query(
      `INSERT INTO robot_facts (fixture_id, shape, facts) VALUES ($1, $2, $3)
       ON CONFLICT ON CONSTRAINT robot_facts_once DO NOTHING`,
      [facts.fixture_id, FACTS_SHAPE, JSON.stringify(facts)],
    );
    const { rows } = await this.pool.query<{ id: string; facts: MatchFacts }>(
      `SELECT id, facts FROM robot_facts WHERE fixture_id = $1 AND shape = $2`,
      [facts.fixture_id, FACTS_SHAPE],
    );
    return rows[0]!;
  }

  async factsOf(fixtureId: string): Promise<{ id: string; facts: MatchFacts } | null> {
    const { rows } = await this.pool.query<{ id: string; facts: MatchFacts }>(
      `SELECT id, facts FROM robot_facts WHERE fixture_id = $1 AND shape = $2`,
      [fixtureId, FACTS_SHAPE],
    );
    return rows[0] ?? null;
  }

  /** The sentences a robot has said within the week. */
  async said(robotId: string, now: Date): Promise<Set<string>> {
    const { rows } = await this.pool.query<{ sentence: string }>(
      `SELECT DISTINCT sentence FROM robot_call
        WHERE robot_id = $1 AND sentence IS NOT NULL
          AND called_at > $2::timestamptz - make_interval(days => $3)`,
      [robotId, now, QUIET_DAYS],
    );
    return new Set(rows.map((row) => row.sentence));
  }

  picked(
    robot: ActingRobot,
    fixtureId: string,
    factsId: string,
    predictionId: string,
    said: Said | null,
  ): Promise<void> {
    return this.write(robot, fixtureId, 'picked', { factsId, predictionId, said });
  }

  passed(robot: ActingRobot, fixtureId: string, factsId: string, reason: string): Promise<void> {
    return this.write(robot, fixtureId, 'passed', { factsId, reason });
  }

  missed(robot: ActingRobot, fixtureId: string, reason: string): Promise<void> {
    return this.write(robot, fixtureId, 'missed', { reason });
  }

  private async write(
    robot: ActingRobot,
    fixtureId: string,
    outcome: 'picked' | 'passed' | 'missed',
    of: { factsId?: string; predictionId?: string; reason?: string; said?: Said | null },
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO robot_call
         (robot_id, fixture_id, rule_version, outcome, reason, sentence, said_en, said_fa, facts_id, prediction_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (robot_id, fixture_id) DO NOTHING`,
      [
        robot.id,
        fixtureId,
        robot.version,
        outcome,
        of.reason ?? null,
        of.said?.sentence ?? null,
        of.said?.en ?? null,
        of.said?.fa ?? null,
        of.factsId ?? null,
        of.predictionId ?? null,
      ],
    );
  }
}
