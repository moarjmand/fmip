import { Inject, Injectable } from '@nestjs/common';
import type {
  CompetitionKind,
  CompetitionScope,
  Covered,
  PlayerAvailability,
  PlayerClub,
  PlayerMatch,
  PlayerNationalTeam,
  PlayerPage,
  PlayerPosition,
  PlayerSeasonMinutes,
  PlayerSeasonRecord,
  PlayerSpell,
  PlayerTeamRef,
  SquadPosition,
  StageSource,
} from '@fmip/contracts';
import { absenceReason } from '@fmip/ingestion';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { STORED_LINES_SQL, withheldScore } from '../../../database/stored-lines';
import { mainPhaseSql, mainPhaseStartSql } from '../../../database/main-phase';

/**
 * The minutes of one season row (T-823): whole only when every match the
 * player played carries the feed's minutes; a partial sum is never `total`.
 */
export function seasonMinutes(
  matches: number,
  matchesWithMinutes: number,
  suppliedMinutes: number,
): PlayerSeasonMinutes {
  const coverage: PlayerSeasonMinutes['coverage'] =
    matchesWithMinutes >= matches
      ? 'available'
      : matchesWithMinutes === 0
        ? 'not_supplied'
        : 'limited';
  return {
    coverage,
    total: coverage === 'available' ? suppliedMinutes : null,
    matches,
    matches_with_minutes: matchesWithMinutes,
    supplied_minutes: suppliedMinutes,
  };
}

/**
 * Minutes for a player no line-up of ours names (T-824): nothing on record,
 * which is `not_supplied` with no matches -- never a total of zero, which
 * would say the player sat out a season we simply do not hold.
 */
export const NO_LINEUPS: PlayerSeasonMinutes = {
  coverage: 'not_supplied',
  total: null,
  matches: 0,
  matches_with_minutes: 0,
  supplied_minutes: 0,
};

/** One row of the availability query, before it is said (T-1007). */
export interface AvailabilityRow {
  team_id: string;
  team_name: string;
  team_short_name: string | null;
  basis: 'spell' | 'lineup';
  fixture_id: string | null;
  kickoff_at: Date | null;
  opponent_id: string | null;
  opponent_name: string | null;
  opponent_short_name: string | null;
  asked_at: Date | null;
  status: 'out' | 'doubtful' | null;
  kind: 'injury' | 'suspension' | 'illness' | 'other' | null;
  reason: string | null;
  reported_at: Date | null;
}

/**
 * What the player page says about availability (T-1007, D-127). Pure, for
 * tests. Nothing is said without a team, a scheduled match and an ask of the
 * feed for it; once asked, a player the feed does not list is "not listed"
 * (`not_listed`), never "fit" -- the feed never says fit (T-103).
 */
export function availabilityOf(row: AvailabilityRow | null): PlayerAvailability {
  const none = { coverage: 'not_supplied', last_updated_at: null, data: null } as const;
  if (row === null) return { team: null, fixture: null, listing: none, reason: 'no_team' };
  const team = {
    id: row.team_id,
    name: row.team_name,
    short_name: row.team_short_name,
    basis: row.basis,
  };
  if (row.fixture_id === null || row.kickoff_at === null) {
    return { team, fixture: null, listing: none, reason: 'no_next_match' };
  }
  const fixture = {
    id: row.fixture_id,
    kickoff_at: row.kickoff_at.toISOString(),
    opponent:
      row.opponent_id === null || row.opponent_name === null
        ? null
        : { id: row.opponent_id, name: row.opponent_name, short_name: row.opponent_short_name },
  };
  const askedAt = row.asked_at ?? (row.status === null ? null : row.reported_at);
  if (askedAt === null) return { team, fixture, listing: none, reason: 'not_asked' };
  return {
    team,
    fixture,
    listing: {
      coverage: 'available',
      last_updated_at: askedAt.toISOString(),
      data: {
        status: row.status ?? 'not_listed',
        kind: row.status === null ? null : row.kind,
        reason: row.status === null ? null : row.reason,
        // The provider's words in ours, read at read time (T-1601): no backfill.
        reason_code: row.status === null ? null : absenceReason(row.reason),
        reported_at: row.status === null ? null : (row.reported_at?.toISOString() ?? null),
      },
    },
    reason: null,
  };
}

/**
 * SQL for the player page (T-037). Reads only; everything comes from
 * line-ups, incidents and spells, and minutes from the feed's per-player
 * statistics (T-823).
 */
@Injectable()
export class PostgresPlayerStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async person(id: string, locale: string | null = null): Promise<PlayerPage['person'] | null> {
    const { rows } = await this.pool.query<{
      id: string;
      full_name: string;
      known_as: string | null;
      localised_name: string | null;
      date_of_birth: string | null;
      height_cm: number | null;
      preferred_foot: PlayerPage['person']['preferred_foot'];
      nationality_id: string | null;
      nationality_name: string | null;
      nationality_code: string | null;
    }>(
      `SELECT p.id, p.full_name, p.known_as, localised_name('person', p.id, $2) AS localised_name,
              p.date_of_birth::text, p.height_cm, p.preferred_foot,
              co.id AS nationality_id, co.name AS nationality_name, co.code AS nationality_code
         FROM person p
         LEFT JOIN country co ON co.id = p.nationality_id
        WHERE p.id = $1`,
      [id, locale],
    );
    const r = rows[0];
    if (r === undefined) return null;
    return {
      id: r.id,
      full_name: r.full_name,
      known_as: r.known_as,
      localised_name: r.localised_name,
      date_of_birth: r.date_of_birth,
      nationality:
        r.nationality_id !== null && r.nationality_name !== null && r.nationality_code !== null
          ? { id: r.nationality_id, name: r.nationality_name, code: r.nationality_code }
          : null,
      height_cm: r.height_cm,
      preferred_foot: r.preferred_foot,
    };
  }

  /**
   * The row `availabilityOf` reads (T-1007, D-127): the player's team -- every
   * open spell's, else the team of the latest stored line-up naming them --
   * with its next scheduled match still ahead, whether the feed was asked
   * who misses it, and what it lists for this player. With several teams,
   * the one whose next match comes first. Null when there is no team.
   */
  async availability(personId: string): Promise<AvailabilityRow | null> {
    const { rows } = await this.pool.query<AvailabilityRow>(
      `WITH spell AS (
         SELECT DISTINCT ps.team_id, 'spell' AS basis
           FROM player_spell ps
          WHERE ps.person_id = $1 AND ps.end_date IS NULL
       ),
       lineup_team AS (
         SELECT fp.team_id, 'lineup' AS basis
           FROM lineup l
           JOIN fixture_participant fp ON fp.id = l.participant_id
           JOIN fixture f ON f.id = fp.fixture_id
          WHERE l.person_id = $1 AND NOT EXISTS (SELECT 1 FROM spell)
          ORDER BY f.kickoff_at DESC
          LIMIT 1
       ),
       chosen AS (SELECT * FROM spell UNION ALL SELECT * FROM lineup_team)
       SELECT c.team_id, t.name AS team_name, t.short_name AS team_short_name, c.basis,
              nx.id AS fixture_id, nx.kickoff_at,
              o.id AS opponent_id, o.name AS opponent_name, o.short_name AS opponent_short_name,
              ask.fetched_at AS asked_at,
              ab.status, ab.kind, ab.reason, ab.reported_at
         FROM chosen c
         JOIN team t ON t.id = c.team_id
         LEFT JOIN LATERAL (
           SELECT f.id, f.kickoff_at
             FROM fixture f
             JOIN fixture_participant p ON p.fixture_id = f.id AND p.team_id = c.team_id
            WHERE f.status = 'scheduled' AND f.kickoff_at > now()
            ORDER BY f.kickoff_at, f.id
            LIMIT 1
         ) nx ON TRUE
         LEFT JOIN LATERAL (
           SELECT op.team_id FROM fixture_participant op
            WHERE op.fixture_id = nx.id AND op.team_id <> c.team_id
            LIMIT 1
         ) opp ON TRUE
         LEFT JOIN team o ON o.id = opp.team_id
         LEFT JOIN fixture_availability_fetch ask ON ask.fixture_id = nx.id
         -- A report the line-up has overtaken is not shown (T-2015, D-485):
         -- once the line-up lists him, the match centre's rule applies here too.
         LEFT JOIN fixture_absence ab ON ab.fixture_id = nx.id AND ab.person_id = $1
               AND NOT EXISTS (SELECT 1 FROM lineup l
                                 JOIN fixture_participant lp ON lp.id = l.participant_id
                                WHERE lp.fixture_id = nx.id AND l.person_id = $1)
        ORDER BY nx.kickoff_at ASC NULLS LAST, t.name, c.team_id
        LIMIT 1`,
      [personId],
    );
    return rows[0] ?? null;
  }

  /**
   * What our other records say the player's position is (T-1603), for a
   * player with no open spell naming one: the newest squad listing that names
   * one, and the position most often held in the last ten line-ups that name
   * one (ties to the most recent).
   */
  async positionSources(personId: string): Promise<PositionSources> {
    // One after the other (T-2118): two short index reads, so the player page
    // holds one pool connection for them, not two.
    const squad = await this.pool.query<{ position: SquadPosition; listed_at: Date }>(
      `SELECT position, listed_at FROM team_squad_member
        WHERE person_id = $1 AND position IS NOT NULL
        ORDER BY listed_at DESC LIMIT 1`,
      [personId],
    );
    const lineup = await this.pool.query<{ position: SquadPosition; newest: Date }>(
      `WITH recent AS (
           SELECT l.position, f.kickoff_at
             FROM lineup l
             JOIN fixture_participant p ON p.id = l.participant_id
             JOIN fixture f ON f.id = p.fixture_id
            WHERE l.person_id = $1 AND l.position IS NOT NULL
            ORDER BY f.kickoff_at DESC
            LIMIT 10)
         SELECT position, (SELECT max(kickoff_at) FROM recent) AS newest
           FROM recent
          GROUP BY position
          ORDER BY count(*) DESC, max(kickoff_at) DESC
          LIMIT 1`,
      [personId],
    );
    const s = squad.rows[0];
    const l = lineup.rows[0];
    return {
      squad: s === undefined ? null : { position: s.position, at: s.listed_at.toISOString() },
      lineup: l === undefined ? null : { position: l.position, at: l.newest.toISOString() },
    };
  }

  /**
   * What our records say about the player's club besides an open spell
   * (T-1629, D-295), for `clubOf`: the newest squad list of a club that names
   * him, the provider's newest recorded move (dated today or before; `team`
   * null when it went to a club we do not hold), and his latest line-up for a
   * club. National teams are not clubs and are read by `nationalTeam`.
   */
  async clubSources(personId: string): Promise<ClubSources> {
    const { rows } = await this.pool.query<{
      basis: 'squad' | 'move' | 'lineup';
      team_id: string | null;
      team_name: string | null;
      team_short_name: string | null;
      team_colour: string | null;
      day: string;
      at: Date;
      loan: boolean;
    }>(
      `(SELECT 'squad' AS basis, t.id AS team_id, t.name AS team_name,
               t.short_name AS team_short_name, t.colour AS team_colour,
               (sm.listed_at AT TIME ZONE 'UTC')::date::text AS day, sm.listed_at AS at,
               false AS loan
          FROM team_squad_member sm
          JOIN team t ON t.id = sm.team_id
         WHERE sm.person_id = $1 AND t.kind = 'club'
         ORDER BY sm.listed_at DESC, t.id
         LIMIT 1)
       UNION ALL
       (SELECT 'move', t.id, t.name, t.short_name, t.colour,
               tl.transfer_date::text, tl.fetched_at, tl.kind = 'loan'
          FROM transfer_listing tl
          LEFT JOIN team t ON t.id = tl.to_team_id AND t.kind = 'club'
         WHERE tl.person_id = $1 AND tl.transfer_date <= CURRENT_DATE
         ORDER BY tl.transfer_date DESC, tl.id DESC
         LIMIT 1)
       UNION ALL
       (SELECT 'lineup', t.id, t.name, t.short_name, t.colour,
               (f.kickoff_at AT TIME ZONE 'UTC')::date::text, f.kickoff_at, false
          FROM lineup l
          JOIN fixture_participant fp ON fp.id = l.participant_id
          JOIN fixture f ON f.id = fp.fixture_id
          JOIN team t ON t.id = fp.team_id
         WHERE l.person_id = $1 AND t.kind = 'club'
         ORDER BY f.kickoff_at DESC, f.id
         LIMIT 1)`,
      [personId],
    );
    const source = (basis: 'squad' | 'move' | 'lineup'): ClubSource | null => {
      const r = rows.find((row) => row.basis === basis);
      if (r === undefined) return null;
      return {
        team:
          r.team_id === null || r.team_name === null
            ? null
            : {
                id: r.team_id,
                name: r.team_name,
                short_name: r.team_short_name,
                colour: r.team_colour,
              },
        day: r.day,
        at: r.at.toISOString(),
        loan: r.loan,
      };
    };
    return { squad: source('squad'), move: source('move'), lineup: source('lineup') };
  }

  /** The senior national team of the player's latest line-up for one (T-1629); null when none. */
  async nationalTeam(personId: string): Promise<PlayerNationalTeam | null> {
    const { rows } = await this.pool.query<{
      id: string;
      name: string;
      short_name: string | null;
      day: string;
    }>(
      `SELECT t.id, t.name, t.short_name, (f.kickoff_at AT TIME ZONE 'UTC')::date::text AS day
         FROM lineup l
         JOIN fixture_participant fp ON fp.id = l.participant_id
         JOIN fixture f ON f.id = fp.fixture_id
         JOIN team t ON t.id = fp.team_id
        WHERE l.person_id = $1 AND t.kind = 'national' AND t.age_group = 'senior'
        ORDER BY f.kickoff_at DESC, f.id
        LIMIT 1`,
      [personId],
    );
    const r = rows[0];
    if (r === undefined) return null;
    return { team: { id: r.id, name: r.name, short_name: r.short_name }, last_lineup: r.day };
  }

  /** Newest first; an open spell (no end) before any closed one starting the same day. */
  async spells(personId: string): Promise<PlayerSpell[]> {
    const { rows } = await this.pool.query<{
      team_id: string;
      team_name: string;
      team_short_name: string | null;
      team_colour: string | null;
      start_date: string;
      end_date: string | null;
      shirt_number: number | null;
      position: PlayerSpell['position'];
      on_loan: boolean;
    }>(
      `SELECT t.id AS team_id, t.name AS team_name, t.short_name AS team_short_name,
              t.colour AS team_colour,
              ps.start_date::text, ps.end_date::text, ps.shirt_number, ps.position, ps.on_loan
         FROM player_spell ps JOIN team t ON t.id = ps.team_id
        WHERE ps.person_id = $1
        ORDER BY ps.start_date DESC, ps.end_date DESC NULLS FIRST`,
      [personId],
    );
    return rows.map((r) => ({
      team: {
        id: r.team_id,
        name: r.team_name,
        short_name: r.team_short_name,
        colour: r.team_colour,
      },
      start_date: r.start_date,
      end_date: r.end_date,
      shirt_number: r.shirt_number,
      position: r.position,
      on_loan: r.on_loan,
    }));
  }

  /**
   * One row per season, competition and team the player was named for:
   * starts, bench appearances that became a substitution on, goals (open play
   * and penalties), assists, cards — each counted only for the team of the
   * line-up, so a mid-season move gives two honest rows. Minutes (T-823):
   * over the matches the player played (a start, on from the bench, or
   * minutes above zero on record), how many carry the feed's `minutes` and
   * their sum; `seasonMinutes` turns that into a coverage state.
   *
   * `eventsShort` (T-1579): the finished matches among them whose stored
   * events cannot be the whole match -- none at all, or fewer goals than the
   * score. Their goals, assists and cards are counted from what is stored,
   * so the page must not read the totals as complete.
   *
   * `events_only` (T-2220, D-537): the matches where no line-up names the
   * player and a goal of his or his coming on proves he played. Played, with
   * no minutes on record, so they also leave the season's minutes partial,
   * and they count in `eventsShort`: the record is `limited`.
   */
  async record(personId: string): Promise<{ rows: PlayerSeasonRecord[]; eventsShort: number }> {
    const { rows } = await this.pool.query<{
      season_id: string;
      season_label: string;
      competition_id: string;
      competition_name: string;
      competition_short_name: string | null;
      competition_kind: CompetitionKind;
      competition_scope: CompetitionScope;
      team_id: string;
      team_name: string;
      starts: string;
      sub_appearances: string;
      events_only: string;
      goals: string;
      assists: string;
      yellow_cards: string;
      red_cards: string;
      matches_played: string;
      matches_with_minutes: string;
      supplied_minutes: string;
      events_short: string;
    }>(
      // The player's own incidents are read once (T-2118): the substitutions
      // that brought him on, and his goals, assists and cards per line-up,
      // joined by participant -- a line-up names a player once, so each count
      // is the one the per-season subqueries made. `lined` is MATERIALIZED so
      // the FILTERs below do not repeat its per-row reads (as T-2068).
      `WITH mine AS MATERIALIZED (
         SELECT i.fixture_id, i.participant_id, i.person_id, i.related_person_id, i.kind,
                i.in_shootout
           FROM incident i
          WHERE i.person_id = $1 OR i.related_person_id = $1
       ), subbed_on AS (
         SELECT DISTINCT s.fixture_id FROM mine s
          WHERE s.kind = 'substitution' AND s.related_person_id = $1
       ), tallies AS (
         SELECT i.participant_id,
                count(*) FILTER (WHERE i.person_id = $1 AND i.kind IN ('goal', 'penalty_goal')
                                   AND NOT i.in_shootout) AS goals,
                -- Nobody assists his own goal: the feed at times names one player twice (T-2435).
                count(*) FILTER (WHERE i.related_person_id = $1
                                   AND i.person_id IS DISTINCT FROM i.related_person_id
                                   AND i.kind IN ('goal', 'penalty_goal')
                                   AND NOT i.in_shootout) AS assists,
                count(*) FILTER (WHERE i.person_id = $1 AND i.kind = 'yellow_card') AS yellow_cards,
                count(*) FILTER (WHERE i.person_id = $1
                                   AND i.kind IN ('red_card', 'second_yellow_card')) AS red_cards
           FROM mine i
          WHERE i.participant_id IS NOT NULL
          GROUP BY i.participant_id
       ), lined AS MATERIALIZED (
         SELECT f.id AS fixture_id, f.season_id, p.id AS participant_id, p.team_id, l.role,
                so.fixture_id IS NOT NULL AS came_on,
                m.value AS minutes,
                (f.status = 'finished' AND (
                   ev.stored = 0
                   OR ev.goals < (SELECT sc.home + sc.away FROM fixture_score sc
                                   WHERE sc.fixture_id = f.id AND sc.kind = 'full_time'))) AS events_short,
                COALESCE(ta.goals, 0) AS goals, COALESCE(ta.assists, 0) AS assists,
                COALESCE(ta.yellow_cards, 0) AS yellow_cards, COALESCE(ta.red_cards, 0) AS red_cards
           FROM lineup l
           JOIN fixture_participant p ON p.id = l.participant_id
           JOIN fixture f ON f.id = p.fixture_id
           LEFT JOIN fixture_player_stat m
             ON m.participant_id = p.id AND m.person_id = l.person_id AND m.metric = 'minutes'
           LEFT JOIN subbed_on so ON so.fixture_id = f.id
           LEFT JOIN tallies ta ON ta.participant_id = p.id
           -- The match's stored events, all and goals, in one read (T-1579).
           CROSS JOIN LATERAL (
             SELECT count(*) AS stored,
                    count(*) FILTER (WHERE e.kind IN ('goal', 'penalty_goal', 'own_goal')
                                       AND NOT e.in_shootout) AS goals
               FROM incident e
              WHERE e.fixture_id = f.id
           ) ev
          WHERE l.person_id = $1
       ), proved AS (
         SELECT DISTINCT i.participant_id
           FROM mine i
          WHERE i.participant_id IS NOT NULL
            AND ((i.person_id = $1 AND i.kind IN ('goal', 'penalty_goal') AND NOT i.in_shootout)
                 OR (i.related_person_id = $1 AND i.kind = 'substitution'))
            AND NOT EXISTS (SELECT 1 FROM lined WHERE lined.fixture_id = i.fixture_id)
       ), named AS (
         SELECT lined.*,
                (lined.role = 'starter' OR lined.came_on OR COALESCE(lined.minutes, 0) > 0) AS played
           FROM lined
         UNION ALL
         -- No role: neither a start nor from a bench we hold (T-2220).
         SELECT f.id, f.season_id, p.id, p.team_id, NULL, true, NULL, false,
                COALESCE(ta.goals, 0), COALESCE(ta.assists, 0),
                COALESCE(ta.yellow_cards, 0), COALESCE(ta.red_cards, 0), true
           FROM proved pr
           JOIN fixture_participant p ON p.id = pr.participant_id
           JOIN fixture f ON f.id = p.fixture_id
           LEFT JOIN tallies ta ON ta.participant_id = p.id
       ), counted AS (
         SELECT n.season_id, n.team_id,
                count(*) FILTER (WHERE n.role = 'starter') AS starts,
                count(*) FILTER (WHERE n.role = 'bench' AND n.came_on) AS sub_appearances,
                count(*) FILTER (WHERE n.role IS NULL) AS events_only,
                sum(n.goals) AS goals,
                sum(n.assists) AS assists,
                sum(n.yellow_cards) AS yellow_cards,
                sum(n.red_cards) AS red_cards,
                count(*) FILTER (WHERE n.played) AS matches_played,
                count(*) FILTER (WHERE n.played AND n.minutes IS NOT NULL) AS matches_with_minutes,
                COALESCE(sum(n.minutes) FILTER (WHERE n.played), 0) AS supplied_minutes,
                count(*) FILTER (WHERE n.events_short) AS events_short
           FROM named n
          GROUP BY n.season_id, n.team_id
       )
       SELECT se.id AS season_id, season_display_label(se.label, se.start_date) AS season_label,
              c.id AS competition_id, c.name AS competition_name, c.short_name AS competition_short_name,
              c.kind AS competition_kind, c.scope AS competition_scope,
              t.id AS team_id, t.name AS team_name,
              k.starts::text, k.sub_appearances::text, k.events_only::text,
              k.goals::text, k.assists::text,
              k.yellow_cards::text, k.red_cards::text, k.matches_played::text,
              k.matches_with_minutes::text, k.supplied_minutes::text, k.events_short::text
         FROM counted k
         JOIN season se ON se.id = k.season_id
         JOIN competition c ON c.id = se.competition_id
         JOIN team t ON t.id = k.team_id
        ORDER BY se.start_date DESC, c.name, t.name`,
      [personId],
    );
    const eventsShort = rows.reduce(
      (sum, r) => sum + Number(r.events_short) + Number(r.events_only),
      0,
    );
    const records = rows.map((r) => ({
      season: { id: r.season_id, label: r.season_label },
      competition: {
        id: r.competition_id,
        name: r.competition_name,
        short_name: r.competition_short_name,
        kind: r.competition_kind,
        scope: r.competition_scope,
      },
      team: { id: r.team_id, name: r.team_name },
      starts: Number(r.starts),
      sub_appearances: Number(r.sub_appearances),
      ...(Number(r.events_only) > 0 ? { events_only: Number(r.events_only) } : {}),
      goals: Number(r.goals),
      assists: Number(r.assists),
      yellow_cards: Number(r.yellow_cards),
      red_cards: Number(r.red_cards),
      minutes: seasonMinutes(
        Number(r.matches_played),
        Number(r.matches_with_minutes),
        Number(r.supplied_minutes),
      ),
    }));
    return { rows: records, eventsShort };
  }

  /**
   * Minutes per person over the given seasons (T-824), counted exactly as
   * `record` counts them -- the matches played, how many carry the feed's
   * minutes, their sum -- and turned into a state by `seasonMinutes`. With a
   * `teamId`, only that team's line-ups count (the squad); without, every
   * team's (a competition's leaders). A person no line-up names is absent
   * from the map; the caller says `NO_LINEUPS`.
   *
   * `lined` is MATERIALIZED (T-2068): inlined, each FILTER below repeated
   * the substitution lookup behind `played`; read once, a team page's call
   * took 13 ms instead of 22 on production.
   */
  async minutesByPerson(
    seasonIds: string[],
    personIds: string[],
    teamId: string | null,
    /** The seasons' main competition only, as the competition page's boards count (D-209). */
    mainPhaseOnly = false,
  ): Promise<Map<string, PlayerSeasonMinutes>> {
    if (seasonIds.length === 0 || personIds.length === 0) return new Map();
    const { rows } = await this.pool.query<{
      person_id: string;
      matches_played: string;
      matches_with_minutes: string;
      supplied_minutes: string;
    }>(
      `WITH starts AS (
         SELECT picked.id AS season_id, ${mainPhaseStartSql('picked.id')} AS main_from
           FROM unnest($1::uuid[]) AS picked(id)
       ), lined AS MATERIALIZED (
         SELECT l.person_id, l.role,
                EXISTS (SELECT 1 FROM incident s
                         WHERE s.fixture_id = f.id AND s.kind = 'substitution'
                           AND s.related_person_id = l.person_id) AS came_on,
                m.value AS minutes
           FROM lineup l
           JOIN fixture_participant p ON p.id = l.participant_id
           JOIN fixture f ON f.id = p.fixture_id
           JOIN starts st ON st.season_id = f.season_id
           LEFT JOIN fixture_player_stat m
             ON m.participant_id = p.id AND m.person_id = l.person_id AND m.metric = 'minutes'
          WHERE l.person_id = ANY($2::uuid[])
            AND ($3::uuid IS NULL OR p.team_id = $3::uuid)
            AND (NOT $4::boolean OR ${mainPhaseSql('f', 'st.main_from')})
       ), named AS (
         SELECT lined.*,
                (lined.role = 'starter' OR lined.came_on OR COALESCE(lined.minutes, 0) > 0) AS played
           FROM lined
       )
       SELECT person_id,
              count(*) FILTER (WHERE played)::text AS matches_played,
              count(*) FILTER (WHERE played AND minutes IS NOT NULL)::text AS matches_with_minutes,
              COALESCE(sum(minutes) FILTER (WHERE played), 0)::text AS supplied_minutes
         FROM named
        GROUP BY person_id`,
      [seasonIds, personIds, teamId, mainPhaseOnly],
    );
    return new Map(
      rows.map((r) => [
        r.person_id,
        seasonMinutes(
          Number(r.matches_played),
          Number(r.matches_with_minutes),
          Number(r.supplied_minutes),
        ),
      ]),
    );
  }

  /** The last `limit` matches the player was named for, newest kick-off first. */
  async recent(
    personId: string,
    limit: number,
  ): Promise<{ matches: PlayerMatch[]; lastUpdatedAt: string | null }> {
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
      pen_home: number | null;
      pen_away: number | null;
      team_id: string;
      team_name: string;
      role: 'starter' | 'bench';
      came_on: boolean;
      goals: string;
      assists: string;
      yellow_cards: string;
      red_cards: string;
      expected: Record<string, number> | null;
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
              -- The latest score, so extra time counts, as the team page reads
              -- it (T-632, T-822); the shoot-out beside it, never in it.
              COALESCE(cur.home, ft.home) AS score_home, COALESCE(cur.away, ft.away) AS score_away,
              -- The lines themselves, for D-414's guard (T-2011, D-481).
              ${STORED_LINES_SQL},
              et.id IS NOT NULL AS extra_time,
              pen.home AS pen_home, pen.away AS pen_away,
              me.team_id, tm.name AS team_name, l.role,
              EXISTS (SELECT 1 FROM incident s WHERE s.fixture_id = f.id AND s.kind = 'substitution'
                        AND s.related_person_id = $1) AS came_on,
              -- A shoot-out's kick is no goal of the match (T-1673).
              (SELECT count(*) FROM incident i WHERE i.fixture_id = f.id AND i.person_id = $1
                  AND i.kind IN ('goal', 'penalty_goal') AND NOT i.in_shootout)::text AS goals,
              (SELECT count(*) FROM incident i WHERE i.fixture_id = f.id AND i.related_person_id = $1
                  AND i.person_id IS DISTINCT FROM i.related_person_id
                  AND i.kind IN ('goal', 'penalty_goal') AND NOT i.in_shootout)::text AS assists,
              (SELECT count(*) FROM incident i WHERE i.fixture_id = f.id AND i.person_id = $1
                  AND i.kind = 'yellow_card')::text AS yellow_cards,
              (SELECT count(*) FROM incident i WHERE i.fixture_id = f.id AND i.person_id = $1
                  AND i.kind IN ('red_card', 'second_yellow_card'))::text AS red_cards,
              -- Expected goals from their one source (T-1432): its figures for
              -- this player in this match, or null when it has none.
              (SELECT jsonb_object_agg(e.metric, e.value::float8) FROM fixture_player_expected e
                WHERE e.participant_id = me.id AND e.person_id = $1
                  AND e.source = 'highlightly') AS expected,
              GREATEST(f.updated_at, l.updated_at,
                (SELECT max(i.updated_at) FROM incident i WHERE i.fixture_id = f.id
                    AND (i.person_id = $1 OR i.related_person_id = $1))) AS updated_at
         FROM lineup l
         JOIN fixture_participant me ON me.id = l.participant_id
         JOIN team tm ON tm.id = me.team_id
         JOIN fixture f ON f.id = me.fixture_id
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
        WHERE l.person_id = $1
        ORDER BY f.kickoff_at DESC, f.id
        LIMIT $2`,
      [personId, limit],
    );
    let last: Date | null = null;
    for (const r of rows) if (last === null || r.updated_at > last) last = r.updated_at;
    return {
      lastUpdatedAt: last === null ? null : last.toISOString(),
      matches: rows.map((r) => ({
        fixture: {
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
          penalties:
            r.pen_home !== null && r.pen_away !== null
              ? { home: r.pen_home, away: r.pen_away }
              : null,
        },
        team: { id: r.team_id, name: r.team_name },
        role: r.role,
        came_on: r.came_on,
        goals: Number(r.goals),
        assists: Number(r.assists),
        yellow_cards: Number(r.yellow_cards),
        red_cards: Number(r.red_cards),
        expected_goals: r.expected === null ? null : { source: 'highlightly', figures: r.expected },
      })),
    };
  }
}

/** One record of where the player is (T-1629): a club we hold (or null), its day and time. */
export interface ClubSource {
  team: PlayerTeamRef | null;
  /** `YYYY-MM-DD`. */
  day: string;
  /** When the record was made: the squad list read, the move fetched, the match's kick-off. */
  at: string;
  /** A move that is a loan. */
  loan: boolean;
}

/** What `clubSources` reads; `move` is the newest move, wherever it went. */
export interface ClubSources {
  squad: ClubSource | null;
  move: ClubSource | null;
  lineup: ClubSource | null;
}

const NO_CLUB: Covered<PlayerClub> = {
  coverage: 'not_supplied',
  last_updated_at: null,
  data: null,
};

/**
 * The player's club, and what says so (T-1629, D-295). An open spell first.
 * Otherwise the newest of his latest club line-up, the newest squad list that
 * names him, and the provider's newest move into a club we hold; on the same
 * day a line-up wins, then the squad list. A newer move to a club we do not
 * hold, or to none, leaves no club to name: an older club would be a former
 * one shown as current (rule 4). A line-up is `limited` (what he played for,
 * not a registration); the others are `available`. Never a national team.
 */
export function clubOf(spell: PlayerSpell | null, sources: ClubSources): Covered<PlayerClub> {
  if (spell !== null) {
    return {
      coverage: 'available',
      last_updated_at: null,
      data: { team: spell.team, basis: 'spell', since: spell.start_date, on_loan: spell.on_loan },
    };
  }
  const { move } = sources;
  const candidates: { basis: PlayerClub['basis']; source: ClubSource; team: PlayerTeamRef }[] = [];
  for (const [basis, source] of [
    ['lineup', sources.lineup],
    ['squad', sources.squad],
    ['transfer', move],
  ] as const) {
    if (source !== null && source.team !== null)
      candidates.push({ basis, source, team: source.team });
  }
  let best: (typeof candidates)[number] | null = null;
  for (const c of candidates) if (best === null || c.source.day > best.source.day) best = c;
  if (move !== null && move.team === null && (best === null || move.day > best.source.day)) {
    return NO_CLUB;
  }
  if (best === null) return NO_CLUB;
  // A loan is the move's word: the move itself, or the latest move into this
  // club when the line-up or the squad list came after it.
  const onLoan =
    move !== null && move.loan && move.team?.id === best.team.id && move.day <= best.source.day;
  return {
    coverage: best.basis === 'lineup' ? 'limited' : 'available',
    last_updated_at: best.source.at,
    data: { team: best.team, basis: best.basis, since: best.source.day, on_loan: onLoan },
  };
}

/** The squad listing's and the line-ups' word on a player's position (T-1603). */
export interface PositionSources {
  squad: { position: SquadPosition; at: string } | null;
  lineup: { position: SquadPosition; at: string } | null;
}

/**
 * A player's position, and what says so (T-1603): the open spell, else the
 * newest squad listing (both a registration: `available`), else the line-ups
 * (`limited`: what the player played, not what they are registered as).
 * `not_supplied` when none names one; never guessed (rule 3).
 */
export function positionOf(
  spell: PlayerSpell | null,
  sources: PositionSources,
): Covered<PlayerPosition> {
  if (spell !== null && spell.position !== null) {
    return {
      coverage: 'available',
      last_updated_at: null,
      data: { value: spell.position, basis: 'spell' },
    };
  }
  if (sources.squad !== null) {
    return {
      coverage: 'available',
      last_updated_at: sources.squad.at,
      data: { value: sources.squad.position, basis: 'squad' },
    };
  }
  if (sources.lineup !== null) {
    return {
      coverage: 'limited',
      last_updated_at: sources.lineup.at,
      data: { value: sources.lineup.position, basis: 'lineup' },
    };
  }
  return { coverage: 'not_supplied', last_updated_at: null, data: null };
}
