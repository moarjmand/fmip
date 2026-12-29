import { Inject, Injectable } from '@nestjs/common';
import {
  competitionOrderGroup,
  TEAM_AVERAGE_METRICS,
  type CompetitionKind,
  type CompetitionScope,
  type SquadPlayer,
  type TeamAverageMetric,
  type TeamPageFixture,
  type TeamPage,
  type StageSource,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { STORED_LINES_SQL, withheldScore } from '../../../database/stored-lines';
import type { SplitFixture } from './team-splits';

export interface TeamSeason {
  competition: { id: string; name: string; short_name: string | null };
  season: { id: string; label: string; is_current: boolean };
  /** Our catalogue's kind and scope (T-1764, D-379): what the order reads. */
  kind: CompetitionKind;
  scope: CompetitionScope;
  /**
   * Whether the season has a group stage (code review, 2026-11-07): the
   * competition page draws its group tables, so `has_table` counts them.
   */
  groupStage: boolean;
}

/** SQL for the team page (T-036). Reads only. */
@Injectable()
export class PostgresTeamStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async team(id: string, locale: string | null = null): Promise<TeamPage['team'] | null> {
    const { rows } = await this.pool.query<{
      id: string;
      name: string;
      localised_name: string | null;
      short_name: string | null;
      code: string | null;
      kind: 'club' | 'national';
      gender: 'men' | 'women';
      age_group: string;
      founded_year: number | null;
      country_id: string | null;
      country_name: string | null;
      country_code: string | null;
      venue_id: string | null;
      venue_name: string | null;
      venue_city: string | null;
      venue_capacity: number | null;
      colour: string | null;
    }>(
      `SELECT t.id, t.name, localised_name('team', t.id, $2) AS localised_name,
              t.short_name, t.code, t.kind, t.gender, t.age_group, t.founded_year, t.colour,
              co.id AS country_id, co.name AS country_name, co.code AS country_code,
              v.id AS venue_id, v.name AS venue_name, v.city AS venue_city, v.capacity AS venue_capacity
         FROM team t
         LEFT JOIN country co ON co.id = t.country_id
         LEFT JOIN venue v ON v.id = t.home_venue_id
        WHERE t.id = $1`,
      [id, locale],
    );
    const r = rows[0];
    if (r === undefined) return null;
    return {
      id: r.id,
      name: r.name,
      localised_name: r.localised_name,
      short_name: r.short_name,
      code: r.code,
      kind: r.kind,
      gender: r.gender,
      age_group: r.age_group,
      founded_year: r.founded_year,
      country:
        r.country_id !== null && r.country_name !== null && r.country_code !== null
          ? { id: r.country_id, name: r.country_name, code: r.country_code }
          : null,
      venue:
        r.venue_id !== null && r.venue_name !== null
          ? { id: r.venue_id, name: r.venue_name, city: r.venue_city, capacity: r.venue_capacity }
          : null,
      colour: r.colour,
    };
  }

  /**
   * The ground most of the team's home matches in `seasonIds` name (T-1394,
   * D-209), for a team with no home ground recorded: neutral-venue matches
   * and cancelled ones are left out, ties go to the name. `home_matches` is
   * every such home match that names a ground. Null when none does.
   */
  async fixtureGround(teamId: string, seasonIds: string[]): Promise<TeamPage['fixture_ground']> {
    if (seasonIds.length === 0) return null;
    const { rows } = await this.pool.query<{
      venue_id: string;
      venue_name: string;
      venue_city: string | null;
      matches: number;
      home_matches: number;
    }>(
      `SELECT v.id AS venue_id, v.name AS venue_name, v.city AS venue_city,
              count(*)::int AS matches, (sum(count(*)) OVER ())::int AS home_matches
         FROM fixture f
         JOIN fixture_participant p ON p.fixture_id = f.id AND p.side = 'home' AND p.team_id = $1
         JOIN venue v ON v.id = f.venue_id
        WHERE f.season_id = ANY($2::uuid[])
          AND NOT f.is_neutral_venue
          AND f.status <> 'cancelled'
        GROUP BY v.id, v.name, v.city
        ORDER BY count(*) DESC, v.name, v.id
        LIMIT 1`,
      [teamId, seasonIds],
    );
    const r = rows[0];
    if (r === undefined) return null;
    return {
      venue: { id: r.venue_id, name: r.venue_name, city: r.venue_city },
      matches: r.matches,
      home_matches: r.home_matches,
    };
  }

  /**
   * The seasons the team is active in: the current season of each competition
   * it has a fixture in, plus any season it still has an unfinished match in,
   * in the team page's order (`teamSeasonOrder`, T-1764, D-379).
   */
  async seasons(teamId: string): Promise<TeamSeason[]> {
    const { rows } = await this.pool.query<{
      competition_id: string;
      competition_name: string;
      competition_short_name: string | null;
      kind: CompetitionKind;
      scope: CompetitionScope;
      tier: number | null;
      season_id: string;
      season_label: string;
      is_current: boolean;
      group_stage: boolean;
    }>(
      `SELECT DISTINCT c.id AS competition_id, c.name AS competition_name,
              c.short_name AS competition_short_name, c.kind, c.scope, c.tier,
              se.id AS season_id, season_display_label(se.label, se.start_date) AS season_label, se.is_current,
              EXISTS (SELECT 1 FROM stage gs WHERE gs.season_id = se.id AND gs.kind = 'group') AS group_stage
         FROM fixture f
         JOIN fixture_participant p ON p.fixture_id = f.id AND p.team_id = $1
         JOIN season se ON se.id = f.season_id
         JOIN competition c ON c.id = se.competition_id
        -- Not 'postponed' (T-1578): a postponed match the provider never
        -- closed held a finished season's table on the page for good.
        WHERE se.is_current OR f.status IN ('scheduled', 'live', 'suspended')`,
      [teamId],
    );
    return rows
      .map((r): RankedTeamSeason => ({
        competition: {
          id: r.competition_id,
          name: r.competition_name,
          short_name: r.competition_short_name,
        },
        season: { id: r.season_id, label: r.season_label, is_current: r.is_current },
        kind: r.kind,
        scope: r.scope,
        tier: r.tier,
        groupStage: r.group_stage,
      }))
      .sort(teamSeasonOrder)
      .map((r) => ({
        competition: r.competition,
        season: r.season,
        kind: r.kind,
        scope: r.scope,
        groupStage: r.groupStage,
      }));
  }

  /** Every fixture of the team in the given seasons, oldest first, with the best score we hold. */
  async fixtures(
    teamId: string,
    seasonIds: string[],
  ): Promise<{ fixtures: TeamPageFixture[]; lastUpdatedAt: string | null }> {
    if (seasonIds.length === 0) return { fixtures: [], lastUpdatedAt: null };
    const { rows } = await this.pool.query<{
      id: string;
      kickoff_at: Date;
      status: string;
      round: string | null;
      stage_id: string | null;
      stage_name: string | null;
      stage_source: StageSource;
      competition_id: string;
      competition_name: string;
      competition_short_name: string | null;
      season_id: string;
      season_label: string;
      home_id: string;
      home_name: string;
      home_short_name: string | null;
      away_id: string;
      away_name: string;
      away_short_name: string | null;
      score_home: number | null;
      score_away: number | null;
      extra_time: boolean;
      ever_in_play: boolean;
      pen_home: number | null;
      pen_away: number | null;
      cur_home: number | null;
      cur_away: number | null;
      ft_home: number | null;
      ft_away: number | null;
      et_home: number | null;
      et_away: number | null;
      updated_at: Date;
    }>(
      `SELECT f.id, f.kickoff_at, f.status, f.round, f.stage_id, st.name AS stage_name, f.stage_source,
              c.id AS competition_id, c.name AS competition_name, c.short_name AS competition_short_name,
              se.id AS season_id, season_display_label(se.label, se.start_date) AS season_label,
              h.team_id AS home_id, th.name AS home_name, th.short_name AS home_short_name,
              a.team_id AS away_id, ta.name AS away_name, ta.short_name AS away_short_name,
              -- The latest score, so extra time counts, as the bracket and the
              -- splits read it (T-632); the shoot-out beside it, never in it.
              COALESCE(cur.home, ft.home) AS score_home, COALESCE(cur.away, ft.away) AS score_away,
              -- The lines themselves, for D-414's guard (T-2011, D-481).
              ${STORED_LINES_SQL},
              et.id IS NOT NULL AS extra_time,
              -- Ever in play locks picks, even back on the calendar (T-2047, D-493).
              f.first_live_at IS NOT NULL AS ever_in_play,
              pen.home AS pen_home, pen.away AS pen_away,
              GREATEST(f.updated_at, ft.updated_at, cur.updated_at) AS updated_at
         FROM fixture f
         JOIN fixture_participant me ON me.fixture_id = f.id AND me.team_id = $1
         JOIN season se ON se.id = f.season_id
         JOIN competition c ON c.id = se.competition_id
         LEFT JOIN stage st ON st.id = f.stage_id
         JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
         JOIN team th ON th.id = h.team_id
         JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
         JOIN team ta ON ta.id = a.team_id
         LEFT JOIN fixture_score ft ON ft.fixture_id = f.id AND ft.kind = 'full_time'
         LEFT JOIN fixture_score cur ON cur.fixture_id = f.id AND cur.kind = 'current'
         LEFT JOIN fixture_score et ON et.fixture_id = f.id AND et.kind = 'extra_time'
         LEFT JOIN fixture_score pen ON pen.fixture_id = f.id AND pen.kind = 'penalties'
        WHERE f.season_id = ANY($2::uuid[])
          -- A postponed shell beside its replay is the same meeting (T-2012, D-482).
          AND NOT (f.status = 'postponed' AND fixture_is_postponed_shell(f.id))
        ORDER BY f.kickoff_at, f.id`,
      [teamId, seasonIds],
    );
    let last: Date | null = null;
    for (const r of rows) if (last === null || r.updated_at > last) last = r.updated_at;
    return {
      lastUpdatedAt: last === null ? null : last.toISOString(),
      fixtures: rows.map((r) => ({
        ...withheldScore(r),
        id: r.id,
        kickoff_at: r.kickoff_at.toISOString(),
        status: r.status,
        round: r.round,
        stage:
          r.stage_id !== null && r.stage_name !== null
            ? { id: r.stage_id, name: r.stage_name, source: r.stage_source }
            : null,
        competition: {
          id: r.competition_id,
          name: r.competition_name,
          short_name: r.competition_short_name,
        },
        season: { id: r.season_id, label: r.season_label },
        home: { id: r.home_id, name: r.home_name, short_name: r.home_short_name },
        away: { id: r.away_id, name: r.away_name, short_name: r.away_short_name },
        ever_in_play: r.ever_in_play,
        penalties:
          r.pen_home !== null && r.pen_away !== null
            ? { home: r.pen_home, away: r.pen_away }
            : null,
      })),
    };
  }

  /**
   * The team's finished fixtures in the given seasons for the splits (T-632):
   * its side, the latest score (after extra time where played, as the
   * bracket reads it), whether a shoot-out is recorded, and its own
   * `fixture_stat` rows for the averaged metrics.
   */
  async splitFixtures(teamId: string, seasonIds: string[]): Promise<SplitFixture[]> {
    if (seasonIds.length === 0) return [];
    const { rows } = await this.pool.query<{
      season_id: string;
      side: 'home' | 'away';
      score_home: number | null;
      score_away: number | null;
      penalties: boolean;
      stats: Record<string, string> | null;
      updated_at: Date;
    }>(
      `SELECT f.season_id, me.side,
              COALESCE(cur.home, ft.home) AS score_home, COALESCE(cur.away, ft.away) AS score_away,
              pen.id IS NOT NULL AS penalties,
              (SELECT jsonb_object_agg(fs.metric, fs.value::text)
                 FROM fixture_stat fs
                WHERE fs.participant_id = me.id AND fs.metric = ANY($3::text[])) AS stats,
              GREATEST(f.updated_at, ft.updated_at, cur.updated_at) AS updated_at
         FROM fixture f
         JOIN fixture_participant me ON me.fixture_id = f.id AND me.team_id = $1
         LEFT JOIN fixture_score ft ON ft.fixture_id = f.id AND ft.kind = 'full_time'
         LEFT JOIN fixture_score cur ON cur.fixture_id = f.id AND cur.kind = 'current'
         LEFT JOIN fixture_score pen ON pen.fixture_id = f.id AND pen.kind = 'penalties'
        WHERE f.season_id = ANY($2::uuid[]) AND f.status = 'finished'
        ORDER BY f.kickoff_at, f.id`,
      [teamId, seasonIds, [...TEAM_AVERAGE_METRICS]],
    );
    return rows.map((r) => {
      const stats: SplitFixture['stats'] = {};
      for (const [metric, value] of Object.entries(r.stats ?? {}))
        stats[metric as TeamAverageMetric] = Number(value);
      const mineIsHome = r.side === 'home';
      return {
        season_id: r.season_id,
        side: r.side,
        score:
          r.score_home !== null && r.score_away !== null
            ? {
                for: mineIsHome ? r.score_home : r.score_away,
                against: mineIsHome ? r.score_away : r.score_home,
              }
            : null,
        penalties: r.penalties,
        stats,
        updated_at: r.updated_at.toISOString(),
      };
    });
  }

  /**
   * The squad, by position, shirt number, name: the open spells, and the
   * players of the club's listing (T-1428, D-220) who have none. A spell's
   * number and position win over the listing's where the spell has them; a
   * listed player has no `since`, because a listing does not say when they
   * joined. `listed` is the size of the club's last listing, for the
   * coverage: a listing of which we hold only some players is limited.
   */
  async squad(teamId: string): Promise<{
    players: Omit<SquadPlayer, 'minutes'>[];
    lastUpdatedAt: string | null;
    listed: number | null;
  }> {
    const { rows } = await this.pool.query<{
      person_id: string;
      person_name: string;
      shirt_number: number | null;
      position: SquadPlayer['position'];
      on_loan: boolean;
      start_date: string | null;
      updated_at: Date;
    }>(
      `WITH members AS (
         SELECT ps.person_id,
                COALESCE(ps.shirt_number, sm.shirt_number) AS shirt_number,
                COALESCE(ps.position, sm.position) AS position,
                ps.on_loan, ps.start_date::text AS start_date,
                GREATEST(ps.updated_at, sm.listed_at) AS updated_at
           FROM player_spell ps
           LEFT JOIN team_squad_member sm ON sm.team_id = ps.team_id AND sm.person_id = ps.person_id
          WHERE ps.team_id = $1 AND ps.end_date IS NULL
         UNION ALL
         SELECT sm.person_id, sm.shirt_number, sm.position, false, NULL, sm.listed_at
           FROM team_squad_member sm
          WHERE sm.team_id = $1
            AND NOT EXISTS (SELECT 1 FROM player_spell ps
                             WHERE ps.team_id = sm.team_id AND ps.person_id = sm.person_id
                               AND ps.end_date IS NULL)
       )
       SELECT m.person_id, COALESCE(pe.known_as, pe.full_name) AS person_name,
              m.shirt_number, m.position, m.on_loan, m.start_date, m.updated_at
         FROM members m
         JOIN person pe ON pe.id = m.person_id
        ORDER BY CASE m.position
                   WHEN 'goalkeeper' THEN 1 WHEN 'defender' THEN 2
                   WHEN 'midfielder' THEN 3 WHEN 'forward' THEN 4 ELSE 5 END,
                 m.shirt_number NULLS LAST, person_name`,
      [teamId],
    );
    const fetched = await this.pool.query<{ listed: number | null }>(
      `SELECT max(listed) AS listed FROM team_squad_fetch WHERE team_id = $1`,
      [teamId],
    );
    let last: Date | null = null;
    for (const r of rows) if (last === null || r.updated_at > last) last = r.updated_at;
    return {
      lastUpdatedAt: last === null ? null : last.toISOString(),
      listed: fetched.rows[0]?.listed ?? null,
      players: rows.map((r) => ({
        person: { id: r.person_id, name: r.person_name },
        shirt_number: r.shirt_number,
        position: r.position,
        on_loan: r.on_loan,
        since: r.start_date,
      })),
    };
  }

  /** How many people follow the club: a robot's follow is not one (D-658). */
  async followers(teamId: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM followed_entity fe JOIN person_account u ON u.id = fe.user_id
        WHERE fe.entity_type = 'team' AND fe.entity_id = $1`,
      [teamId],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /**
   * The team's most recent stored line-up and the coach it names (T-944,
   * D-119): the latest kick-off among the team's matches whose side has a
   * line-up row or a named coach. Null when the team has none.
   */
  async latestLineup(teamId: string): Promise<{
    fixture: { id: string; kickoff_at: string };
    coach: { id: string; name: string } | null;
    updatedAt: string;
  } | null> {
    const { rows } = await this.pool.query<{
      fixture_id: string;
      kickoff_at: Date;
      coach_id: string | null;
      coach_name: string | null;
      updated_at: Date;
    }>(
      `SELECT f.id AS fixture_id, f.kickoff_at, p.coach_id,
              COALESCE(pe.known_as, pe.full_name) AS coach_name,
              GREATEST(p.updated_at, (SELECT max(l.updated_at) FROM lineup l
                                       WHERE l.participant_id = p.id)) AS updated_at
         FROM fixture_participant p
         JOIN fixture f ON f.id = p.fixture_id
         LEFT JOIN person pe ON pe.id = p.coach_id
        WHERE p.team_id = $1
          AND (p.coach_id IS NOT NULL
               OR EXISTS (SELECT 1 FROM lineup l WHERE l.participant_id = p.id))
        ORDER BY f.kickoff_at DESC, f.id
        LIMIT 1`,
      [teamId],
    );
    const r = rows[0];
    if (r === undefined) return null;
    return {
      fixture: { id: r.fixture_id, kickoff_at: r.kickoff_at.toISOString() },
      coach:
        r.coach_id !== null && r.coach_name !== null
          ? { id: r.coach_id, name: r.coach_name }
          : null,
      updatedAt: r.updated_at.toISOString(),
    };
  }
}

/** A team's competition season as `teamSeasonOrder` reads it. */
export interface RankedTeamSeason extends TeamSeason {
  /** 1 = top flight; null where tiers are not recorded. */
  tier: number | null;
}

/**
 * The groups of the team page's order (T-1764, D-379): the contracts' one
 * rule (`competitionOrderGroup`, shared with the player comparison since
 * T-1857).
 */
export const orderGroup = competitionOrderGroup;

/**
 * The team page's order of a club's competitions (T-1764, D-379), set once
 * here because the page reads "the first" for its band, its season card and
 * its top scorer: by `orderGroup`; within a group a current season before an
 * older one still being played, then the tier (1 first, unrecorded last),
 * then the name, then the newest season label, then the competition and
 * season ids, so the same rows always come back in the same order. Before
 * T-1764 the rows were by name alone, and "EFL Cup" came before "Premier
 * League".
 */
export function teamSeasonOrder(a: RankedTeamSeason, b: RankedTeamSeason): number {
  return (
    orderGroup(a.kind, a.scope) - orderGroup(b.kind, b.scope) ||
    Number(b.season.is_current) - Number(a.season.is_current) ||
    (a.tier ?? Number.MAX_SAFE_INTEGER) - (b.tier ?? Number.MAX_SAFE_INTEGER) ||
    compareText(a.competition.name, b.competition.name) ||
    compareText(b.season.label, a.season.label) ||
    compareText(a.competition.id, b.competition.id) ||
    compareText(a.season.id, b.season.id)
  );
}

/** A locale-free, code-point comparison: the same order on every machine. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
