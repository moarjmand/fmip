import { Inject, Injectable } from '@nestjs/common';
import type { StoredAbsences, StoredExpectedGoals } from './covered';
import { freshnessOf } from './freshness';
import { liveAnsweredAtSql } from './live-answer';
import { teamCodeSql } from './team-code';
import type {
  CoverageModule,
  CoverageState,
  FixtureStatus,
  FormEntry,
  HeadToHeadEntry,
  MatchAbsence,
  MatchHeader,
  MatchIncident,
  MatchLineupPlayer,
  UnidentifiedLineupEntry,
  MatchPeriod,
  MatchPlayerExpected,
  MatchPlayerStats,
  MatchStatMetric,
  MatchStatRow,
  PlayerMatchMetric,
  ScoreLine,
  StageSource,
  VenueDetails,
  VenueSurface,
} from '@fmip/contracts';
import { NO_MEDIA } from '@fmip/contracts';
import { absenceReason, incidentDetail } from '@fmip/ingestion';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';

/** The window of recent matches the form and head-to-head modules show. */
export const FORM_WINDOW = 5;

export interface HeaderRow {
  header: MatchHeader;
  homeParticipantId: string;
  awayParticipantId: string;
  /**
   * Finished, and the provider has not yet been asked for what happened after
   * the whistle (T-102): a module with nothing in it is late, not absent.
   */
  detailOwed: boolean;
}

export interface Stamped<T> {
  rows: T[];
  /** Newest `updated_at` among the rows, or null when there are none. */
  lastUpdatedAt: string | null;
}

interface RawHeader {
  id: string;
  kickoff_at: Date;
  status: FixtureStatus;
  minute: number | null;
  at_half_time: boolean;
  ever_in_play: boolean;
  round: string | null;
  group_name: string | null;
  leg: number | null;
  is_neutral_venue: boolean;
  attendance: number | null;
  updated_at: Date;
  season_id: string;
  season_label: string;
  competition_id: string;
  competition_name: string;
  competition_short_name: string | null;
  country_id: string | null;
  stage_id: string | null;
  stage_name: string | null;
  stage_kind: string | null;
  /** `fixture.stage_source` (T-2008, D-480); optional for a row built without it. */
  stage_source?: StageSource;
  venue_id: string | null;
  venue_name: string | null;
  venue_city: string | null;
  venue_address: string | null;
  venue_capacity: number | null;
  venue_surface: VenueSurface | null;
  venue_asked: boolean;
  referee_name: string | null;
  home_pid: string;
  home_id: string;
  home_name: string;
  home_short_name: string | null;
  home_code: string | null;
  home_formation: string | null;
  home_coach_id: string | null;
  home_coach_name: string | null;
  away_pid: string;
  away_id: string;
  away_name: string;
  away_short_name: string | null;
  away_code: string | null;
  away_formation: string | null;
  away_coach_id: string | null;
  away_coach_name: string | null;
  scores: Record<string, ScoreLine> | null;
  periods:
    | (Omit<MatchPeriod, 'started_at' | 'ended_at'> & {
        started_at: string;
        ended_at: string | null;
      })[]
    | null;
  last_updated_at: Date;
  last_checked_at: Date | null;
  live_answered_at: Date | null;
  detail_owed: boolean;
}

const SCORE_KINDS = [
  'current',
  'half_time',
  'full_time',
  'extra_time',
  'penalties',
  'aggregate',
] as const;

const ref = (id: string | null, name: string | null): { id: string; name: string } | null =>
  id !== null && name !== null ? { id, name } : null;

/**
 * A ground's card (T-1438, D-229) from its stored facts. The picture is
 * attached by `FixturesService` from the media index; here it is not
 * supplied. Coverage is over the three facts: all, some, none -- and none
 * from a ground never asked about is `delayed`, not the provider declining.
 * A ground no provider id points at (one added by hand, T-1986, D-472) can
 * never be asked, so the store reads it as asked: `not_supplied`, since
 * `delayed` would promise a fetch nobody makes (rule 3).
 */
export function venueDetails(seen: {
  address: string | null;
  capacity: number | null;
  surface: VenueSurface | null;
  asked: boolean;
}): VenueDetails {
  const present = [seen.address, seen.capacity, seen.surface].filter((v) => v !== null).length;
  return {
    address: seen.address,
    capacity: seen.capacity,
    surface: seen.surface,
    image: NO_MEDIA,
    coverage:
      present === 3
        ? 'available'
        : present > 0
          ? 'limited'
          : seen.asked
            ? 'not_supplied'
            : 'delayed',
  };
}

/** SQL for the match centre. Reads only; the `fixtures` boundary owns these tables. */
@Injectable()
export class PostgresMatchCentreStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async header(fixtureId: string): Promise<HeaderRow | null> {
    const { rows } = await this.pool.query<RawHeader>(
      `SELECT f.id, f.kickoff_at, f.status, f.minute, f.at_half_time, f.round, f.group_name, f.leg,
              f.first_live_at IS NOT NULL AS ever_in_play,
              f.is_neutral_venue, f.attendance, f.updated_at,
              se.id AS season_id, season_display_label(se.label, se.start_date) AS season_label,
              c.id AS competition_id, c.name AS competition_name,
              c.short_name AS competition_short_name, c.country_id,
              f.stage_id, st.name AS stage_name, st.kind AS stage_kind, f.stage_source,
              f.venue_id, v.name AS venue_name, v.city AS venue_city,
              v.address AS venue_address, v.capacity AS venue_capacity, v.surface AS venue_surface,
              (EXISTS (SELECT 1 FROM venue_detail_fetch vd
                        WHERE vd.venue_id = f.venue_id AND vd.answered_at IS NOT NULL)
               OR NOT EXISTS (SELECT 1 FROM provider_mapping vm
                               WHERE vm.entity_type = 'venue' AND vm.internal_id = f.venue_id))
                AS venue_asked,
              f.referee_name,
              h.id AS home_pid, th.id AS home_id, th.name AS home_name,
              th.short_name AS home_short_name, ${teamCodeSql('th')} AS home_code, h.formation AS home_formation,
              hc.id AS home_coach_id, COALESCE(hc.known_as, hc.full_name) AS home_coach_name,
              a.id AS away_pid, ta.id AS away_id, ta.name AS away_name,
              ta.short_name AS away_short_name, ${teamCodeSql('ta')} AS away_code, a.formation AS away_formation,
              ac.id AS away_coach_id, COALESCE(ac.known_as, ac.full_name) AS away_coach_name,
              (SELECT jsonb_object_agg(sc.kind, jsonb_build_object('home', sc.home, 'away', sc.away))
                 FROM fixture_score sc WHERE sc.fixture_id = f.id) AS scores,
              (SELECT jsonb_agg(jsonb_build_object(
                        'kind', p.kind, 'sequence', p.sequence,
                        'started_at', to_char(p.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                        'ended_at', to_char(p.ended_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                        'added_minutes', p.added_minutes) ORDER BY p.sequence)
                 FROM fixture_period p WHERE p.fixture_id = f.id) AS periods,
              GREATEST(
                f.updated_at, h.updated_at, a.updated_at,
                (SELECT max(sc.updated_at) FROM fixture_score sc WHERE sc.fixture_id = f.id),
                (SELECT max(p.updated_at) FROM fixture_period p WHERE p.fixture_id = f.id),
                (SELECT max(i.updated_at) FROM incident i WHERE i.fixture_id = f.id),
                (SELECT max(l.updated_at) FROM lineup l WHERE l.participant_id IN (h.id, a.id)),
                (SELECT max(s.updated_at) FROM fixture_stat s WHERE s.participant_id IN (h.id, a.id))
              ) AS last_updated_at,
              -- When this match's fixture list was last answered, changed or
              -- not (T-1371, D-189): the whole season, or a window holding its
              -- kick-off date. Recorded once per season per poll, not per match.
              (SELECT max(GREATEST(
                        sp.season_polled_at,
                        CASE WHEN (f.kickoff_at AT TIME ZONE 'UTC')::date
                                  BETWEEN sp.window_from AND sp.window_to
                             THEN sp.window_polled_at END))
                 FROM season_fixture_poll sp WHERE sp.season_id = f.season_id) AS last_checked_at,
              ${liveAnsweredAtSql('f.id', 'f.status', 'f.kickoff_at')} AS live_answered_at,
              (f.status = 'finished' AND NOT EXISTS (
                 SELECT 1 FROM fixture_detail_fetch d WHERE d.fixture_id = f.id)) AS detail_owed
         FROM fixture f
         JOIN season se ON se.id = f.season_id
         JOIN competition c ON c.id = se.competition_id
         LEFT JOIN stage st ON st.id = f.stage_id
         LEFT JOIN venue v ON v.id = f.venue_id
         JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
         JOIN team th ON th.id = h.team_id
         LEFT JOIN person hc ON hc.id = h.coach_id
         JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
         JOIN team ta ON ta.id = a.team_id
         LEFT JOIN person ac ON ac.id = a.coach_id
        WHERE f.id = $1`,
      [fixtureId],
    );
    const r = rows[0];
    if (r === undefined) return null;
    const scores = Object.fromEntries(
      SCORE_KINDS.map((kind) => [kind, r.scores?.[kind] ?? null]),
    ) as MatchHeader['scores'];
    return {
      homeParticipantId: r.home_pid,
      awayParticipantId: r.away_pid,
      detailOwed: r.detail_owed,
      header: {
        id: r.id,
        kickoff_at: r.kickoff_at.toISOString(),
        status: r.status,
        minute: r.status === 'live' || r.status === 'suspended' ? r.minute : null,
        at_half_time: r.status === 'live' && r.at_half_time,
        ever_in_play: r.ever_in_play,
        competition: {
          id: r.competition_id,
          name: r.competition_name,
          short_name: r.competition_short_name,
          country_id: r.country_id,
        },
        season: { id: r.season_id, label: r.season_label },
        stage:
          r.stage_id !== null && r.stage_name !== null && r.stage_kind !== null
            ? {
                id: r.stage_id,
                name: r.stage_name,
                kind: r.stage_kind,
                // Whose link it is (T-2191): an editor's stage drops the provider's round beside it.
                ...(r.stage_source === undefined ? {} : { source: r.stage_source }),
              }
            : null,
        round: r.round,
        group_name: r.group_name,
        leg: r.leg === 1 || r.leg === 2 ? r.leg : null,
        home: {
          id: r.home_id,
          name: r.home_name,
          short_name: r.home_short_name,
          code: r.home_code,
          formation: r.home_formation,
          coach: ref(r.home_coach_id, r.home_coach_name),
        },
        away: {
          id: r.away_id,
          name: r.away_name,
          short_name: r.away_short_name,
          code: r.away_code,
          formation: r.away_formation,
          coach: ref(r.away_coach_id, r.away_coach_name),
        },
        scores,
        venue:
          r.venue_id !== null && r.venue_name !== null
            ? {
                id: r.venue_id,
                name: r.venue_name,
                city: r.venue_city,
                details: venueDetails({
                  address: r.venue_address,
                  capacity: r.venue_capacity,
                  surface: r.venue_surface,
                  asked: r.venue_asked,
                }),
              }
            : null,
        is_neutral_venue: r.is_neutral_venue,
        referee: r.referee_name !== null ? { name: r.referee_name } : null,
        attendance: r.attendance,
        periods: (r.periods ?? []).map((p) => ({
          kind: p.kind,
          sequence: p.sequence,
          started_at: p.started_at,
          ended_at: p.ended_at,
          added_minutes: p.added_minutes,
        })),
        last_updated_at: r.last_updated_at.toISOString(),
        live_answered_at: r.live_answered_at?.toISOString() ?? null,
        freshness: freshnessOf(r.status, r.last_updated_at, new Date(), undefined, {
          minute: r.status === 'live' || r.status === 'suspended' ? r.minute : null,
          liveAnsweredAt: r.live_answered_at,
          kickoffAt: r.kickoff_at,
        }),
        last_checked_at: r.last_checked_at?.toISOString() ?? null,
      },
    };
  }

  async coverage(seasonId: string): Promise<Record<CoverageModule, CoverageState>> {
    const { rows } = await this.pool.query<{ module: CoverageModule; state: CoverageState }>(
      `SELECT module, state FROM coverage_profile WHERE season_id = $1`,
      [seasonId],
    );
    const out: Record<CoverageModule, CoverageState> = {
      scores: 'not_supplied',
      incidents: 'not_supplied',
      lineups: 'not_supplied',
      statistics: 'not_supplied',
      standings: 'not_supplied',
      availability: 'not_supplied',
      advanced_statistics: 'not_supplied',
    };
    for (const row of rows) out[row.module] = row.state;
    return out;
  }

  async incidents(fixtureId: string, homeParticipantId: string): Promise<Stamped<MatchIncident>> {
    const { rows } = await this.pool.query<{
      id: string;
      sequence: number;
      minute: number;
      added_time: number | null;
      kind: MatchIncident['kind'];
      participant_id: string | null;
      person_id: string | null;
      person_name: string | null;
      related_id: string | null;
      related_name: string | null;
      detail: string | null;
      in_shootout: boolean;
      updated_at: Date;
    }>(
      `SELECT i.id, i.sequence, i.minute, i.added_time, i.kind, i.participant_id,
              i.person_id, COALESCE(p.known_as, p.full_name) AS person_name,
              i.related_person_id AS related_id, COALESCE(q.known_as, q.full_name) AS related_name,
              i.detail, i.in_shootout, i.updated_at
         FROM incident i
         LEFT JOIN person p ON p.id = i.person_id
         LEFT JOIN person q ON q.id = i.related_person_id
        WHERE i.fixture_id = $1
        ORDER BY i.sequence`,
      [fixtureId],
    );
    return {
      rows: rows.map((r) => ({
        id: r.id,
        sequence: r.sequence,
        minute: r.minute,
        added_time: r.added_time,
        kind: r.kind,
        side:
          r.participant_id === null
            ? null
            : r.participant_id === homeParticipantId
              ? 'home'
              : 'away',
        player: ref(r.person_id, r.person_name),
        // The feed at times names one player twice: nobody assists his own goal
        // or comes on for himself, so the second name is left out (T-2435).
        related_player: r.related_id === r.person_id ? null : ref(r.related_id, r.related_name),
        // The provider's text in a row stored before T-1378 is mapped to our
        // words here and never passed on (rule 2, D-196); our code maps to itself.
        detail: incidentDetail(r.kind, r.detail),
        in_shootout: r.in_shootout,
      })),
      lastUpdatedAt: newest(rows.map((r) => r.updated_at)),
    };
  }

  async statistics(
    homeParticipantId: string,
    awayParticipantId: string,
  ): Promise<Stamped<MatchStatRow>> {
    const { rows } = await this.pool.query<{
      participant_id: string;
      metric: MatchStatMetric;
      value: string;
      updated_at: Date;
    }>(
      `SELECT participant_id, metric, value, updated_at
         FROM fixture_stat WHERE participant_id IN ($1, $2)
        ORDER BY metric`,
      [homeParticipantId, awayParticipantId],
    );
    const byMetric = new Map<MatchStatMetric, MatchStatRow>();
    for (const r of rows) {
      const row = byMetric.get(r.metric) ?? { metric: r.metric, home: null, away: null };
      if (r.participant_id === homeParticipantId) row.home = Number(r.value);
      else row.away = Number(r.value);
      byMetric.set(r.metric, row);
    }
    if (rows.length === 0) return { rows: [], lastUpdatedAt: null };
    // When the figures were last confirmed, not only last changed (T-1782):
    // an answer that carried them, every few minutes in play, moves the time
    // even when no figure moved (the half-time interval); an answer without
    // them does not (`fixture_stat_check`), so frozen figures are not shown
    // as current (rule 4).
    const checked = await this.pool.query<{ checked_at: Date }>(
      `SELECT c.checked_at FROM fixture_stat_check c
         JOIN fixture_participant p ON p.fixture_id = c.fixture_id
        WHERE p.id = $1`,
      [homeParticipantId],
    );
    return {
      rows: [...byMetric.values()],
      lastUpdatedAt: newest([
        ...rows.map((r) => r.updated_at),
        ...checked.rows.map((r) => r.checked_at),
      ]),
    };
  }

  /**
   * Who the provider says will miss this match, and when it was last asked
   * (T-103). `askedAt` null means it never was.
   *
   * A report the line-up has overtaken is not shown (T-2015, D-485): a
   * player in this match's line-up, on either side, starter or bench, was
   * not absent from it, whatever the last pre-match ask said ("H. Winks --
   * Out" beside Winks starting, aud-2026-12-03-08). The row stays stored as
   * the provider's pre-match word; only this read leaves it out, so the
   * match centre and the key players (both read here) never call a player
   * who played "Out". Before a line-up is in, every report shows as before.
   */
  async availability(fixtureId: string): Promise<StoredAbsences> {
    const [absences, ask, covered] = await Promise.all([
      this.pool.query<{
        person_id: string;
        name: string;
        side: 'home' | 'away';
        status: MatchAbsence['status'];
        kind: MatchAbsence['kind'];
        reason: string | null;
        reported_at: Date;
      }>(
        `SELECT a.person_id, COALESCE(pe.known_as, pe.full_name) AS name, fp.side,
                a.status, a.kind, a.reason, a.reported_at
           FROM fixture_absence a
           JOIN fixture_participant fp ON fp.id = a.participant_id
           JOIN person pe ON pe.id = a.person_id
          WHERE a.fixture_id = $1
            AND NOT EXISTS (SELECT 1 FROM lineup l
                              JOIN fixture_participant lp ON lp.id = l.participant_id
                             WHERE lp.fixture_id = a.fixture_id AND l.person_id = a.person_id)
          ORDER BY fp.side = 'away', a.status = 'doubtful', name`,
        [fixtureId],
      ),
      this.pool.query<{ fetched_at: Date }>(
        `SELECT fetched_at FROM fixture_availability_fetch WHERE fixture_id = $1`,
        [fixtureId],
      ),
      // The provider says it has no absences for this match's season (T-1364).
      this.pool.query<{ not_covered: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM fixture f
                          JOIN season_feed_coverage c ON c.season_id = f.season_id
                         WHERE f.id = $1 AND c.absences = false) AS not_covered`,
        [fixtureId],
      ),
    ]);
    return {
      rows: absences.rows.map((r) => ({
        id: r.person_id,
        name: r.name,
        side: r.side,
        status: r.status,
        kind: r.kind,
        reason: r.reason,
        // The provider's words in ours, read at read time (T-1601): no backfill.
        reason_code: absenceReason(r.reason),
        reported_at: r.reported_at.toISOString(),
      })),
      askedAt: ask.rows[0]?.fetched_at.toISOString() ?? null,
      notCovered: covered.rows[0]?.not_covered === true,
    };
  }

  /** Each player's numbers in this match (T-101), home side first, most minutes first. */
  async playerStatistics(
    homeParticipantId: string,
    awayParticipantId: string,
  ): Promise<Stamped<MatchPlayerStats>> {
    const { rows } = await this.pool.query<{
      person_id: string;
      name: string;
      side: 'home' | 'away';
      metric: PlayerMatchMetric;
      value: number;
      updated_at: Date;
    }>(
      // The two sides' rows first, then the names (T-2260): joined in one
      // step, Postgres started a parallel worker for some 750 rows, and the
      // worker's start was most of the read (44 ms a call on production in
      // December 2026, against 3 ms this way).
      `WITH s AS MATERIALIZED (
         SELECT participant_id, person_id, metric, value, updated_at
           FROM fixture_player_stat
          WHERE participant_id IN ($1, $2)
            -- A 0 stored before T-1618 is the provider's "not rated" (D-289).
            AND NOT (metric = 'rating' AND value <= 0)
       )
       SELECT s.person_id, COALESCE(pe.known_as, pe.full_name) AS name, fp.side,
              s.metric, s.value::float8 AS value, s.updated_at
         FROM s
         JOIN fixture_participant fp ON fp.id = s.participant_id
         JOIN person pe ON pe.id = s.person_id`,
      [homeParticipantId, awayParticipantId],
    );
    // When an answer last carried them (T-2094), as the teams' figures have it
    // (T-1782): at half-time the asks go on and no figure moves.
    const checked =
      rows.length === 0
        ? null
        : await this.pool.query<{ checked_at: Date }>(
            `SELECT c.checked_at FROM fixture_player_stat_check c
               JOIN fixture_participant p ON p.fixture_id = c.fixture_id
              WHERE p.id = $1`,
            [homeParticipantId],
          );
    const players = new Map<string, MatchPlayerStats>();
    let newest: Date | null = checked?.rows[0]?.checked_at ?? null;
    for (const row of rows) {
      const player = players.get(row.person_id) ?? {
        id: row.person_id,
        name: row.name,
        side: row.side,
        stats: {},
      };
      player.stats[row.metric] = row.value;
      players.set(row.person_id, player);
      if (newest === null || row.updated_at > newest) newest = row.updated_at;
    }
    const ordered = [...players.values()].sort(
      (a, b) =>
        (a.side === b.side ? 0 : a.side === 'home' ? -1 : 1) ||
        (b.stats.minutes ?? 0) - (a.stats.minutes ?? 0) ||
        a.name.localeCompare(b.name),
    );
    return { rows: ordered, lastUpdatedAt: newest?.toISOString() ?? null };
  }

  /**
   * Per-player expected goals from their one source (T-1432), home side
   * first, most xG first; whether and when the source answered for the
   * match, how many of its players are not ours yet, and whether the
   * match's competition is mapped to it at all.
   */
  async expectedGoals(
    fixtureId: string,
    homeParticipantId: string,
    awayParticipantId: string,
  ): Promise<StoredExpectedGoals> {
    const [figures, answer, mapped] = await Promise.all([
      this.pool.query<{
        person_id: string;
        name: string;
        side: 'home' | 'away';
        metric: keyof MatchPlayerExpected['figures'];
        value: number;
      }>(
        `SELECT e.person_id, COALESCE(pe.known_as, pe.full_name) AS name, fp.side,
                e.metric, e.value::float8 AS value
           FROM fixture_player_expected e
           JOIN fixture_participant fp ON fp.id = e.participant_id
           JOIN person pe ON pe.id = e.person_id
          WHERE e.participant_id IN ($1, $2) AND e.source = 'highlightly'`,
        [homeParticipantId, awayParticipantId],
      ),
      this.pool.query<{ fetched_at: Date; unresolved: number }>(
        `SELECT fetched_at, unresolved FROM fixture_box_score
          WHERE fixture_id = $1 AND source = 'highlightly'`,
        [fixtureId],
      ),
      this.pool.query<{ covers: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM fixture f
             JOIN season s ON s.id = f.season_id
             JOIN provider_mapping pm
               ON pm.provider = 'highlightly' AND pm.entity_type = 'competition'
              AND pm.internal_id = s.competition_id
            WHERE f.id = $1) AS covers`,
        [fixtureId],
      ),
    ]);
    const players = new Map<string, MatchPlayerExpected>();
    for (const row of figures.rows) {
      const player = players.get(row.person_id) ?? {
        id: row.person_id,
        name: row.name,
        side: row.side,
        figures: {},
      };
      player.figures[row.metric] = row.value;
      players.set(row.person_id, player);
    }
    const rows = [...players.values()].sort(
      (a, b) =>
        (a.side === b.side ? 0 : a.side === 'home' ? -1 : 1) ||
        (b.figures.xg ?? -1) - (a.figures.xg ?? -1) ||
        a.name.localeCompare(b.name),
    );
    const stored = answer.rows[0];
    return {
      rows,
      answeredAt: stored?.fetched_at.toISOString() ?? null,
      unplaced: stored?.unresolved ?? 0,
      sourceCovers: mapped.rows[0]?.covers === true,
    };
  }

  async lineups(
    homeParticipantId: string,
    awayParticipantId: string,
  ): Promise<{
    home: MatchLineupPlayer[];
    away: MatchLineupPlayer[];
    unidentified: { home: UnidentifiedLineupEntry[]; away: UnidentifiedLineupEntry[] };
    lastUpdatedAt: string | null;
  }> {
    const { rows } = await this.pool.query<{
      participant_id: string;
      person_id: string;
      name: string;
      role: MatchLineupPlayer['role'];
      shirt_number: number | null;
      position: MatchLineupPlayer['position'];
      is_captain: boolean;
      grid_row: number | null;
      grid_col: number | null;
      updated_at: Date;
    }>(
      `SELECT l.participant_id, l.person_id, COALESCE(p.known_as, p.full_name) AS name,
              l.role, l.shirt_number, l.position, l.is_captain, l.grid_row, l.grid_col,
              l.updated_at
         FROM lineup l JOIN person p ON p.id = l.person_id
        WHERE l.participant_id IN ($1, $2)
        ORDER BY l.role DESC, l.shirt_number NULLS LAST, name`,
      [homeParticipantId, awayParticipantId],
    );
    const player = (r: (typeof rows)[number]): MatchLineupPlayer => ({
      id: r.person_id,
      name: r.name,
      role: r.role,
      shirt_number: r.shirt_number,
      position: r.position,
      is_captain: r.is_captain,
      // A place is both numbers or neither (the table's CHECK); T-1397, D-212.
      grid:
        r.grid_row !== null && r.grid_col !== null ? { row: r.grid_row, col: r.grid_col } : null,
    });
    // The places the feed names that nobody has identified yet (T-2015,
    // D-485): the provider's name, role, shirt and position only.
    const pending = await this.pool.query<{
      participant_id: string;
      name: string;
      role: UnidentifiedLineupEntry['role'];
      shirt_number: number | null;
      position: UnidentifiedLineupEntry['position'];
      updated_at: Date;
    }>(
      `SELECT participant_id, name, role, shirt_number, position, updated_at
         FROM lineup_unidentified
        WHERE participant_id IN ($1, $2)
        ORDER BY role DESC, shirt_number NULLS LAST, name`,
      [homeParticipantId, awayParticipantId],
    );
    const entry = (r: (typeof pending.rows)[number]): UnidentifiedLineupEntry => ({
      name: r.name,
      role: r.role,
      shirt_number: r.shirt_number,
      position: r.position,
    });
    return {
      home: rows.filter((r) => r.participant_id === homeParticipantId).map(player),
      away: rows.filter((r) => r.participant_id === awayParticipantId).map(player),
      unidentified: {
        home: pending.rows.filter((r) => r.participant_id === homeParticipantId).map(entry),
        away: pending.rows.filter((r) => r.participant_id === awayParticipantId).map(entry),
      },
      lastUpdatedAt: newest([
        ...rows.map((r) => r.updated_at),
        ...pending.rows.map((r) => r.updated_at),
      ]),
    };
  }

  /** A team's last competitive finished matches before `before`, newest first. */
  async form(teamId: string, before: string, excludeFixtureId: string): Promise<FormEntry[]> {
    const { rows } = await this.pool.query<{
      fixture_id: string;
      kickoff_at: Date;
      competition_id: string;
      competition_name: string;
      opponent_id: string;
      opponent_name: string;
      home: boolean;
      goals_for: number;
      goals_against: number;
    }>(
      `SELECT f.id AS fixture_id, f.kickoff_at, c.id AS competition_id, c.name AS competition_name,
              o.team_id AS opponent_id, t.name AS opponent_name,
              (me.side = 'home') AS home,
              -- After extra time where it was played (T-1664): a tie lost in
              -- extra time is a defeat in the form, as on the team page.
              CASE WHEN me.side = 'home' THEN sc.home ELSE sc.away END AS goals_for,
              CASE WHEN me.side = 'home' THEN sc.away ELSE sc.home END AS goals_against
         FROM fixture_participant me
         JOIN fixture f ON f.id = me.fixture_id
         JOIN season se ON se.id = f.season_id
         JOIN competition c ON c.id = se.competition_id
         JOIN fixture_participant o ON o.fixture_id = f.id AND o.side <> me.side
         JOIN team t ON t.id = o.team_id
         JOIN LATERAL (
           SELECT home, away FROM fixture_score
            WHERE fixture_id = f.id AND kind IN ('current', 'full_time')
            ORDER BY CASE kind WHEN 'current' THEN 0 ELSE 1 END
            LIMIT 1
         ) sc ON true
        WHERE me.team_id = $1 AND f.status = 'finished' AND f.kickoff_at < $2 AND f.id <> $3
          AND c.kind <> 'friendly'
        ORDER BY f.kickoff_at DESC
        LIMIT $4`,
      [teamId, before, excludeFixtureId, FORM_WINDOW],
    );
    return rows.map((r) => ({
      fixture_id: r.fixture_id,
      kickoff_at: r.kickoff_at.toISOString(),
      competition: { id: r.competition_id, name: r.competition_name },
      opponent: { id: r.opponent_id, name: r.opponent_name },
      home: r.home,
      goals_for: r.goals_for,
      goals_against: r.goals_against,
      result: r.goals_for > r.goals_against ? 'W' : r.goals_for < r.goals_against ? 'L' : 'D',
    }));
  }

  /** Finished meetings of the two teams before `before`, newest first. */
  async headToHead(
    teamA: string,
    teamB: string,
    before: string,
    excludeFixtureId: string,
  ): Promise<HeadToHeadEntry[]> {
    const { rows } = await this.pool.query<{
      fixture_id: string;
      kickoff_at: Date;
      competition_id: string;
      competition_name: string;
      home_id: string;
      home_name: string;
      away_id: string;
      away_name: string;
      ft_home: number;
      ft_away: number;
      venue: string | null;
    }>(
      `SELECT f.id AS fixture_id, f.kickoff_at, c.id AS competition_id, c.name AS competition_name,
              h.team_id AS home_id, th.name AS home_name, a.team_id AS away_id, ta.name AS away_name,
              sc.home AS ft_home, sc.away AS ft_away, v.name AS venue
         FROM fixture f
         JOIN season se ON se.id = f.season_id
         JOIN competition c ON c.id = se.competition_id
         JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
         JOIN team th ON th.id = h.team_id
         JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
         JOIN team ta ON ta.id = a.team_id
         -- The meeting's result after extra time where it was played (T-1664),
         -- under the contract's \`full_time\` name; the shoot-out never in it.
         JOIN LATERAL (
           SELECT home, away FROM fixture_score
            WHERE fixture_id = f.id AND kind IN ('current', 'full_time')
            ORDER BY CASE kind WHEN 'current' THEN 0 ELSE 1 END
            LIMIT 1
         ) sc ON true
         LEFT JOIN venue v ON v.id = f.venue_id
        WHERE f.status = 'finished' AND f.kickoff_at < $3 AND f.id <> $4
          AND ((h.team_id = $1 AND a.team_id = $2) OR (h.team_id = $2 AND a.team_id = $1))
        ORDER BY f.kickoff_at DESC
        LIMIT $5`,
      [teamA, teamB, before, excludeFixtureId, FORM_WINDOW],
    );
    return rows.map((r) => ({
      fixture_id: r.fixture_id,
      kickoff_at: r.kickoff_at.toISOString(),
      competition: { id: r.competition_id, name: r.competition_name },
      home: { id: r.home_id, name: r.home_name },
      away: { id: r.away_id, name: r.away_name },
      full_time: { home: r.ft_home, away: r.ft_away },
      venue: r.venue,
    }));
  }
}

function newest(dates: Date[]): string | null {
  if (dates.length === 0) return null;
  return new Date(Math.max(...dates.map((d) => d.getTime()))).toISOString();
}
