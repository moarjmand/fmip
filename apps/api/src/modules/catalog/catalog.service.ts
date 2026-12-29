import { Inject, Injectable } from '@nestjs/common';
import type {
  CompetitionContext,
  CompetitionDirectoryEntry,
  CompetitionPage,
  CompetitionTable,
  CompetitionSummary,
  Confederation,
  CountryRef,
  CountrySummary,
  Covered,
  FollowSuggestionsResponse,
  BoardPlayer,
  CoachPage,
  PlayerPage,
  PlayerProviderSeasons,
  TeamSeasonStats,
  PlayerTransfers,
  PopularTeamsResponse,
  TeamTransfers,
  PlayerSeasonMinutes,
  SeasonSummary,
  SuggestedCompetition,
  SuggestedTeam,
  TableContext,
  TableCount,
  TableRow,
  TeamManager,
  TeamPage,
  TeamSummary,
} from '@fmip/contracts';
import {
  LEADERS_MINUTES_PRESETS,
  POPULAR_TEAMS,
  POPULAR_TEAMS_DAYS,
  SUGGESTED_TEAMS_PER_COMPETITION,
  continentalConfederation,
  countryConfederation,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { PG_POOL } from '../../database/database.module';
import { ReadCache } from '../../observability/read-cache';
import { FeedStateService } from '../feed-state/feed-state.service';
import { derived, listFreshnessOf } from '../fixtures/fixtures.service';
import { MediaService, type MediaIndex } from '../media/media.service';
import { LEADERS_LIMIT, OUTSIDE_TABLE, StandingsService } from '../standings/standings.service';
import { bounded } from './internal/bounded';
import { buildBracket, tieOf } from './internal/bracket';
import { contextTable, phaseOf } from './internal/competition-context';
import { PostgresCompetitionStore } from './internal/competition-store';
import {
  candidatesForTop,
  leadersModule,
  leadersWithMinutes,
  rankByFigure,
  teamTopScorers,
  wholeOnlyIfRecorded,
} from './internal/leaders';
import { readCoachPage, readTeamHeadCoach } from './internal/coach-read';
import { listsCheckedAt } from './internal/fixture-checks';
import {
  contextTeamIds,
  fixtureTeamIds,
  withContextCrests,
  withCrests,
  withFixtureMedia,
} from './internal/fixture-media';
import { readProviderSeasons } from './internal/player-provider-seasons';
import { readTeamSeasonStats } from './internal/team-season-stats';
import { readPlayerTransfers, readTeamTransfers } from './internal/transfers';
import { providerBoards, readProviderLeaders } from './internal/provider-leaders';
import {
  NO_LINEUPS,
  PostgresPlayerStore,
  availabilityOf,
  clubOf,
  positionOf,
} from './internal/player-store';
import { catalogTtlMs } from './internal/read-ttl';
import { buildSplits } from './internal/team-splits';
import { PostgresTeamStore } from './internal/team-store';

export type CompetitionOutcome =
  | { kind: 'ok'; page: CompetitionPage }
  | { kind: 'unknown_competition' }
  | { kind: 'unknown_season' }
  | { kind: 'no_seasons' };

export type CompetitionTableOutcome =
  | { kind: 'ok'; table: CompetitionTable }
  | { kind: 'unknown_competition' }
  | { kind: 'unknown_season' }
  | { kind: 'no_seasons' };

export type TeamOutcome = { kind: 'ok'; page: TeamPage } | { kind: 'unknown_team' };
export type PlayerOutcome = { kind: 'ok'; page: PlayerPage } | { kind: 'unknown_player' };

/** How many matches the player page's recent log holds. */
export const RECENT_MATCHES = 10;

/** How many of the API's pool connections one player page's reads hold at once (T-2118). */
export const PLAYER_PAGE_READS = 3;

/** How many rows either side of the team the table context shows. */
export const CONTEXT_RADIUS = 2;

const MB = 1024 * 1024;

/**
 * The read cache's caps (T-2065, D-503), per page kind: entries, and the
 * kept answers' serialised size. With the news cache, at most 52 MB of JSON,
 * about 83 MB of heap (an object takes about 1.6 times its JSON,
 * rev-2026-12-09-03), against Node's own heap limit in this container (about
 * 390 MB, not the 800 MB of the container); the
 * API rests near 155 MB of its 800 MB. A competition page carries its
 * season's whole fixture list, so it gets fewer entries for the same bytes.
 */
export const READ_CACHE_CAPS = {
  // Raised after the first day (T-2066, D-504): at 8 MB the player cache held
  // about 520 answers and evicted as fast as it filled (72 evictions to 75
  // misses a minute) while the scraper spread over some 1,900 players.
  player: { maxEntries: 2000, maxBytes: 24 * MB },
  team: { maxEntries: 1000, maxBytes: 16 * MB },
  competition: { maxEntries: 200, maxBytes: 8 * MB },
  // One answer a language (T-2271).
  popularTeams: { maxEntries: 30, maxBytes: 1 * MB },
} as const;

/**
 * The catalog boundary's read side: the lists a form or a follow control
 * needs, the competition page (T-035) and the team page (T-036). Tables come
 * from the standings boundary through its public service.
 */
@Injectable()
export class CatalogService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly competitions_: PostgresCompetitionStore,
    private readonly teams_: PostgresTeamStore,
    private readonly players_: PostgresPlayerStore,
    private readonly standings: StandingsService,
    private readonly media: MediaService,
    private readonly feed: FeedStateService,
  ) {}

  /**
   * What the provider's refusal does to these seasons' tables now (T-2198,
   * D-534): since when it refuses, and which wait for a result from before `before`. No
   * query while it serves. Read after the cache, on every read (rule 4).
   */
  private async refusal(
    seasonIds: string[],
    before: Date,
  ): Promise<{ since: Date | null; owed: ReadonlySet<string> }> {
    const since = this.feed.refusedSince();
    if (since === null || seasonIds.length === 0) return { since, owed: new Set() };
    return { since, owed: await this.competitions_.seasonsOwedAResult(seasonIds, before) };
  }

  // The public pages' reads, kept briefly and shared by every reader (T-2065,
  // D-503). None of these reads takes a viewer: the key is every argument.
  private readonly playerCache = new ReadCache<PlayerOutcome>({
    name: 'catalog.player',
    ...READ_CACHE_CAPS.player,
    ttlMs: catalogTtlMs,
  });
  private readonly teamCache = new ReadCache<TeamOutcome>({
    name: 'catalog.team',
    ...READ_CACHE_CAPS.team,
    ttlMs: catalogTtlMs,
  });
  private readonly competitionCache = new ReadCache<CompetitionOutcome>({
    name: 'catalog.competition',
    ...READ_CACHE_CAPS.competition,
    ttlMs: catalogTtlMs,
  });
  /** Which clubs the news is about moves over days, not minutes (T-2271). */
  private readonly popularCache = new ReadCache<PopularTeamsResponse>({
    name: 'catalog.popular-teams',
    ...READ_CACHE_CAPS.popularTeams,
    ttlMs: () => 60 * 60_000,
  });

  /**
   * The coach page (T-1439, D-230): the coach, his career at the teams we
   * carry with their crests, and the line-ups that name him. `null` for a
   * person who is not a coach, or no such person.
   */
  async coach(id: string, locale: string | null = null): Promise<CoachPage | null> {
    // A tombstone answers with its survivor's page and says so (D-453).
    const movedTo = await this.mergedInto(id);
    if (movedTo === null) return this.coachPage(id, locale);
    const page = await this.coachPage(movedTo, locale);
    return page === null ? null : { ...page, moved_to: movedTo };
  }

  private async coachPage(id: string, locale: string | null): Promise<CoachPage | null> {
    const rows = await readCoachPage(this.pool, id, locale);
    if (rows === null) return null;
    const spells = rows.career.data ?? [];
    const media = await this.media.index({
      team: spells.map((s) => s.team.id),
      person: [id],
    });
    return {
      ...rows,
      coach: { ...rows.coach, photo: media.photo(id) },
      career: {
        ...rows.career,
        data:
          rows.career.data === null
            ? null
            : spells.map((s) => ({ ...s, team: { ...s.team, crest: media.crest(s.team.id) } })),
      },
    };
  }

  /**
   * The survivor a merged-away duplicate (a tombstone) was merged into, or
   * `null` for a person not merged (T-1865a, D-446 point 7). One step: a
   * merge into a loser is flattened, so a survivor is never itself merged.
   */
  private async mergedInto(id: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ into: string | null }>(
      `SELECT person_merged_into($1::uuid) AS into`,
      [id],
    );
    return rows[0]?.into ?? null;
  }

  /**
   * A player's season totals and career as the provider counts them (T-1431,
   * D-223), apart from the record our line-ups support. `null` for no such player.
   */
  async playerProviderSeasons(id: string): Promise<PlayerProviderSeasons | null> {
    const { rowCount } = await this.pool.query(`SELECT 1 FROM person WHERE id = $1`, [id]);
    if (rowCount === 0) return null;
    // A merged-away player's seasons are his survivor's (D-453).
    return readProviderSeasons(this.pool, (await this.mergedInto(id)) ?? id);
  }

  /**
   * A team's season statistics as the provider counts them (T-1437, D-228).
   * `null` for no such team.
   */
  async teamSeasonStats(id: string, season: string | null): Promise<TeamSeasonStats | null> {
    const { rowCount } = await this.pool.query(`SELECT 1 FROM team WHERE id = $1`, [id]);
    if (rowCount === 0) return null;
    // A merged-away club's statistics are its survivor's (T-2013).
    return readTeamSeasonStats(this.pool, (await this.teamMergedInto(id)) ?? id, season);
  }

  /** A player's transfers as the provider lists them (T-1440, D-231). `null` for no such player. */
  async playerTransfers(id: string, locale: string | null): Promise<PlayerTransfers | null> {
    const { rowCount } = await this.pool.query(`SELECT 1 FROM person WHERE id = $1`, [id]);
    if (rowCount === 0) return null;
    // A merged-away player's moves are his survivor's (D-453).
    return readPlayerTransfers(this.pool, (await this.mergedInto(id)) ?? id, locale);
  }

  /** A club's arrivals and departures as the provider lists them (T-1440, D-231). `null` for no such club. */
  async teamTransfers(id: string, locale: string | null): Promise<TeamTransfers | null> {
    const { rowCount } = await this.pool.query(`SELECT 1 FROM team WHERE id = $1`, [id]);
    if (rowCount === 0) return null;
    // A merged-away club's moves are its survivor's (T-2013).
    return readTeamTransfers(this.pool, (await this.teamMergedInto(id)) ?? id, locale);
  }

  /**
   * The player page (blueprint 5.3): identity, spells, the record our
   * line-ups support, recent matches. From the read cache (D-503): the page
   * holds nothing derived from the request's clock.
   */
  async player(id: string, locale: string | null = null): Promise<PlayerOutcome> {
    return this.playerCache.get(JSON.stringify([id, locale]), () => this.playerRead(id, locale));
  }

  private async playerRead(id: string, locale: string | null): Promise<PlayerOutcome> {
    // A tombstone answers with its survivor's page and says so (D-453).
    const movedTo = await this.mergedInto(id);
    if (movedTo === null) return this.playerPage(id, locale);
    const outcome = await this.playerPage(movedTo, locale);
    return outcome.kind === 'ok'
      ? { kind: 'ok', page: { ...outcome.page, moved_to: movedTo } }
      : outcome;
  }

  private async playerPage(id: string, locale: string | null): Promise<PlayerOutcome> {
    const found = await this.players_.person(id, locale);
    if (found === null) return { kind: 'unknown_player' };
    // At most PLAYER_PAGE_READS of the pool's connections at once (T-2118):
    // crawlers ask for thousands of distinct players a day, so the read cache
    // rarely hits, and seven reads at once against a pool of seven made every
    // other request wait. The two heaviest start first.
    const [record, recent, read, availability, positions, clubs, national] = await bounded(
      PLAYER_PAGE_READS,
      [
        () => this.players_.record(id),
        () => this.players_.recent(id, RECENT_MATCHES),
        () => this.players_.spells(id),
        () => this.players_.availability(id),
        () => this.players_.positionSources(id),
        () => this.players_.clubSources(id),
        () => this.players_.nationalTeam(id),
      ] as const,
    );
    // The photo (T-1320) and the flag (T-1611), and the crests of the clubs
    // and matches the page lists and their competitions' logos (T-1617), in
    // one query.
    const fixtures = recent.matches.map((m) => m.fixture);
    const media = await this.media.index({
      person: [id],
      country: found.nationality === null ? [] : [found.nationality.id],
      team: [
        ...read.map((s) => s.team.id),
        ...record.rows.map((r) => r.team.id),
        ...fixtureTeamIds(fixtures),
        ...[clubs.squad, clubs.move, clubs.lineup].flatMap((c) => (c?.team ? [c.team.id] : [])),
        ...(national === null ? [] : [national.team.id]),
      ],
      competition: fixtures.map((f) => f.competition.id),
    });
    const person = {
      ...found,
      nationality: withFlag(found.nationality, media),
      photo: media.photo(id),
    };
    const spells = read.map((s) => ({ ...s, team: { ...s.team, crest: media.crest(s.team.id) } }));
    const currentSpell = spells.find((s) => s.end_date === null) ?? null;
    // The club (T-1629): never a national team, and the newest record of one.
    const club = clubOf(currentSpell, clubs);
    return {
      kind: 'ok',
      page: {
        person,
        current_spell: currentSpell,
        // A player with no open spell still has a position our squad
        // listings or line-ups name (T-1603).
        position: positionOf(currentSpell, positions),
        club:
          club.data === null
            ? club
            : {
                ...club,
                data: {
                  ...club.data,
                  team: { ...club.data.team, crest: media.crest(club.data.team.id) },
                },
              },
        national_team:
          national === null
            ? null
            : { ...national, team: { ...national.team, crest: media.crest(national.team.id) } },
        spells,
        // At most `limited` while some match's stored events fall short of
        // it (T-1579): the goals and cards are then "at least" (rule 3).
        record: wholeOnlyIfEventsStored(
          derived(
            record.rows.map((r) => ({ ...r, team: { ...r.team, crest: media.crest(r.team.id) } })),
            1,
            recent.lastUpdatedAt,
          ),
          record.eventsShort,
        ),
        recent_matches: derived(
          recent.matches.map((m) => ({ ...m, fixture: withFixtureMedia(m.fixture, media) })),
          1,
          recent.lastUpdatedAt,
        ),
        availability: availabilityOf(availability),
        last_updated_at: recent.lastUpdatedAt,
      },
    };
  }

  async countries(): Promise<CountrySummary[]> {
    const { rows } = await this.pool.query<CountrySummary>(
      // The database's own collation is byte order on the Alpine image, which
      // files "Côte d'Ivoire" after "Czechia" and "Türkiye" after "Turks and
      // Caicos Islands"; ICU's root order is the one a reader expects.
      `SELECT id, code, iso2, name FROM country ORDER BY name COLLATE "und-x-icu"`,
    );
    return rows;
  }

  async teams(crests = false): Promise<TeamSummary[]> {
    const { rows } = await this.pool.query<TeamSummary>(
      `SELECT id, name, short_name, code, kind, country_id
         FROM team WHERE is_active ORDER BY name`,
    );
    if (!crests) return rows;
    const media = await this.media.index({ team: rows.map((team) => team.id) });
    return rows.map((team) => ({ ...team, crest: media.crest(team.id) }));
  }

  /**
   * The clubs a new reader most likely looks for (T-2271, D-564): those most
   * stories of the last `POPULAR_TEAMS_DAYS` days name, the reader's language
   * first and English after it. A story several sources carry counts once. An
   * article is in the language it was first written in; `fa-IR` is `fa`.
   */
  popularTeams(locale: string | null): Promise<PopularTeamsResponse> {
    const language = (locale ?? 'en').split('-')[0]?.toLowerCase() ?? 'en';
    return this.popularCache.get(language, async () => {
      const { rows } = await this.pool.query<TeamSummary>(
        `WITH told AS (
           SELECT a.id, a.story_id,
                  (SELECT split_part(lower(v.language), '-', 1) FROM article_version v
                    WHERE v.article_id = a.id
                    ORDER BY v.version_number, v.created_at LIMIT 1) AS language
             FROM article a
            WHERE a.fetched_at > now() - make_interval(days => $2)
         ), named AS (
           SELECT e.entity_id AS team_id,
                  count(DISTINCT told.story_id) FILTER (WHERE told.language = $1) AS own,
                  count(DISTINCT told.story_id) FILTER (WHERE told.language = 'en') AS english
             FROM told
             JOIN article_entity e ON e.article_id = told.id AND e.entity_type = 'team'
            WHERE told.language IN ($1, 'en')
            GROUP BY e.entity_id
         )
         SELECT t.id, t.name, t.short_name, t.code, t.kind, t.country_id
           FROM named
           JOIN team t ON t.id = named.team_id AND t.is_active AND t.kind = 'club'
          ORDER BY named.own DESC, named.english DESC, t.name, t.id
          LIMIT $3`,
        [language, POPULAR_TEAMS_DAYS, POPULAR_TEAMS],
      );
      const media = await this.media.index({ team: rows.map((team) => team.id) });
      return {
        teams: rows.map((team) => ({ ...team, crest: media.crest(team.id) })),
        ranked_by: 'news',
      };
    });
  }

  async competitions(): Promise<CompetitionSummary[]> {
    const { rows } = await this.pool.query<CompetitionSummary>(
      `SELECT id, name, short_name, scope, country_id
         FROM competition WHERE is_active ORDER BY name`,
    );
    return rows;
  }

  /**
   * The competitions directory (T-1433): every active competition with its
   * country, in the product's order for the reader's language -- the scores
   * page's rule (D-207): a language with an order of its own in
   * `competition_display_order` reads it and a competition it does not place
   * has none; a language with no rows there, or no locale, reads
   * `competition.display_order`. Unplaced ones follow, by country and name
   * (`directoryOrder`). Names are localised by the interceptor (T-1312).
   *
   * T-1623 (D-292): each carries its next kick-off, the earliest scheduled
   * fixture after now in any of its seasons, for the matchday rail's "Sat".
   * One grouped scan of the matches ahead (`fixture_kickoff_at_idx`), not a
   * query per competition.
   */
  async directory(locale: string | null): Promise<CompetitionDirectoryEntry[]> {
    const { rows } = await this.pool.query<DirectoryRow>(
      `SELECT c.id, c.name, c.short_name, c.scope, c.kind,
              co.id AS country_id, co.name AS country_name, co.code AS country_code,
              (SELECT season_display_label(se.label, se.start_date) FROM season se
                WHERE se.competition_id = c.id AND se.is_current) AS season_label,
              CASE WHEN EXISTS (SELECT 1 FROM competition_display_order lo WHERE lo.locale = $1)
                   THEN (SELECT lo.position FROM competition_display_order lo
                          WHERE lo.competition_id = c.id AND lo.locale = $1)
                   ELSE c.display_order END AS stated_order,
              nx.next_kickoff_at
         FROM competition c
         LEFT JOIN country co ON co.id = c.country_id
         LEFT JOIN (
           SELECT se.competition_id, min(f.kickoff_at) AS next_kickoff_at
             FROM fixture f
             JOIN season se ON se.id = f.season_id
            WHERE f.status = 'scheduled' AND f.kickoff_at > now()
            GROUP BY se.competition_id
         ) nx ON nx.competition_id = c.id
        WHERE c.is_active`,
      [orderSubtag(locale)],
    );
    const [media, continental] = await Promise.all([
      this.media.index({
        competition: rows.map((r) => r.id),
        country: rows.flatMap((r) => (r.country_id === null ? [] : [r.country_id])),
      }),
      this.continentalConfederations(),
    ]);
    return directoryOrder(
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        short_name: r.short_name,
        scope: r.scope,
        kind: r.kind,
        country:
          r.country_id === null
            ? null
            : {
                id: r.country_id,
                name: r.country_name ?? '',
                code: r.country_code ?? '',
                flag: media.flag(r.country_id),
              },
        order: r.stated_order,
        logo: media.logo(r.id),
        season: r.season_label,
        next_kickoff_at: r.next_kickoff_at === null ? null : r.next_kickoff_at.toISOString(),
        confederation:
          r.scope === 'domestic'
            ? countryConfederation(r.country_code)
            : r.scope === 'continental'
              ? (continental.get(r.id) ?? null)
              : null,
      })),
    );
  }

  /** The continental confederations, kept this long: clubs change competitions between seasons, not between page views. */
  private static readonly CONFEDERATIONS_KEPT_MS = 10 * 60_000;
  private continentalKept: {
    at: number;
    answer: Promise<Map<string, Confederation | null>>;
  } | null = null;

  /**
   * Each active continental competition's confederation (T-1643, D-301):
   * the catalogue stores none, and a name is never read for it (rule 1), so
   * it is the confederation of the domestic leagues its clubs play in --
   * every club in a fixture of its current season, placed by the country of
   * a domestic league whose current season it also plays a fixture of
   * (`continentalConfederation`). A competition with no club we can place
   * (between editions, or clubs of leagues we do not follow) has none. One
   * grouped query, kept for `CONFEDERATIONS_KEPT_MS`; a failed one is not
   * kept, and the directory still answers, with none.
   */
  private continentalConfederations(): Promise<Map<string, Confederation | null>> {
    const now = Date.now();
    const kept = this.continentalKept;
    if (kept !== null && now - kept.at < CatalogService.CONFEDERATIONS_KEPT_MS) return kept.answer;
    const answer: Promise<Map<string, Confederation | null>> = this.pool
      .query<{ competition_id: string; country_code: string; clubs: number }>(
        `WITH clubs AS (
           SELECT DISTINCT se.competition_id, fp.team_id
             FROM competition c
             JOIN season se ON se.competition_id = c.id AND se.is_current
             JOIN fixture f ON f.season_id = se.id
             JOIN fixture_participant fp ON fp.fixture_id = f.id
            WHERE c.scope = 'continental' AND c.is_active
         ), homes AS (
           SELECT DISTINCT dp.team_id, co.code
             FROM fixture_participant dp
             JOIN fixture df ON df.id = dp.fixture_id
             JOIN season ds ON ds.id = df.season_id AND ds.is_current
             JOIN competition dc ON dc.id = ds.competition_id
             JOIN country co ON co.id = dc.country_id
            WHERE dc.scope = 'domestic' AND dc.kind = 'league'
              AND dp.team_id IN (SELECT team_id FROM clubs)
         )
         SELECT clubs.competition_id, homes.code AS country_code, count(*)::int AS clubs
           FROM clubs
           JOIN homes ON homes.team_id = clubs.team_id
          GROUP BY clubs.competition_id, homes.code`,
      )
      .then(({ rows }) => {
        const counts = new Map<string, { country_code: string; clubs: number }[]>();
        for (const row of rows) {
          counts.set(row.competition_id, [...(counts.get(row.competition_id) ?? []), row]);
        }
        return new Map(
          [...counts].map(([id, clubs]) => [id, continentalConfederation(clubs)] as const),
        );
      })
      .catch(() => {
        // Not kept: the next directory asks again. This one answers with none.
        if (this.continentalKept?.answer === answer) this.continentalKept = null;
        return new Map<string, Confederation | null>();
      });
    this.continentalKept = { at: now, answer };
    return answer;
  }

  /**
   * What a member who follows nothing can follow next (T-622): every active
   * competition with the teams of its season (current, else newest -- the
   * same rule as `pickSeason`) that play its main phase (`mainPhaseTeams`),
   * most followed first, then by their place in the season's table when one
   * exists, then by name. Everything comes from stored rows; a competition
   * with no season or no fixture yet is listed with no teams rather than
   * given some from elsewhere.
   */
  async followSuggestions(): Promise<FollowSuggestionsResponse> {
    const { rows } = await this.pool.query<SuggestionRow>(
      `WITH picked AS (
         SELECT DISTINCT ON (competition_id) competition_id, id, label
           FROM season
          ORDER BY competition_id, is_current DESC, start_date DESC, label DESC
       ),
       played AS (
         -- Every stage kind the team played in that season; a NULL element
         -- for a fixture with no stage (array_agg keeps it).
         SELECT pk.competition_id, fp.team_id, array_agg(DISTINCT st.kind) AS stage_kinds
           FROM picked pk
           JOIN fixture f ON f.season_id = pk.id
           LEFT JOIN stage st ON st.id = f.stage_id
           JOIN fixture_participant fp ON fp.fixture_id = f.id
          GROUP BY pk.competition_id, fp.team_id
       )
       SELECT c.id, c.name, c.short_name, c.scope, c.country_id, c.display_order,
              pk.id AS season_id, pk.label AS season_label,
              t.id AS team_id, t.name AS team_name, t.short_name AS team_short_name,
              t.code AS team_code, t.kind AS team_kind, t.country_id AS team_country_id,
              pl.stage_kinds,
              (SELECT count(*) FROM followed_entity fe
                  JOIN person_account pa ON pa.id = fe.user_id
                WHERE fe.entity_type = 'team' AND fe.entity_id = t.id)::int AS followers
         FROM competition c
         LEFT JOIN picked pk ON pk.competition_id = c.id
         LEFT JOIN played pl ON pl.competition_id = c.id
         LEFT JOIN team t ON t.id = pl.team_id AND t.is_active
        WHERE c.is_active`,
    );
    // The tie-break after followers: each team's place in its season's table,
    // computed by the standings boundary as the competition page shows it.
    const seasonIds = [
      ...new Set(
        rows.flatMap((r) => (r.season_id !== null && r.team_id !== null ? [r.season_id] : [])),
      ),
    ];
    const tables = await Promise.all(seasonIds.map((id) => this.standings.table(id)));
    const positions = new Map<string, number>();
    seasonIds.forEach((seasonId, i) => {
      for (const row of tables[i]?.data ?? []) {
        positions.set(`${seasonId}:${row.team.id}`, row.position);
      }
    });
    return {
      competitions: groupSuggestions(rows, SUGGESTED_TEAMS_PER_COMPETITION, positions),
      ranked_by: 'followers',
    };
  }

  /**
   * The competition page for one season: `seasonId` when given (and the
   * competition's own), else the current season, else the newest.
   */
  /**
   * The league table alone (T-1460), for the homepage: the same competition,
   * season choice and rows as `competition`, with the logo and the crests,
   * and nothing else read. The page's other modules cost 200-400 ms more on
   * production and the homepage, which reads two tables, showed none of them.
   */
  async competitionTable(
    id: string,
    seasonId: string | null,
    locale: string | null = null,
    counts: TableCount = 'all',
  ): Promise<CompetitionTableOutcome> {
    const competition = await this.competitions_.competition(id, locale);
    if (competition === null) return { kind: 'unknown_competition' };
    const seasons = await this.competitions_.seasons(id);
    const selected = pickSeason(seasons, seasonId);
    if (selected === undefined)
      return { kind: seasons.length === 0 ? 'no_seasons' : 'unknown_season' };
    const [stored, { owed }] = await Promise.all([
      this.standings.table(selected.id, counts),
      this.refusal([selected.id], new Date()),
    ]);
    const table = owed.has(selected.id) ? behind(stored) : stored;
    const media = await this.media.index({
      competition: [competition.id],
      team: (table.data ?? []).map((r) => r.team.id),
      country: competition.country === null ? [] : [competition.country.id],
    });
    return {
      kind: 'ok',
      table: {
        competition: {
          ...competition,
          country: withFlag(competition.country, media),
          logo: media.logo(competition.id),
        },
        season: selected,
        counts,
        table: {
          ...table,
          data:
            table.data === null
              ? null
              : table.data.map((r) => ({
                  ...r,
                  team: { ...r.team, crest: media.crest(r.team.id) },
                })),
        },
      },
    };
  }

  /**
   * The competition page (blueprint 5.1), from the read cache (D-503); the
   * fixtures' freshness is derived after it, on every read (rule 4).
   */
  async competition(
    id: string,
    seasonId: string | null,
    locale: string | null = null,
    minMinutes: number | null = null,
  ): Promise<CompetitionOutcome> {
    const outcome = await this.competitionCache.get(
      JSON.stringify([id, seasonId, locale, minMinutes]),
      () => this.competitionRead(id, seasonId, locale, minMinutes),
    );
    if (outcome.kind !== 'ok') return outcome;
    const now = new Date();
    const { since, owed } = await this.refusal([outcome.page.season.id], now);
    return { kind: 'ok', page: competitionPageAt(outcome.page, now, since, owed) };
  }

  private async competitionRead(
    id: string,
    seasonId: string | null,
    locale: string | null,
    minMinutes: number | null,
  ): Promise<CompetitionOutcome> {
    const competition = await this.competitions_.competition(id, locale);
    if (competition === null) return { kind: 'unknown_competition' };
    const seasons = await this.competitions_.seasons(id);
    const selected = pickSeason(seasons, seasonId);
    if (selected === undefined)
      return { kind: seasons.length === 0 ? 'no_seasons' : 'unknown_season' };

    const knockout = playsKnockoutBracket(competition);
    // Every scorer and every board row is read, then ranked here: a tie at the
    // cut-off is broken by appearances, which only the line-ups know (T-1441).
    const [
      stages,
      { fixtures, lastUpdatedAt },
      coverage,
      table,
      recordedScorers,
      recordedBoards,
      tally,
      bracketFixtures,
      zones,
      lastCheckedAt,
      conferenceTables,
      competitionCode,
    ] = await Promise.all([
      this.competitions_.stages(selected.id),
      this.competitions_.fixtures(selected.id),
      this.competitions_.coverage(selected.id),
      this.standings.table(selected.id),
      this.standings.leaders(selected.id, null),
      this.standings.boards(selected.id),
      this.standings.incidentTally(selected.id),
      knockout ? this.competitions_.bracketFixtures(selected.id) : Promise.resolve(null),
      // T-1167 (D-171): the committed list, never the feed's standings, by the
      // season's stored label (T-1674).
      this.standings.zones(selected.id),
      // When the provider last confirmed the season's whole list (T-1633, D-296).
      listsCheckedAt(this.pool, [selected.id]),
      // A league split into conferences (T-1671, D-319); null for any other.
      this.standings.conferenceStandings(selected.id),
      // Our code for the competition: the bracket's play-offs rule reads it.
      knockout ? this.competitions_.competitionCode(selected.id) : Promise.resolve(null),
    ]);
    // Group tables (T-1336) only for a season with a group stage: a league
    // reads nothing more and answers exactly as before (`group_tables: null`).
    const groupTables = stages.some((s) => s.kind === 'group')
      ? await this.standings.groupStandings(selected.id)
      : null;

    // D-232: our own incidents are the source. Only a season of which we store
    // none falls back to the provider's season totals, if it has any.
    const providerLines =
      tally.incidents === 0
        ? await readProviderLeaders(this.pool, competition.id, selected.label)
        : [];
    const fromProvider = providerLines.length > 0;
    const provider = fromProvider ? providerBoards(providerLines) : null;
    const scorers = provider?.scorers ?? wholeOnlyIfRecorded(recordedScorers, tally);
    const assistsModule = provider?.assists ?? wholeOnlyIfRecorded(recordedBoards.assists, tally);
    const cardsModule = provider?.cards ?? wholeOnlyIfRecorded(recordedBoards.cards, tally);

    // The tables as ranked rows. Each is cut to the rows that can make the
    // table once ties are broken, unless a floor is asked for, which needs all.
    const onlyWith = <T>(module: Covered<T[]>, has: (row: T) => boolean): Covered<T[]> => ({
      ...module,
      data: module.data === null ? null : module.data.filter(has),
    });
    const tables = {
      scorers: { module: scorers, figure: (r: { goals: number }) => r.goals },
      assists: { module: assistsModule, figure: (r: { assists: number }) => r.assists },
      clean_sheets: {
        module: recordedBoards.clean_sheets,
        figure: (r: { clean_sheets: number }) => r.clean_sheets,
      },
      yellow_cards: {
        module: onlyWith(cardsModule, (r) => r.yellow_cards > 0),
        figure: (r: { yellow_cards: number }) => r.yellow_cards,
      },
      red_cards: {
        module: onlyWith(cardsModule, (r) => r.red_cards > 0),
        figure: (r: { red_cards: number }) => r.red_cards,
      },
    };
    const candidates = <T extends { person: { id: string } }>(
      module: Covered<T[]>,
      figure: (row: T) => number,
    ): T[] =>
      module.data === null
        ? []
        : minMinutes === null
          ? candidatesForTop(module.data, figure, LEADERS_LIMIT)
          : module.data;
    const picked = {
      scorers: candidates(tables.scorers.module, tables.scorers.figure),
      assists: candidates(tables.assists.module, tables.assists.figure),
      clean_sheets: candidates(tables.clean_sheets.module, tables.clean_sheets.figure),
      yellow_cards: candidates(tables.yellow_cards.module, tables.yellow_cards.figure),
      red_cards: candidates(tables.red_cards.module, tables.red_cards.figure),
    };
    const ids = (rows: { person: { id: string } }[]) => rows.map((r) => r.person.id);
    // Minutes and appearances from our line-ups for the recorded tables (the
    // boards count the main competition only, D-209), from the provider's
    // own lines for the provider's.
    const recordedMinutes = await this.players_.minutesByPerson(
      [selected.id],
      [
        ...new Set([
          ...(fromProvider ? [] : [...ids(picked.scorers), ...ids(picked.assists)]),
          ...ids(picked.clean_sheets),
          ...(fromProvider ? [] : [...ids(picked.yellow_cards), ...ids(picked.red_cards)]),
        ]),
      ],
      null,
      true,
    );
    const minutes = provider === null ? recordedMinutes : provider.minutes;
    const board = <T extends { person: { id: string; name: string } }>(
      module: Covered<T[]>,
      rows: T[],
      figure: (row: T) => number,
      minutesOf: ReadonlyMap<string, PlayerSeasonMinutes>,
    ) => {
      const result = leadersWithMinutes(
        rankByFigure(rows, figure, minutesOf),
        minutesOf,
        minMinutes,
        LEADERS_LIMIT,
      );
      return { module: leadersModule(module, result), unproven: result.unproven };
    };
    const scored = board(tables.scorers.module, picked.scorers, tables.scorers.figure, minutes);
    const assists = board(tables.assists.module, picked.assists, tables.assists.figure, minutes);
    const cleanSheets = board(
      tables.clean_sheets.module,
      picked.clean_sheets,
      tables.clean_sheets.figure,
      recordedMinutes,
    );
    const yellows = board(
      tables.yellow_cards.module,
      picked.yellow_cards,
      tables.yellow_cards.figure,
      minutes,
    );
    const reds = board(tables.red_cards.module, picked.red_cards, tables.red_cards.figure, minutes);
    const results = fixtures.filter((f) => f.status === 'finished').reverse();
    // Their freshness is the request's, derived after the cache (`competitionPageAt`).
    const upcoming = fixtures.filter((f) => f.status !== 'finished');
    const inPlay = upcoming.filter((f) => f.status === 'live').map((f) => f.id);
    const tableLive = [...(await this.standings.matchesOfTable(inPlay))];
    // The logo, the table's crests and the leaders' photos from our own origin
    // (T-1320), and the other boards' rows too (T-1321), in one query.
    const leaders = scored.module;
    const boardRows = [
      ...(leaders.data ?? []),
      ...(assists.module.data ?? []),
      ...(cleanSheets.module.data ?? []),
      ...(yellows.module.data ?? []),
      ...(reds.module.data ?? []),
    ];
    const media = await this.media.index({
      competition: [competition.id],
      team: [
        ...(table.data ?? []).map((r) => r.team.id),
        ...(groupTables?.data ?? []).flatMap((g) => g.teams.map((t) => t.id)),
        ...(conferenceTables?.data ?? []).flatMap((c) => c.teams.map((t) => t.id)),
        ...boardRows.flatMap((l) => (l.team === null ? [] : [l.team.id])),
        // Both sides of every listed match (T-1617).
        ...fixtureTeamIds(fixtures),
      ],
      person: boardRows.map((l) => l.person.id),
      country: competition.country === null ? [] : [competition.country.id],
    });
    const withLeaderMedia = <
      L extends {
        person: { id: string; name: string };
        team: { id: string; name: string } | null;
      },
    >(
      l: L,
    ): L => ({
      ...l,
      person: { ...l.person, photo: media.photo(l.person.id) },
      team: l.team === null ? null : { ...l.team, crest: media.crest(l.team.id) },
    });
    const boardWithMedia = <L extends BoardPlayer>(module: Covered<L[]>): Covered<L[]> => ({
      ...module,
      data: module.data === null ? null : module.data.map(withLeaderMedia),
    });
    return {
      kind: 'ok',
      page: {
        competition: {
          ...competition,
          country: withFlag(competition.country, media),
          logo: media.logo(competition.id),
        },
        seasons,
        season: { ...selected, stages },
        table: {
          ...table,
          data:
            table.data === null
              ? null
              : table.data.map((r) => ({
                  ...r,
                  team: { ...r.team, crest: media.crest(r.team.id) },
                })),
        },
        group_tables:
          groupTables === null
            ? null
            : {
                ...groupTables,
                data:
                  groupTables.data === null
                    ? null
                    : groupTables.data.map((g) => ({
                        ...g,
                        rows: g.rows.map((r) => ({
                          ...r,
                          team: { ...r.team, crest: media.crest(r.team.id) },
                        })),
                        teams: g.teams.map((t) => ({ ...t, crest: media.crest(t.id) })),
                      })),
              },
        conference_tables:
          conferenceTables === null
            ? null
            : {
                ...conferenceTables,
                data:
                  conferenceTables.data === null
                    ? null
                    : conferenceTables.data.map((c) => ({
                        ...c,
                        rows: c.rows.map((r) => ({
                          ...r,
                          team: { ...r.team, crest: media.crest(r.team.id) },
                        })),
                        teams: c.teams.map((t) => ({ ...t, crest: media.crest(t.id) })),
                      })),
              },
        table_live: tableLive,
        zones,
        results: results.map((f) => withCrests(f, media)),
        fixtures: upcoming.map((f) => withCrests(f, media)),
        leaders: {
          ...leaders,
          data: leaders.data === null ? null : leaders.data.map(withLeaderMedia),
        },
        leaders_filter: {
          min_minutes: minMinutes,
          unproven: scored.unproven,
          presets: [...LEADERS_MINUTES_PRESETS],
        },
        boards: {
          assists: boardWithMedia(assists.module),
          clean_sheets: boardWithMedia(cleanSheets.module),
          yellow_cards: boardWithMedia(yellows.module),
          red_cards: boardWithMedia(reds.module),
          unproven: {
            assists: assists.unproven,
            clean_sheets: cleanSheets.unproven,
            yellow_cards: yellows.unproven,
            red_cards: reds.unproven,
          },
        },
        leaders_source: fromProvider ? 'provider_totals' : 'recorded',
        bracket:
          bracketFixtures === null
            ? null
            : buildBracket(bracketFixtures, seasonIsOpen(selected, new Date()), competitionCode),
        coverage,
        last_updated_at: lastUpdatedAt,
        last_checked_at: lastCheckedAt,
      },
    };
  }

  /**
   * The team page (blueprint 5.2): the team, where it stands, its matches,
   * its squad. From the read cache (D-503); what the request's clock decides
   * (freshness, which matches are ahead, the next one) is derived after it,
   * on every read (rule 4), and so is the follower count, which a member's
   * follow changes.
   */
  async team(id: string, locale: string | null = null): Promise<TeamOutcome> {
    const outcome = await this.teamCache.get(JSON.stringify([id, locale]), () =>
      this.teamRead(id, locale),
    );
    if (outcome.kind !== 'ok') return outcome;
    // The follower count is a member's write: read after the cache, on every
    // read, so a follow shows at once (one indexed count; T-2065, D-503).
    // The page's team is the survivor's for a merged-away id.
    const followers = await this.teams_.followers(outcome.page.team.id);
    const now = new Date();
    const { since, owed } = await this.refusal(
      outcome.page.competitions.map((c) => c.season.id),
      now,
    );
    return { kind: 'ok', page: { ...teamPageAt(outcome.page, now, since, owed), followers } };
  }

  private async teamRead(id: string, locale: string | null): Promise<TeamOutcome> {
    // A club merged into another answers with the survivor's page and says
    // so (T-2013, D-483, as D-453 for persons); the web redirects on it.
    const movedTo = await this.teamMergedInto(id);
    if (movedTo === null) return this.teamPage(id, locale);
    const outcome = await this.teamPage(movedTo, locale);
    return outcome.kind === 'ok'
      ? { kind: 'ok', page: { ...outcome.page, moved_to: movedTo } }
      : outcome;
  }

  /**
   * The survivor a merged-away club (a tombstone) was merged into, or `null`
   * for a team not merged (T-2013, D-483). One step: merges are flattened.
   */
  private async teamMergedInto(id: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ into: string | null }>(
      `SELECT team_merged_into($1::uuid) AS into`,
      [id],
    );
    return rows[0]?.into ?? null;
  }

  private async teamPage(id: string, locale: string | null): Promise<TeamOutcome> {
    const found = await this.teams_.team(id, locale);
    if (found === null) return { kind: 'unknown_team' };
    const seasons = await this.teams_.seasons(id);
    const seasonIds = seasons.map((s) => s.season.id);
    const [
      { fixtures, lastUpdatedAt },
      squad,
      followers,
      standings,
      splitFixtures,
      lineup,
      ground,
      seasonScorers,
      lastCheckedAt,
    ] = await Promise.all([
      this.teams_.fixtures(id, seasonIds),
      this.teams_.squad(id),
      this.teams_.followers(id),
      Promise.all(seasons.map((s) => this.standings.tableWithLevels(s.season.id))),
      this.teams_.splitFixtures(id, seasonIds),
      this.teams_.latestLineup(id),
      // No ground recorded: where this season's home matches were played (D-209).
      found.venue === null
        ? this.teams_.fixtureGround(
            id,
            seasons.filter((s) => s.season.is_current).map((s) => s.season.id),
          )
        : Promise.resolve(null),
      // The top scorer per competition (T-1528, D-275), counted as the
      // competition page counts its scorers: whole only if recorded.
      Promise.all(
        seasons.map(async (s) => {
          const [scorers, tally] = await Promise.all([
            this.standings.leaders(s.season.id, null),
            this.standings.incidentTally(s.season.id),
          ]);
          return teamTopScorers(wholeOnlyIfRecorded(scorers, tally), id);
        }),
      ),
      // When the provider last confirmed every listed match (T-1633, D-296).
      listsCheckedAt(this.pool, seasonIds),
    ]);
    // Minutes for this team over the seasons the page covers (T-824).
    const squadMinutes = await this.players_.minutesByPerson(
      seasonIds,
      squad.players.map((p) => p.person.id),
      id,
    );
    // The head coach by the provider's coaches endpoint (T-1439, D-230), told
    // apart from the coach the latest line-up names.
    const headCoach = await readTeamHeadCoach(this.pool, id, locale, lineup?.coach?.id ?? null);
    const tables = standings.map((s) => s.table);
    const contexts = seasons.map((_, i) => tableContext(tables[i]!, id));
    // How strong each coming opponent is (T-2426, D-654): only a match of a
    // league's one table can say it; a cup, a play-off or a league in groups
    // says it stands outside.
    const levels = new Map(
      seasons.flatMap((s, i) =>
        s.kind === 'league' && !s.groupStage ? [[s.season.id, standings[i]!.levels] as const] : [],
      ),
    );
    const ofTable = await this.standings.matchesOfTable(
      fixtures.filter((f) => f.status !== 'finished' && levels.has(f.season.id)).map((f) => f.id),
    );
    // The crest (T-1320) and the squad's and coach's photos (T-1321) from our
    // own origin, in one query; and the crests of every listed match and the
    // rows around the club, and the competitions' logos (T-1617).
    const media = await this.media.index({
      team: [id, ...fixtureTeamIds(fixtures), ...contexts.flatMap(contextTeamIds)],
      competition: seasons.map((s) => s.competition.id),
      country: found.country === null ? [] : [found.country.id],
      person: [
        ...squad.players.map((p) => p.person.id),
        ...(headCoach.data === null ? [] : [headCoach.data.person.id]),
        ...seasonScorers.flatMap((module) => (module.data ?? []).map((r) => r.person.id)),
      ],
    });
    const team = { ...found, country: withFlag(found.country, media), crest: media.crest(id) };
    const listed = fixtures.map((f) => withFixtureMedia(f, media));
    const results = listed.filter((f) => f.status === 'finished').reverse();
    // Every match not finished; which are still ahead, their freshness and
    // the next match are the request's, derived after the cache (`teamPageAt`).
    const upcoming = listed
      .filter((f) => f.status !== 'finished')
      .map((f) => {
        const levelOf = ofTable.has(f.id) ? levels.get(f.season.id) : undefined;
        return {
          ...f,
          opponent_level:
            (f.home.id === id ? levelOf?.(f.away.id, 'away') : levelOf?.(f.home.id, 'home')) ??
            OUTSIDE_TABLE,
        };
      });
    return {
      kind: 'ok',
      page: {
        team,
        // In the page's order (`teamSeasonOrder`, T-1764, D-379): the domestic
        // league first, so the page's "first" is the club's league.
        competitions: seasons.map((s, i) => ({
          competition: {
            ...s.competition,
            kind: s.kind,
            scope: s.scope,
            logo: media.logo(s.competition.id),
          },
          season: s.season,
          context: withContextCrests(contexts[i]!, media),
          has_table: hasTable(s, tables[i]!),
        })),
        next_match: null,
        previous_match: results[0] ?? null,
        fixtures: upcoming,
        results,
        // Limited while we hold fewer of the club's listed players than it listed (T-1428).
        squad: derived(
          squad.players.map((p) => ({
            ...p,
            person: { ...p.person, photo: media.photo(p.person.id) },
            minutes: squadMinutes.get(p.person.id) ?? NO_LINEUPS,
          })),
          Math.max(1, squad.listed ?? 0),
          squad.lastUpdatedAt,
        ),
        splits: buildSplits(seasons, splitFixtures),
        top_scorers: seasons.map((s, i) => {
          const module = seasonScorers[i]!;
          return {
            competition: s.competition,
            season: s.season,
            scorers: {
              ...module,
              data:
                module.data === null
                  ? null
                  : module.data.map((r) => ({
                      person: { ...r.person, photo: media.photo(r.person.id) },
                      goals: r.goals,
                    })),
            },
          };
        }),
        manager: managerOf(lineup),
        head_coach:
          headCoach.data === null
            ? { ...headCoach, data: null }
            : {
                ...headCoach,
                data: {
                  ...headCoach.data,
                  person: {
                    ...headCoach.data.person,
                    photo: media.photo(headCoach.data.person.id),
                  },
                },
              },
        fixture_ground: ground,
        followers,
        last_updated_at: lastUpdatedAt,
        last_checked_at: lastCheckedAt,
      },
    };
  }

  /**
   * The match centre's competition context (T-840, blueprint 4.2): the table
   * or group as it stood before kick-off, or the knockout tie. Null for an
   * unknown fixture.
   */
  async competitionContext(fixtureId: string): Promise<CompetitionContext | null> {
    const f = await this.competitions_.fixtureContext(fixtureId);
    if (f === null) return null;
    const phase = phaseOf({
      competitionKind: f.competition.kind,
      stage: f.stage,
      round: f.round,
      groupName: f.groupName,
    });

    let table: CompetitionContext['table'] = null;
    let knockout: CompetitionContext['knockout'] = null;
    if (phase.kind === 'league') {
      const before = await this.standings.tableBefore(f.season.id, f.kickoffAt);
      table = contextTable(before, 'league', null, f.homeId, f.awayId);
    } else if (phase.kind === 'group') {
      // A group we cannot name is a group we cannot rank: said, not guessed.
      table =
        phase.stageId === null || phase.groupName === null
          ? { coverage: 'not_supplied', last_updated_at: null, data: null }
          : contextTable(
              await this.standings.tableBefore(f.season.id, f.kickoffAt, {
                stageId: phase.stageId,
                name: phase.groupName,
              }),
              'group',
              phase.groupName,
              f.homeId,
              f.awayId,
            );
    } else if (phase.kind === 'knockout') {
      const continental = playsKnockoutBracket(f.competition);
      const [seasonFixtures, competitionCode] = await Promise.all([
        this.competitions_.bracketFixtures(f.season.id),
        continental ? this.competitions_.competitionCode(f.season.id) : Promise.resolve(null),
      ]);
      const found = tieOf(seasonFixtures, f.id, {
        continental,
        stageLegs: f.stage?.legs ?? null,
        competitionCode,
      });
      if (found !== null) {
        knockout = {
          // An editor's stage is the round's name; the feed's round would be a
          // second, often different one ("Round of 128", T-2191, D-480).
          round: f.stage?.source === 'editor' ? f.stage.name : (f.round ?? f.stage?.name ?? null),
          round_key: found.roundKey,
          legs_expected: found.legs,
          tie: found.tie,
        };
      }
    }

    // The table before kick-off lacks the results the refusing provider owes
    // from earlier matches, never this one's or a later one's (T-2198, D-534).
    if (table !== null) {
      const now = new Date();
      const kickoff = new Date(f.kickoffAt);
      const { owed } = await this.refusal([f.season.id], kickoff < now ? kickoff : now);
      if (owed.has(f.season.id)) table = behind(table);
    }

    return {
      fixture_id: f.id,
      competition: { id: f.competition.id, name: f.competition.name, kind: f.competition.kind },
      season: f.season,
      stage: f.stage === null ? null : { name: f.stage.name, kind: f.stage.kind },
      round: f.round,
      group_name: f.groupName,
      table,
      knockout,
    };
  }
}

/**
 * Whether the competition page shows a knockout bracket (T-630): the
 * continental cups, whose rounds after the league stage are the UEFA ones.
 */
export function playsKnockoutBracket(competition: {
  kind: CompetitionPage['competition']['kind'];
  scope: CompetitionPage['competition']['scope'];
}): boolean {
  return competition.kind === 'cup' && competition.scope === 'continental';
}

/** One row of the suggestions query: a competition, its season, and one of its teams (or none). */
export interface SuggestionRow {
  id: string;
  name: string;
  short_name: string | null;
  scope: CompetitionSummary['scope'];
  country_id: string | null;
  display_order: number | null;
  season_id: string | null;
  season_label: string | null;
  team_id: string | null;
  team_name: string | null;
  team_short_name: string | null;
  team_code: string | null;
  team_kind: TeamSummary['kind'] | null;
  team_country_id: string | null;
  /** Stage kinds the team played in that season; a `null` element for a fixture with no stage. */
  stage_kinds: (string | null)[] | null;
  followers: number | null;
}

/** A record counted from incidents is `limited` while any of its matches' events fall short (T-1579). */
function wholeOnlyIfEventsStored<T>(module: Covered<T[]>, eventsShort: number): Covered<T[]> {
  return module.coverage === 'available' && eventsShort > 0
    ? { ...module, coverage: 'limited' }
    : module;
}

/**
 * The team page as of `now` (T-2065, D-503): what the request's clock
 * decides, derived after the read cache so a kept page never freezes it
 * (rule 4).
 * - Freshness: a match still scheduled long after its kick-off says so
 *   (T-1710, D-343).
 * - A cancelled, abandoned or awarded match already past is neither ahead
 *   nor a result (T-1578): left in, it stood as the club's next match, with
 *   a kick-off in the past, ahead of the real one.
 * - The next match is one that will be played or is being played: a
 *   postponed one has no date to be next on, and one still scheduled long
 *   after its kick-off is not to come (T-1710, D-343) -- it stays on the
 *   list, labelled, and the card names the match after it.
 */
export function teamPageAt(
  page: TeamPage,
  now: Date,
  refusedSince: Date | null = null,
  owed: ReadonlySet<string> = new Set(),
): TeamPage {
  const at = <F extends { status: string; kickoff_at: string }>(f: F) => ({
    ...f,
    freshness: listFreshnessOf(f.status, f.kickoff_at, now, refusedSince),
  });
  const results = page.results.map(at);
  const upcoming = page.fixtures
    .filter((f) => !(VOID_STATUSES.has(f.status) && Date.parse(f.kickoff_at) < now.getTime()))
    .map(at)
    // Counted from the table, so behind when the table is (T-2426).
    .map((f) =>
      f.opponent_level !== undefined && owed.has(f.season.id)
        ? { ...f, opponent_level: { ...f.opponent_level, ...behind(f.opponent_level) } }
        : f,
    );
  const next =
    upcoming.find((f) => PLAYABLE_STATUSES.has(f.status) && f.freshness !== 'awaiting_update') ??
    null;
  return {
    ...page,
    next_match: next,
    previous_match: results[0] ?? null,
    fixtures: upcoming,
    results,
    competitions: page.competitions.map((c) =>
      owed.has(c.season.id) ? { ...c, context: behind(c.context) } : c,
    ),
  };
}

/**
 * The competition page as of `now` (T-2065, D-503): the listed matches'
 * freshness (T-1710, D-343), derived after the read cache (rule 4).
 */
export function competitionPageAt(
  page: CompetitionPage,
  now: Date,
  refusedSince: Date | null = null,
  owed: ReadonlySet<string> = new Set(),
): CompetitionPage {
  const late = owed.has(page.season.id);
  const at = <T>(table: Covered<T>): Covered<T> => (late ? behind(table) : table);
  return {
    ...page,
    table: at(page.table),
    group_tables: page.group_tables === null ? null : at(page.group_tables),
    conference_tables: page.conference_tables === null ? null : at(page.conference_tables),
    fixtures: page.fixtures.map((f) => ({
      ...f,
      freshness: listFreshnessOf(f.status, f.kickoff_at, now, refusedSince),
    })),
  };
}

/**
 * A table that waits for results the refusing provider owes (T-2198, D-534):
 * its rows and `last_updated_at` as stored, its coverage `delayed`. One the
 * provider never supplied stays `not_supplied`.
 */
export function behind<T>(table: Covered<T>): Covered<T> {
  return table.coverage === 'not_supplied' ? table : { ...table, coverage: 'delayed' };
}

/** Matches that will not be played to a result (T-1578). */
const VOID_STATUSES: ReadonlySet<string> = new Set(['cancelled', 'abandoned', 'awarded']);
/** Matches that will be, or are being, played (T-1578). */
const PLAYABLE_STATUSES: ReadonlySet<string> = new Set(['scheduled', 'live', 'suspended']);

/** Stage kinds of a competition's main phase; qualifying rounds and play-offs are not. */
const MAIN_PHASE_KINDS: ReadonlySet<string> = new Set(['league', 'group', 'knockout']);

/**
 * The teams of a season that play its main phase (T-622): when the season
 * holds a league, group or knockout stage, the teams with a fixture in one;
 * else (a league whose fixtures carry no stage) the teams with a fixture
 * outside any stage. Qualifying rounds and play-offs never count on their
 * own: a club knocked out in the qualifiers is not suggested, and a season
 * still in its qualifiers suggests no one yet. Knockout play-offs after a
 * league stage lose no one, since their teams played that stage.
 */
export function mainPhaseTeams<T extends { stage_kinds: readonly (string | null)[] }>(
  teams: readonly T[],
): T[] {
  const main = (t: T): boolean => t.stage_kinds.some((k) => k !== null && MAIN_PHASE_KINDS.has(k));
  if (teams.some(main)) return teams.filter(main);
  return teams.filter((t) => t.stage_kinds.includes(null));
}

interface Candidate {
  team: SuggestedTeam;
  stage_kinds: readonly (string | null)[];
  position: number;
}

/**
 * Pure, so the suggestion rule is one function (T-622): competitions in their
 * scores-page order (a stated `display_order` first, then by name), each with
 * at most `limit` of the teams that play its main phase (`mainPhaseTeams`),
 * most followed first, then by table position (`positions`, keyed
 * `season:team`; a team with none after those with one), then by name.
 */
export function groupSuggestions(
  rows: readonly SuggestionRow[],
  limit: number,
  positions: ReadonlyMap<string, number> = new Map(),
): SuggestedCompetition[] {
  const byCompetition = new Map<string, { row: SuggestionRow; teams: Candidate[] }>();
  for (const row of rows) {
    let entry = byCompetition.get(row.id);
    if (entry === undefined) {
      entry = { row, teams: [] };
      byCompetition.set(row.id, entry);
    }
    if (row.team_id !== null && row.team_name !== null && row.team_kind !== null) {
      entry.teams.push({
        team: {
          id: row.team_id,
          name: row.team_name,
          short_name: row.team_short_name,
          code: row.team_code,
          kind: row.team_kind,
          country_id: row.team_country_id,
          followers: row.followers ?? 0,
        },
        stage_kinds: row.stage_kinds ?? [null],
        position: positions.get(`${row.season_id}:${row.team_id}`) ?? Number.MAX_SAFE_INTEGER,
      });
    }
  }
  const byName = (a: string, b: string): number => a.localeCompare(b, 'en');
  return [...byCompetition.values()]
    .sort(
      (a, b) =>
        (a.row.display_order ?? Number.MAX_SAFE_INTEGER) -
          (b.row.display_order ?? Number.MAX_SAFE_INTEGER) || byName(a.row.name, b.row.name),
    )
    .map(({ row, teams }) => ({
      competition: {
        id: row.id,
        name: row.name,
        short_name: row.short_name,
        scope: row.scope,
        country_id: row.country_id,
      },
      season:
        row.season_id !== null && row.season_label !== null
          ? { id: row.season_id, label: row.season_label }
          : null,
      teams: mainPhaseTeams(teams)
        .sort(
          (a, b) =>
            b.team.followers - a.team.followers ||
            a.position - b.position ||
            byName(a.team.name, b.team.name),
        )
        .slice(0, limit)
        .map((c) => c.team),
    }));
}

/** A season still running: the current one, or one whose last day has not passed. */
export function seasonIsOpen(season: SeasonSummary, now: Date): boolean {
  return season.is_current || season.end_date >= now.toISOString().slice(0, 10);
}

/** Pure, so the selector rule is one function: requested, else current, else newest. */
export function pickSeason(
  seasons: readonly SeasonSummary[],
  requested: string | null,
): SeasonSummary | undefined {
  if (requested !== null) return seasons.find((s) => s.id === requested);
  return seasons.find((s) => s.is_current) ?? seasons[0];
}

/**
 * The team's slice of a table: its row and up to `CONTEXT_RADIUS` neighbours
 * either side, under the table's own coverage. A table without the team
 * (a cup, or nothing played) carries no data.
 */
export function tableContext(table: Covered<TableRow[]>, teamId: string): Covered<TableContext> {
  const rows = table.data ?? [];
  const index = rows.findIndex((r) => r.team.id === teamId);
  if (index < 0) {
    return {
      coverage: table.coverage === 'delayed' ? 'delayed' : 'not_supplied',
      last_updated_at: table.last_updated_at,
      data: null,
    };
  }
  const row = rows[index]!;
  return {
    coverage: table.coverage,
    last_updated_at: table.last_updated_at,
    data: {
      position: row.position,
      total: rows.length,
      points: row.points,
      rows: rows.slice(Math.max(0, index - CONTEXT_RADIUS), index + CONTEXT_RADIUS + 1),
    },
  };
}

/**
 * Whether a competition's season has a table (T-1764, D-379), by the
 * competition page's own rules (`hasTable` and `tableMissing` in the web's
 * `lib/competition-overview.ts`): a league always does; a season with a
 * group stage has its group tables; anything else has one when its table
 * holds rows. A continental cup's knockout rounds follow a league phase or
 * groups (T-1763, D-378's D13), so one without either in our records lacks
 * data -- its context says "not supplied" -- rather than having no table.
 * False only for a cup played in knockout rounds alone, whose format has no
 * table (code review, 2026-11-07: group tables and a missing league phase
 * were both read as "knockout").
 */
export function hasTable(
  season: {
    kind: TeamPage['competitions'][number]['competition']['kind'];
    scope: TeamPage['competitions'][number]['competition']['scope'];
    groupStage: boolean;
  },
  table: Covered<TableRow[]>,
): boolean {
  if (season.kind === 'league' || season.groupStage) return true;
  if ((table.data ?? []).length > 0) return true;
  return playsKnockoutBracket(season);
}

/**
 * The team page's manager (T-944, D-119): the coach named on the most recent
 * stored line-up, `available` as a fact about that match; `not_supplied` when
 * that line-up names none or the team has no line-up at all -- never an
 * older coach carried forward, and never a spell's guess.
 */
export function managerOf(
  lineup: {
    fixture: { id: string; kickoff_at: string };
    coach: { id: string; name: string } | null;
    updatedAt: string;
  } | null,
): TeamManager {
  if (lineup === null) {
    return {
      coach: { coverage: 'not_supplied', last_updated_at: null, data: null },
      lineup_fixture: null,
    };
  }
  return {
    coach:
      lineup.coach === null
        ? { coverage: 'not_supplied', last_updated_at: lineup.updatedAt, data: null }
        : { coverage: 'available', last_updated_at: lineup.updatedAt, data: lineup.coach },
    lineup_fixture: lineup.fixture,
  };
}

/**
 * A country with its flag from our own origin (T-1611, D-282), as the media
 * index found it; no country stays none.
 */
function withFlag(country: CountryRef | null, media: MediaIndex): CountryRef | null {
  return country === null ? null : { ...country, flag: media.flag(country.id) };
}

interface DirectoryRow {
  id: string;
  name: string;
  short_name: string | null;
  scope: CompetitionDirectoryEntry['scope'];
  kind: CompetitionDirectoryEntry['kind'];
  country_id: string | null;
  country_name: string | null;
  country_code: string | null;
  season_label: string | null;
  stated_order: number | null;
  next_kickoff_at: Date | null;
}

/**
 * The language subtag a stated order is kept under (D-207): `en-GB` reads
 * the `en` order; `null` (no locale, or none that parses) reads the default.
 */
export function orderSubtag(locale: string | null): string | null {
  if (locale === null) return null;
  const language = locale.split('-')[0]?.toLowerCase() ?? '';
  return /^[a-z]{2,3}$/.test(language) ? language : null;
}

/**
 * The directory in the product's order (T-1433), the scores page's rule
 * (T-504, D-207): a stated place first, lowest first; then the unplaced
 * ones by country name (none first, as the scores page sorts an empty
 * country) and competition name. Pure, so the order is one function.
 */
export function directoryOrder(
  entries: readonly CompetitionDirectoryEntry[],
): CompetitionDirectoryEntry[] {
  const stated = (a: number | null, b: number | null): number =>
    a === b ? 0 : a === null ? 1 : b === null ? -1 : a - b;
  return [...entries].sort(
    (a, b) =>
      stated(a.order, b.order) ||
      (a.country?.name ?? '').localeCompare(b.country?.name ?? '') ||
      a.name.localeCompare(b.name) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
