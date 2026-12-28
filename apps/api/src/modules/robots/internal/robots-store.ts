import { Inject, Injectable } from '@nestjs/common';
import { CONSOLE_ROBOT_OVERDUE_HOURS } from '@fmip/contracts/console';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import {
  FACTS_SHAPE,
  type MatchFacts,
  MEETINGS,
  type PlayedMatch,
  RECENT_MATCHES,
  type Score,
} from './facts';
import type { Said } from './say';
import { STORED_HISTORY_DAYS, type Result } from './strength';

export interface ActingRobot {
  id: string;
  /** The word of its username, the key of its rule. */
  name: string;
  version: number;
}

/** A match some robot has not answered on. */
export interface Unanswered {
  fixture_id: string;
  /** The acting robots that have not answered. */
  robot_ids: string[];
}

/** One that can still be answered in time. */
export interface OwedMatch extends Unanswered {
  season_id: string;
  kickoff_at: Date;
  /** Whose ground it is, as `MatchFacts` has it. */
  at_home: boolean | null;
  home_team_id: string;
  away_team_id: string;
  /** Set when the match is one of a group's, whose table is then the one that counts. */
  group: { stageId: string; name: string } | null;
}

/** The most matches of one day (UTC) the robots answer on, the first competitions first. */
export const MATCHES_A_DAY = 40;
/** How long before kick-off a match comes up, and until when it is not too late. */
export const HOURS_AHEAD = 24;
export const HOURS_TOO_LATE = 1;
/** Days a robot does not repeat a sentence. */
export const QUIET_DAYS = 7;

/**
 * The matches from two days back to the end of the day after tomorrow (UTC),
 * each with its place in its day by the competitions' own order. `counted`
 * says which matches take a place.
 */
const listed = (counted: string): string => `
  SELECT f.id, f.season_id, f.stage_id, f.group_name, f.round, f.kickoff_at, f.status,
         f.venue_id, f.is_neutral_venue, f.created_at, c.kind AS competition_kind,
         row_number() OVER (
           PARTITION BY (f.kickoff_at AT TIME ZONE 'UTC')::date
           ORDER BY c.display_order NULLS LAST, c.tier NULLS LAST, f.kickoff_at, f.id
         ) AS place
    FROM fixture f
    JOIN season s ON s.id = f.season_id
    JOIN competition c ON c.id = s.competition_id
   WHERE f.kickoff_at >= date_trunc('day', $2::timestamptz - interval '2 days', 'UTC')
     AND f.kickoff_at < date_trunc('day', $2::timestamptz + interval '3 days', 'UTC')
     AND c.is_active AND ${counted}`;

/** One of a league's own rounds. A league's finals come under its rounds with no stage, so the round's name is asked too. */
const ownRound = (competitionKind: string, stageKind: string, round: string): string => `(
  ${competitionKind} = 'league' AND COALESCE(${stageKind}, 'league') IN ('league', 'group')
  AND ${round} !~* 'final|play-?off|knock')`;

/** The robots of `$1` that act, were started in time for match `l`, and have not answered on it. */
const SILENT = `
  JOIN robot r ON r.user_id = ANY($1::uuid[]) AND r.acting
              AND l.kickoff_at > r.updated_at + interval '${HOURS_TOO_LATE} hours'
  LEFT JOIN robot_call done ON done.robot_id = r.user_id AND done.fixture_id = l.id`;

/**
 * The score of match `f` as the match's page gives it (D-317): after extra
 * time where it was played, and never the shoot-out.
 */
const PLAYED_OUT = `
  JOIN LATERAL (
    SELECT home, away FROM fixture_score
     WHERE fixture_id = f.id AND kind IN ('current', 'full_time')
     ORDER BY CASE kind WHEN 'current' THEN 0 ELSE 1 END
     LIMIT 1) sc ON true`;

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
   * The matches that can still be answered in time and that these robots have
   * not answered on, the soonest first: those of the first forty of their day
   * that begin between an hour and a day from now.
   *
   * The feed never says that a ground is neutral, so a match is at home only
   * where something says so: it is one of a league's own rounds, the venue is
   * the club's own in our records, or the side was at home there in one of its
   * league's own rounds within the year. No other match vouches for a ground:
   * a semi-final somewhere would make a home of it for the final.
   */
  async owed(robotIds: string[], now: Date, limit: number): Promise<OwedMatch[]> {
    const { rows } = await this.pool.query<
      Omit<OwedMatch, 'group'> & { stage_id: string | null; group_name: string | null }
    >(
      `WITH listed AS (${listed(`f.status NOT IN ('postponed', 'cancelled')`)}),
            due AS (
         SELECT l.*, x.robot_ids
           FROM listed l
           JOIN LATERAL (SELECT array_agg(r.user_id ORDER BY r.user_id) AS robot_ids
                           FROM (SELECT 1) one ${SILENT}
                          WHERE done.robot_id IS NULL) x ON x.robot_ids IS NOT NULL
          WHERE l.place <= ${MATCHES_A_DAY} AND l.status = 'scheduled'
            AND l.kickoff_at >= $2::timestamptz + interval '${HOURS_TOO_LATE} hours'
            AND l.kickoff_at <= $2::timestamptz + interval '${HOURS_AHEAD} hours'
          ORDER BY l.kickoff_at, l.id
          LIMIT $3)
       SELECT l.id AS fixture_id, l.season_id, l.kickoff_at, l.stage_id, l.group_name, l.robot_ids,
              h.team_id AS home_team_id, a.team_id AS away_team_id,
              CASE
                WHEN l.is_neutral_venue THEN false
                WHEN ${ownRound('l.competition_kind', 'st.kind', 'l.round')} THEN true
                WHEN t.home_venue_id = l.venue_id THEN true
                WHEN EXISTS (
                  SELECT 1 FROM fixture_participant me JOIN fixture g ON g.id = me.fixture_id
                    JOIN season gs ON gs.id = g.season_id
                    JOIN competition gc ON gc.id = gs.competition_id
                    LEFT JOIN stage gst ON gst.id = g.stage_id
                   WHERE me.team_id = h.team_id AND me.side = 'home' AND g.venue_id = l.venue_id
                     AND g.status = 'finished' AND NOT g.is_neutral_venue
                     AND g.kickoff_at < $2 AND g.kickoff_at > $2::timestamptz - interval '1 year'
                     AND ${ownRound('gc.kind', 'gst.kind', 'g.round')}
                ) THEN true
              END AS at_home
         FROM due l
         JOIN fixture_participant h ON h.fixture_id = l.id AND h.side = 'home'
         JOIN fixture_participant a ON a.fixture_id = l.id AND a.side = 'away'
         JOIN team t ON t.id = h.team_id
         LEFT JOIN stage st ON st.id = l.stage_id
        ORDER BY l.kickoff_at, l.id`,
      [robotIds, now, limit],
    );
    return rows.map(({ stage_id, group_name, ...match }) => ({
      ...match,
      group:
        stage_id === null || group_name === null ? null : { stageId: stage_id, name: group_name },
    }));
  }

  /**
   * The matches of the last two days that these robots did not answer on while
   * there was time. It has to have been theirs then: a match we heard of later
   * was not, nor one that came into the forty when another was put off, so
   * here the matches put off keep their place.
   */
  async late(robotIds: string[], now: Date, limit: number): Promise<Unanswered[]> {
    const { rows } = await this.pool.query<Unanswered>(
      `WITH listed AS (${listed('true')})
       SELECT l.id AS fixture_id, array_agg(r.user_id ORDER BY r.user_id) AS robot_ids
         FROM listed l ${SILENT}
        WHERE l.place <= ${MATCHES_A_DAY} AND done.robot_id IS NULL
          AND l.status NOT IN ('postponed', 'cancelled')
          AND (SELECT count(*) FROM fixture_participant p WHERE p.fixture_id = l.id) = 2
          AND l.created_at < l.kickoff_at - interval '${HOURS_TOO_LATE} hours'
          AND l.kickoff_at > $2::timestamptz - interval '2 days'
          AND l.kickoff_at < $2::timestamptz + interval '${HOURS_TOO_LATE} hours'
        GROUP BY l.id, l.kickoff_at
        ORDER BY l.kickoff_at, l.id
        LIMIT $3`,
      [robotIds, now, limit],
    );
    return rows;
  }

  /**
   * The matches that came up over five hours ago and still wait for a robot
   * that was on all that time, and the names of those robots. A day ahead has
   * matches of two days in it, eighty at most, and eighteen an hour are
   * answered: while the job runs there are none, but for one that has just come
   * in late, moved forward or into its day's forty, which shows until the next
   * look. A match nobody can answer any more is not one of them.
   */
  async overdue(robotIds: string[], now: Date): Promise<{ matches: number; robots: string[] }> {
    const { rows } = await this.pool.query<{ matches: number; robots: string[] }>(
      `WITH listed AS (${listed(`f.status NOT IN ('postponed', 'cancelled')`)})
       SELECT count(DISTINCT l.id)::int AS matches,
              COALESCE(array_agg(DISTINCT substr(u.username, length('agent-') + 1)), '{}'::text[])
                AS robots
         FROM listed l ${SILENT}
         JOIN user_account u ON u.id = r.user_id
        WHERE l.place <= ${MATCHES_A_DAY} AND done.robot_id IS NULL AND l.status = 'scheduled'
          AND (SELECT count(*) FROM fixture_participant p WHERE p.fixture_id = l.id) = 2
          AND l.kickoff_at >= $2::timestamptz + interval '${HOURS_TOO_LATE} hours'
          AND l.kickoff_at <= $2::timestamptz + interval '${HOURS_AHEAD - CONSOLE_ROBOT_OVERDUE_HOURS} hours'
          AND l.created_at < $2::timestamptz - interval '${CONSOLE_ROBOT_OVERDUE_HOURS} hours'
          AND r.updated_at < $2::timestamptz - interval '${CONSOLE_ROBOT_OVERDUE_HOURS} hours'`,
      [robotIds, now],
    );
    return rows[0]!;
  }

  /** The last matches of each side before `before`, newest first. */
  async recent(teamIds: string[], before: Date): Promise<Map<string, PlayedMatch[]>> {
    const { rows } = await this.pool.query<{ team_id: string; matches: PlayedMatch[] }>(
      `SELECT t.id AS team_id, COALESCE(m.matches, '[]'::jsonb) AS matches
         FROM unnest($1::uuid[]) AS t(id)
         LEFT JOIN LATERAL (
           SELECT jsonb_agg(jsonb_build_object('scored', x.scored, 'conceded', x.conceded,
                                               'xg', x.xg, 'xg_against', x.xg_against)
                            ORDER BY x.kickoff_at DESC, x.id DESC) AS matches
             FROM (SELECT f.id, f.kickoff_at,
                          CASE me.side WHEN 'home' THEN sc.home ELSE sc.away END AS scored,
                          CASE me.side WHEN 'home' THEN sc.away ELSE sc.home END AS conceded,
                          -- Nought for both sides is a match nobody measured.
                          CASE WHEN mine.value + theirs.value > 0 THEN mine.value END AS xg,
                          CASE WHEN mine.value + theirs.value > 0 THEN theirs.value END AS xg_against
                     FROM fixture_participant me
                     JOIN fixture f ON f.id = me.fixture_id
                     ${PLAYED_OUT}
                     JOIN fixture_participant them ON them.fixture_id = f.id AND them.side <> me.side
                     LEFT JOIN fixture_stat mine
                            ON mine.participant_id = me.id AND mine.metric = 'expected_goals'
                     LEFT JOIN fixture_stat theirs
                            ON theirs.participant_id = them.id AND theirs.metric = 'expected_goals'
                    WHERE me.team_id = t.id AND f.status = 'finished' AND f.kickoff_at < $2
                    ORDER BY f.kickoff_at DESC, f.id DESC
                    LIMIT ${RECENT_MATCHES}) x
         ) m ON true`,
      [teamIds, before],
    );
    return new Map(rows.map((row) => [row.team_id, row.matches]));
  }

  /** When each side's match before `kickoff` begins or began, unless it was called off or decided at a desk. */
  async lastMatchAt(teamIds: string[], kickoff: Date): Promise<Map<string, string | null>> {
    const { rows } = await this.pool.query<{ team_id: string; at: Date | null }>(
      `SELECT t.id AS team_id,
              (SELECT f.kickoff_at
                 FROM fixture_participant me JOIN fixture f ON f.id = me.fixture_id
                WHERE me.team_id = t.id AND f.kickoff_at < $2
                  AND f.status NOT IN ('postponed', 'cancelled', 'awarded')
                ORDER BY f.kickoff_at DESC LIMIT 1) AS at
         FROM unnest($1::uuid[]) AS t(id)`,
      [teamIds, kickoff],
    );
    return new Map(rows.map((row) => [row.team_id, row.at?.toISOString() ?? null]));
  }

  /** The last matches between the two before `before`, newest first, as `home` saw them. */
  async meetings(home: string, away: string, before: Date): Promise<Score[]> {
    const { rows } = await this.pool.query<Score>(
      `SELECT CASE me.side WHEN 'home' THEN sc.home ELSE sc.away END AS scored,
              CASE me.side WHEN 'home' THEN sc.away ELSE sc.home END AS conceded
         FROM fixture_participant me
         JOIN fixture_participant them ON them.fixture_id = me.fixture_id AND them.side <> me.side
         JOIN fixture f ON f.id = me.fixture_id
         ${PLAYED_OUT}
        WHERE me.team_id = $1 AND them.team_id = $2
          AND f.status = 'finished' AND f.kickoff_at < $3
        ORDER BY f.kickoff_at DESC, f.id DESC
        LIMIT ${MEETINGS}`,
      [home, away, before],
    );
    return rows;
  }

  /**
   * Every result the strengths are worked out of, the oldest first: after
   * ninety minutes, which is what a pick is settled by.
   */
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
