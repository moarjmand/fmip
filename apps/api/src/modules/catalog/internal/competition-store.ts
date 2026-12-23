import { Inject, Injectable } from '@nestjs/common';
import type {
  CompetitionPage,
  CoverageState,
  SeasonFixture,
  SeasonSummary,
  StageSummary,
  StageSource,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { mainPhaseSql, mainPhaseStartSql } from '../../../database/main-phase';
import { STORED_LINES_SQL, scoreUnclear, withheldScore } from '../../../database/stored-lines';
import type { BracketFixture } from './bracket';

export interface FixtureContextRow {
  id: string;
  kickoffAt: string;
  round: string | null;
  groupName: string | null;
  season: { id: string; label: string };
  competition: {
    id: string;
    name: string;
    kind: CompetitionPage['competition']['kind'];
    scope: CompetitionPage['competition']['scope'];
  };
  /** `source`: who linked the match to the stage (`fixture.stage_source`, T-2191, D-480). */
  stage: { id: string; name: string; kind: string; legs: 1 | 2; source: StageSource } | null;
  homeId: string;
  awayId: string;
}

/** SQL for the competition page (T-035). Reads only. */
@Injectable()
export class PostgresCompetitionStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** One fixture as the competition context reads it (T-840); null for an unknown id. */
  async fixtureContext(fixtureId: string): Promise<FixtureContextRow | null> {
    const { rows } = await this.pool.query<{
      id: string;
      kickoff_at: Date;
      round: string | null;
      group_name: string | null;
      season_id: string;
      season_label: string;
      competition_id: string;
      competition_name: string;
      competition_kind: CompetitionPage['competition']['kind'];
      competition_scope: CompetitionPage['competition']['scope'];
      stage_id: string | null;
      stage_name: string | null;
      stage_kind: string | null;
      stage_legs: number | null;
      stage_source: StageSource;
      home_id: string;
      away_id: string;
    }>(
      `SELECT f.id, f.kickoff_at, f.round, f.group_name,
              se.id AS season_id, season_display_label(se.label, se.start_date) AS season_label,
              c.id AS competition_id, c.name AS competition_name,
              c.kind AS competition_kind, c.scope AS competition_scope,
              st.id AS stage_id, st.name AS stage_name, st.kind AS stage_kind, st.legs AS stage_legs,
              f.stage_source,
              h.team_id AS home_id, a.team_id AS away_id
         FROM fixture f
         JOIN season se ON se.id = f.season_id
         JOIN competition c ON c.id = se.competition_id
         LEFT JOIN stage st ON st.id = f.stage_id
         JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
         JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
        WHERE f.id = $1`,
      [fixtureId],
    );
    const r = rows[0];
    if (r === undefined) return null;
    return {
      id: r.id,
      kickoffAt: r.kickoff_at.toISOString(),
      round: r.round,
      groupName: r.group_name,
      season: { id: r.season_id, label: r.season_label },
      competition: {
        id: r.competition_id,
        name: r.competition_name,
        kind: r.competition_kind,
        scope: r.competition_scope,
      },
      stage:
        r.stage_id !== null && r.stage_name !== null && r.stage_kind !== null
          ? {
              id: r.stage_id,
              name: r.stage_name,
              kind: r.stage_kind,
              legs: r.stage_legs === 2 ? 2 : 1,
              source: r.stage_source,
            }
          : null,
      homeId: r.home_id,
      awayId: r.away_id,
    };
  }

  async competition(
    id: string,
    locale: string | null = null,
  ): Promise<CompetitionPage['competition'] | null> {
    const { rows } = await this.pool.query<{
      id: string;
      name: string;
      localised_name: string | null;
      short_name: string | null;
      kind: CompetitionPage['competition']['kind'];
      scope: CompetitionPage['competition']['scope'];
      gender: 'men' | 'women';
      age_group: string;
      tier: number | null;
      country_id: string | null;
      country_name: string | null;
      country_code: string | null;
    }>(
      `SELECT c.id, c.name, localised_name('competition', c.id, $2) AS localised_name,
              c.short_name, c.kind, c.scope, c.gender, c.age_group, c.tier,
              co.id AS country_id, co.name AS country_name, co.code AS country_code
         FROM competition c
         LEFT JOIN country co ON co.id = c.country_id
        WHERE c.id = $1`,
      [id, locale],
    );
    const r = rows[0];
    if (r === undefined) return null;
    return {
      id: r.id,
      name: r.name,
      localised_name: r.localised_name,
      short_name: r.short_name,
      kind: r.kind,
      scope: r.scope,
      gender: r.gender,
      age_group: r.age_group,
      tier: r.tier,
      country:
        r.country_id !== null && r.country_name !== null && r.country_code !== null
          ? { id: r.country_id, name: r.country_name, code: r.country_code }
          : null,
    };
  }

  /** Newest first. */
  async seasons(competitionId: string): Promise<SeasonSummary[]> {
    const { rows } = await this.pool.query<{
      id: string;
      label: string;
      start_date: string;
      end_date: string;
      is_current: boolean;
    }>(
      `SELECT id, season_display_label(label, start_date) AS label, start_date::text, end_date::text, is_current
         FROM season WHERE competition_id = $1
        ORDER BY start_date DESC, label DESC`,
      [competitionId],
    );
    return rows;
  }

  async stages(seasonId: string): Promise<StageSummary[]> {
    const { rows } = await this.pool.query<StageSummary>(
      `SELECT id, name, kind, sort_order, legs FROM stage WHERE season_id = $1 ORDER BY sort_order`,
      [seasonId],
    );
    return rows;
  }

  /** Every fixture of the season with both teams and the best score we hold. */
  async fixtures(
    seasonId: string,
  ): Promise<{ fixtures: SeasonFixture[]; lastUpdatedAt: string | null }> {
    const { rows } = await this.pool.query<{
      id: string;
      kickoff_at: Date;
      status: string;
      round: string | null;
      stage_id: string | null;
      stage_name: string | null;
      stage_source: StageSource;
      home_id: string;
      home_name: string;
      home_short_name: string | null;
      away_id: string;
      away_name: string;
      away_short_name: string | null;
      score_home: number | null;
      score_away: number | null;
      cur_home: number | null;
      cur_away: number | null;
      ft_home: number | null;
      ft_away: number | null;
      et_home: number | null;
      et_away: number | null;
      updated_at: Date;
      main_phase: boolean;
      ever_in_play: boolean;
    }>(
      `SELECT f.id, f.kickoff_at, f.status, f.round, f.stage_id, st.name AS stage_name, f.stage_source,
              ${mainPhaseSql('f', 'mp.main_from')} AS main_phase,
              -- Ever in play locks picks, even back on the calendar (T-2047, D-493).
              f.first_live_at IS NOT NULL AS ever_in_play,
              h.team_id AS home_id, th.name AS home_name, th.short_name AS home_short_name,
              a.team_id AS away_id, ta.name AS away_name, ta.short_name AS away_short_name,
              -- The latest score, so extra time counts, as the team page reads
              -- it (T-1664); the shoot-out is never in it.
              COALESCE(cur.home, ft.home) AS score_home, COALESCE(cur.away, ft.away) AS score_away,
              -- The lines themselves, for D-414's guard (T-2011, D-481).
              ${STORED_LINES_SQL},
              GREATEST(f.updated_at, ft.updated_at, cur.updated_at) AS updated_at
         FROM fixture f
         LEFT JOIN stage st ON st.id = f.stage_id
         JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
         JOIN team th ON th.id = h.team_id
         JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
         JOIN team ta ON ta.id = a.team_id
         LEFT JOIN fixture_score ft ON ft.fixture_id = f.id AND ft.kind = 'full_time'
         LEFT JOIN fixture_score cur ON cur.fixture_id = f.id AND cur.kind = 'current'
         LEFT JOIN fixture_score et ON et.fixture_id = f.id AND et.kind = 'extra_time'
        CROSS JOIN (SELECT ${mainPhaseStartSql('$1')} AS main_from) mp
        WHERE f.season_id = $1
          -- A postponed shell beside its replay is the same meeting (T-2012, D-482).
          AND NOT (f.status = 'postponed' AND fixture_is_postponed_shell(f.id))
        ORDER BY f.kickoff_at, f.id`,
      [seasonId],
    );
    let last: Date | null = null;
    for (const r of rows) if (last === null || r.updated_at > last) last = r.updated_at;
    return {
      lastUpdatedAt: last === null ? null : last.toISOString(),
      fixtures: rows.map((r) => ({
        id: r.id,
        kickoff_at: r.kickoff_at.toISOString(),
        status: r.status,
        round: r.round,
        stage:
          r.stage_id !== null && r.stage_name !== null
            ? { id: r.stage_id, name: r.stage_name, source: r.stage_source }
            : null,
        home: { id: r.home_id, name: r.home_name, short_name: r.home_short_name },
        away: { id: r.away_id, name: r.away_name, short_name: r.away_short_name },
        score: withheldScore(r).score,
        score_unclear: scoreUnclear(r),
        ever_in_play: r.ever_in_play,
        qualifying: !r.main_phase,
      })),
    };
  }

  /**
   * Our own code for the season's competition (`competition.zone_key`,
   * T-1761, D-381), else null: what the bracket reads to know the Champions
   * League (code review, 2026-11-07), never a name.
   */
  async competitionCode(seasonId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ zone_key: string | null }>(
      `SELECT c.zone_key FROM season se JOIN competition c ON c.id = se.competition_id
        WHERE se.id = $1`,
      [seasonId],
    );
    return rows[0]?.zone_key ?? null;
  }

  /**
   * Every fixture of the season as the knockout bracket reads it (T-630):
   * the latest score rather than the 90-minute one, since extra time decides
   * a tie, plus the shoot-out and the leg when our records hold them.
   */
  async bracketFixtures(seasonId: string): Promise<BracketFixture[]> {
    const { rows } = await this.pool.query<{
      id: string;
      kickoff_at: Date;
      status: string;
      round: string | null;
      leg: number | null;
      stage_name: string | null;
      stage_kind: string | null;
      home_id: string;
      home_name: string;
      home_short_name: string | null;
      away_id: string;
      away_name: string;
      away_short_name: string | null;
      score_home: number | null;
      score_away: number | null;
      extra_time: boolean;
      pen_home: number | null;
      pen_away: number | null;
      cur_home: number | null;
      cur_away: number | null;
      ft_home: number | null;
      ft_away: number | null;
      et_home: number | null;
      et_away: number | null;
    }>(
      `SELECT f.id, f.kickoff_at, f.status, f.round, f.leg,
              st.name AS stage_name, st.kind AS stage_kind,
              h.team_id AS home_id, th.name AS home_name, th.short_name AS home_short_name,
              a.team_id AS away_id, ta.name AS away_name, ta.short_name AS away_short_name,
              COALESCE(cur.home, ft.home) AS score_home, COALESCE(cur.away, ft.away) AS score_away,
              ${STORED_LINES_SQL},
              et.id IS NOT NULL AS extra_time,
              pen.home AS pen_home, pen.away AS pen_away
         FROM fixture f
         LEFT JOIN stage st ON st.id = f.stage_id
         JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
         JOIN team th ON th.id = h.team_id
         JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
         JOIN team ta ON ta.id = a.team_id
         LEFT JOIN fixture_score ft ON ft.fixture_id = f.id AND ft.kind = 'full_time'
         LEFT JOIN fixture_score cur ON cur.fixture_id = f.id AND cur.kind = 'current'
         LEFT JOIN fixture_score et ON et.fixture_id = f.id AND et.kind = 'extra_time'
         LEFT JOIN fixture_score pen ON pen.fixture_id = f.id AND pen.kind = 'penalties'
        WHERE f.season_id = $1
          -- A postponed shell beside its replay is the same meeting (T-2012, D-482).
          AND NOT (f.status = 'postponed' AND fixture_is_postponed_shell(f.id))
        ORDER BY f.kickoff_at, f.id`,
      [seasonId],
    );
    return rows.map((r) => ({
      id: r.id,
      kickoff_at: r.kickoff_at.toISOString(),
      status: r.status,
      round: r.round,
      stage:
        r.stage_name !== null && r.stage_kind !== null
          ? { name: r.stage_name, kind: r.stage_kind }
          : null,
      leg: r.leg,
      home: { id: r.home_id, name: r.home_name, short_name: r.home_short_name },
      away: { id: r.away_id, name: r.away_name, short_name: r.away_short_name },
      ...withheldScore(r),
      penalties:
        r.pen_home !== null && r.pen_away !== null ? { home: r.pen_home, away: r.pen_away } : null,
    }));
  }

  /**
   * Which of these seasons have a match kicked off before `before` that is not
   * finished in our rows (T-2198, D-534): the ones whose table is behind while
   * the provider refuses every request. A knockout or play-off match changes no
   * table; one without a stage may, so it counts.
   */
  async seasonsOwedAResult(seasonIds: string[], before: Date): Promise<Set<string>> {
    const { rows } = await this.pool.query<{ season_id: string }>(
      `SELECT DISTINCT f.season_id
         FROM fixture f LEFT JOIN stage st ON st.id = f.stage_id
        WHERE f.season_id = ANY($1::uuid[]) AND f.status IN ('scheduled', 'live', 'suspended')
          AND f.kickoff_at < $2
          AND (st.kind IS NULL OR st.kind IN ('league', 'group'))`,
      [seasonIds, before],
    );
    return new Set(rows.map((r) => r.season_id));
  }

  async coverage(seasonId: string): Promise<Record<string, CoverageState>> {
    const { rows } = await this.pool.query<{ module: string; state: CoverageState }>(
      `SELECT module, state FROM coverage_profile WHERE season_id = $1 ORDER BY module`,
      [seasonId],
    );
    return Object.fromEntries(rows.map((r) => [r.module, r.state]));
  }
}
