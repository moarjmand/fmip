import { Inject, Injectable } from '@nestjs/common';
import type {
  CoverageState,
  FixtureStatus,
  ScoreCard,
  ScoreCardIncident,
  ScoreLine,
  ScoresFilters,
  StageSource,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { freshnessOf } from './freshness';
import { liveAnsweredAtSql } from './live-answer';
import { scoreConflictOf, withheld } from './score-conflict';
import { scoreDisputeOf } from './score-dispute';
import { teamCodeSql } from './team-code';

/** A card plus the country its competition belongs to, for grouping. */
export interface ScoredRow {
  card: ScoreCard;
  country: { id: string; name: string; code: string } | null;
  /**
   * The competition's stated place on the page (T-504), or `null` for none:
   * the reader's language's own order when it has one (T-1391, D-207), else
   * the default `competition.display_order`.
   */
  competitionOrder: number | null;
}

/**
 * The language subtag a stated order is kept under (D-207): `en-GB` reads
 * the `en` order. `null` (no locale) reads the default order.
 */
export function orderLanguage(locale: string | null): string | null {
  if (locale === null) return null;
  const language = locale.split('-')[0]?.toLowerCase() ?? '';
  return /^[a-z]{2,3}$/.test(language) ? language : null;
}

/** One row of the scores list query (exported for its spec). */
export interface Row {
  id: string;
  kickoff_at: Date;
  status: FixtureStatus;
  minute: number | null;
  /** `fixture.first_live_at` is set (T-2043); absent where a query does not read it. */
  ever_in_play?: boolean;
  at_half_time?: boolean;
  round: string | null;
  leg: number | null;
  season_id: string;
  season_label: string;
  competition_id: string;
  competition_name: string;
  competition_short_name: string | null;
  competition_order: number | null;
  country_id: string | null;
  country_name: string | null;
  country_code: string | null;
  stage_id: string | null;
  stage_name: string | null;
  stage_kind: string | null;
  /** `fixture.stage_source` (T-2008, D-480); optional for a row built without it. */
  stage_source?: StageSource;
  venue_id: string | null;
  venue_name: string | null;
  venue_city: string | null;
  scores_coverage: CoverageState | null;
  home_id: string;
  home_name: string;
  home_short_name: string | null;
  home_code: string | null;
  away_id: string;
  away_name: string;
  away_short_name: string | null;
  away_code: string | null;
  scores: Record<string, ScoreLine> | null;
  incidents: ScoreCardIncident[] | null;
  last_updated_at: Date;
  live_answered_at: Date | null;
}

const SCORE_KINDS = [
  'current',
  'half_time',
  'full_time',
  'extra_time',
  'penalties',
  'aggregate',
] as const;

export function toRow(row: Row): ScoredRow {
  const incidents = row.incidents ?? [];
  const sentOff = (side: 'home' | 'away'): number =>
    incidents.filter(
      (i) => i.side === side && (i.kind === 'red_card' || i.kind === 'second_yellow_card'),
    ).length;
  const stored = Object.fromEntries(
    SCORE_KINDS.map((kind) => [kind, row.scores?.[kind] ?? null]),
  ) as ScoreCard['scores'];
  // Stored lines that contradict each other are withheld (T-1819, D-414).
  const conflict = scoreConflictOf(row.status, stored);
  const scores = withheld(stored, conflict);

  return {
    card: {
      id: row.id,
      kickoff_at: row.kickoff_at.toISOString(),
      status: row.status,
      // A suspended match keeps the minute it stopped at (T-2022).
      minute: row.status === 'live' || row.status === 'suspended' ? row.minute : null,
      ...(row.ever_in_play === undefined ? {} : { ever_in_play: row.ever_in_play }),
      ...(row.at_half_time === undefined ? {} : { at_half_time: row.at_half_time }),
      competition: {
        id: row.competition_id,
        name: row.competition_name,
        short_name: row.competition_short_name,
        country_id: row.country_id,
      },
      season: { id: row.season_id, label: row.season_label },
      stage:
        row.stage_id !== null && row.stage_name !== null && row.stage_kind !== null
          ? {
              id: row.stage_id,
              name: row.stage_name,
              kind: row.stage_kind,
              // Whose link it is (T-2191): an editor's stage drops the provider's round beside it.
              ...(row.stage_source === undefined ? {} : { source: row.stage_source }),
            }
          : null,
      round: row.round,
      leg: row.leg === 1 || row.leg === 2 ? row.leg : null,
      home: {
        id: row.home_id,
        name: row.home_name,
        short_name: row.home_short_name,
        code: row.home_code,
      },
      away: {
        id: row.away_id,
        name: row.away_name,
        short_name: row.away_short_name,
        code: row.away_code,
      },
      scores,
      red_cards: { home: sentOff('home'), away: sentOff('away') },
      incidents,
      venue:
        row.venue_id !== null && row.venue_name !== null
          ? { id: row.venue_id, name: row.venue_name, city: row.venue_city }
          : null,
      // No recorded profile: the fixture exists but the depth of its data is
      // unknown, which is what `limited` says. Never `available` by default.
      coverage: conflict?.coverage ?? row.scores_coverage ?? 'limited',
      last_updated_at: row.last_updated_at.toISOString(),
      live_answered_at: row.live_answered_at?.toISOString() ?? null,
      freshness: freshnessOf(row.status, row.last_updated_at, new Date(), undefined, {
        minute: row.minute,
        liveAnsweredAt: row.live_answered_at,
        kickoffAt: row.kickoff_at,
      }),
      // The recorded goals against the result, derived here (T-1717, D-347).
      score_dispute: conflict === null ? scoreDisputeOf(row.status, stored, incidents) : null,
      // The stored scores against each other (T-1819, D-414).
      score_conflict: conflict,
      pinned: false,
    },
    country:
      row.country_id !== null && row.country_name !== null && row.country_code !== null
        ? { id: row.country_id, name: row.country_name, code: row.country_code }
        : null,
    competitionOrder: row.competition_order,
  };
}

/**
 * The scores list query (the `fixtures` boundary owns these tables). The date
 * range is turned into instants by Postgres in the user's zone, so a 23:30 UTC
 * kick-off lands on the next day for a viewer in Tehran, as it should.
 */
@Injectable()
export class PostgresScoresStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * `locale` picks the competitions' order (D-207): a language with an order
   * of its own in `competition_display_order` reads it, and a competition it
   * does not place has none (it sorts after every placed one); a language
   * with no rows there, or no locale, reads `competition.display_order`.
   */
  async list(filters: ScoresFilters, locale: string | null = null): Promise<ScoredRow[]> {
    const { rows } = await this.pool.query<Row>(
      `WITH scope AS (
         SELECT f.id, f.kickoff_at, f.status, f.minute, f.round, f.leg, f.updated_at,
                f.first_live_at IS NOT NULL AS ever_in_play, f.at_half_time,
                se.id AS season_id, season_display_label(se.label, se.start_date) AS season_label,
                c.id AS competition_id, c.name AS competition_name,
                c.short_name AS competition_short_name,
                CASE WHEN EXISTS (SELECT 1 FROM competition_display_order lo WHERE lo.locale = $10)
                     THEN (SELECT lo.position FROM competition_display_order lo
                            WHERE lo.competition_id = c.id AND lo.locale = $10)
                     ELSE c.display_order END AS competition_order,
                c.country_id, co.name AS country_name, co.code AS country_code,
                f.stage_id, st.name AS stage_name, st.kind AS stage_kind, f.stage_source,
                f.venue_id, v.name AS venue_name, v.city AS venue_city,
                cp.state AS scores_coverage
           FROM fixture f
           JOIN season se ON se.id = f.season_id
           JOIN competition c ON c.id = se.competition_id
           LEFT JOIN country co ON co.id = c.country_id
           LEFT JOIN stage st ON st.id = f.stage_id
           LEFT JOIN venue v ON v.id = f.venue_id
           LEFT JOIN coverage_profile cp ON cp.season_id = se.id AND cp.module = 'scores'
          WHERE f.kickoff_at >= ($1::date)::timestamp AT TIME ZONE $3
            AND f.kickoff_at < ($2::date + 1)::timestamp AT TIME ZONE $3
            AND (NOT $4::boolean OR f.status = 'live')
            AND ($5::uuid IS NULL OR c.country_id = $5)
            AND ($6::uuid IS NULL OR c.id = $6)
            AND ($7::uuid IS NULL OR f.stage_id = $7)
            AND ($8::text IS NULL OR c.gender = $8)
            AND ($9::text IS NULL OR ($9 = 'senior') = (c.age_group = 'senior'))
            -- A postponed shell beside its replay is the same meeting (T-2012, D-482).
            AND NOT (f.status = 'postponed' AND fixture_is_postponed_shell(f.id))
       )
       SELECT s.id, s.kickoff_at, s.status, s.minute, s.round, s.leg, s.ever_in_play,
              s.at_half_time,
              s.season_id, s.season_label,
              s.competition_id, s.competition_name, s.competition_short_name,
              s.competition_order, s.country_id, s.country_name, s.country_code,
              s.stage_id, s.stage_name, s.stage_kind, s.stage_source,
              s.venue_id, s.venue_name, s.venue_city, s.scores_coverage,
              h.team_id AS home_id, th.name AS home_name, th.short_name AS home_short_name,
              ${teamCodeSql('th')} AS home_code,
              a.team_id AS away_id, ta.name AS away_name, ta.short_name AS away_short_name,
              ${teamCodeSql('ta')} AS away_code,
              (SELECT jsonb_object_agg(sc.kind, jsonb_build_object('home', sc.home, 'away', sc.away))
                 FROM fixture_score sc WHERE sc.fixture_id = s.id) AS scores,
              (SELECT jsonb_agg(jsonb_build_object(
                        'kind', i.kind, 'minute', i.minute, 'added_time', i.added_time,
                        'side', p.side, 'player', COALESCE(pe.known_as, pe.full_name),
                        'in_shootout', i.in_shootout)
                      ORDER BY i.sequence)
                 FROM incident i
                 LEFT JOIN fixture_participant p ON p.id = i.participant_id
                 LEFT JOIN person pe ON pe.id = i.person_id
                WHERE i.fixture_id = s.id
                  AND i.kind IN ('goal', 'own_goal', 'penalty_goal', 'penalty_missed',
                                 'red_card', 'second_yellow_card', 'var')) AS incidents,
              GREATEST(
                s.updated_at,
                (SELECT max(sc.updated_at) FROM fixture_score sc WHERE sc.fixture_id = s.id),
                (SELECT max(i.updated_at) FROM incident i WHERE i.fixture_id = s.id)
              ) AS last_updated_at,
              ${liveAnsweredAtSql('s.id', 's.status', 's.kickoff_at')} AS live_answered_at
         FROM scope s
         JOIN fixture_participant h ON h.fixture_id = s.id AND h.side = 'home'
         JOIN team th ON th.id = h.team_id
         JOIN fixture_participant a ON a.fixture_id = s.id AND a.side = 'away'
         JOIN team ta ON ta.id = a.team_id
        ORDER BY s.kickoff_at, s.id`,
      [
        filters.from,
        filters.to,
        filters.timezone,
        filters.live,
        filters.country_id,
        filters.competition_id,
        filters.stage_id,
        filters.gender,
        filters.age,
        orderLanguage(locale),
      ],
    );
    return rows.map(toRow);
  }
}
