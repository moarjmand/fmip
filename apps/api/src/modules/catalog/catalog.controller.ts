import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import type {
  ApiError,
  CompetitionContext,
  CompetitionDirectoryResponse,
  CompetitionPage,
  CompetitionTable,
  CompetitionsResponse,
  CoachPage,
  CountriesResponse,
  FollowSuggestionsResponse,
  PlayerPage,
  PlayerProviderSeasons,
  PlayerTransfers,
  PopularTeamsResponse,
  TeamPage,
  TeamSeasonStats,
  TeamTransfers,
  TeamsResponse,
} from '@fmip/contracts';
import { LEADERS_MINUTES_MAX, TABLE_COUNTS } from '@fmip/contracts';
import { CatalogService } from './catalog.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_COMPETITION: ApiError = { error: 'not_found', message: 'No such competition.' };
const NO_TEAM: ApiError = { error: 'not_found', message: 'No such team.' };
const NO_PLAYER: ApiError = { error: 'not_found', message: 'No such player.' };
const NO_COACH: ApiError = { error: 'not_found', message: 'No such coach.' };
const NO_FIXTURE: ApiError = { error: 'not_found', message: 'No such fixture.' };
const NO_SEASON: ApiError = {
  error: 'not_found',
  message: 'No such season of this competition.',
};

/** Fastify hands a repeated parameter over as an array; the first one counts. */
/**
 * A locale tag for `?locale=` (T-303): the language the reader wants names
 * in. Anything that is not a plausible BCP 47 tag is `null` rather than 400 --
 * a locale is a preference, not an address, and a page must not fail because
 * its reader's language was spelled oddly.
 */
const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
function localeOf(value: unknown): string | null {
  const v = first(value);
  return v !== undefined && LOCALE.test(v) ? v : null;
}

/**
 * `?min_minutes=` on the competition page (T-824): a whole number of minutes
 * from 1 to `LEADERS_MINUTES_MAX`; absent or `0` is no floor. Anything else
 * is a 400 naming the field, never a floor quietly guessed.
 */
export function minMinutesOf(value: unknown): { ok: true; value: number | null } | { ok: false } {
  const v = first(value);
  if (v === undefined) return { ok: true, value: null };
  if (!/^\d{1,5}$/.test(v)) return { ok: false };
  const n = Number(v);
  if (n > LEADERS_MINUTES_MAX) return { ok: false };
  return { ok: true, value: n === 0 ? null : n };
}

function first(value: unknown): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('countries')
  async countries(): Promise<CountriesResponse> {
    return { countries: await this.catalog.countries() };
  }

  @Get('teams')
  async teams(@Query('crests') crests: unknown): Promise<TeamsResponse> {
    return { teams: await this.catalog.teams(first(crests) === '1') };
  }

  /**
   * The clubs the news is most about, for the first run's pick step (T-2271,
   * D-564). Public. Declared before `teams/:id`.
   */
  @Get('teams/popular')
  popularTeams(@Query('locale') locale: unknown): Promise<PopularTeamsResponse> {
    return this.catalog.popularTeams(localeOf(locale));
  }

  @Get('competitions')
  async competitions(): Promise<CompetitionsResponse> {
    return { competitions: await this.catalog.competitions() };
  }

  /**
   * The competitions directory (T-1433): every active competition with its
   * country, in the product's order for `?locale=` (D-207). Public. Declared
   * before `competitions/:id`, though a static segment wins either way.
   */
  @Get('competitions/directory')
  async directory(@Query('locale') locale: unknown): Promise<CompetitionDirectoryResponse> {
    return { competitions: await this.catalog.directory(localeOf(locale)) };
  }

  /**
   * What to follow next, for a member who follows nothing (T-622). Public: it
   * names no member, only teams and how many follow them.
   */
  @Get('follow-suggestions')
  followSuggestions(): Promise<FollowSuggestionsResponse> {
    return this.catalog.followSuggestions();
  }

  /** The player page (blueprint 5.3, T-037). Public. */
  @Get('players/:id')
  async player(@Param('id') id: string, @Query('locale') locale: unknown): Promise<PlayerPage> {
    if (!UUID.test(id)) throw new NotFoundException(NO_PLAYER);
    const outcome = await this.catalog.player(id.toLowerCase(), localeOf(locale));
    if (outcome.kind === 'unknown_player') throw new NotFoundException(NO_PLAYER);
    return outcome.page;
  }

  /**
   * A player's season totals and career as the provider counts them, apart
   * from our own record (T-1431, D-223). Public.
   */
  @Get('players/:id/provider-seasons')
  async playerProviderSeasons(@Param('id') id: string): Promise<PlayerProviderSeasons> {
    if (!UUID.test(id)) throw new NotFoundException(NO_PLAYER);
    const found = await this.catalog.playerProviderSeasons(id.toLowerCase());
    if (found === null) throw new NotFoundException(NO_PLAYER);
    return found;
  }

  /**
   * A team's statistics for one season of one competition as the provider
   * counts them (T-1437, D-228); `?season=` picks a season the team played in.
   * Public.
   */
  @Get('teams/:id/season-stats')
  async teamSeasonStats(
    @Param('id') id: string,
    @Query('season') season: unknown,
  ): Promise<TeamSeasonStats> {
    if (!UUID.test(id)) throw new NotFoundException(NO_TEAM);
    const found = await this.catalog.teamSeasonStats(
      id.toLowerCase(),
      typeof season === 'string' ? season : null,
    );
    if (found === null) throw new NotFoundException(NO_TEAM);
    return found;
  }

  /** The coach page (T-1439, D-230). Public. */
  @Get('coaches/:id')
  async coach(@Param('id') id: string, @Query('locale') locale: unknown): Promise<CoachPage> {
    if (!UUID.test(id)) throw new NotFoundException(NO_COACH);
    const found = await this.catalog.coach(id.toLowerCase(), localeOf(locale));
    if (found === null) throw new NotFoundException(NO_COACH);
    return found;
  }

  /** A player's transfers as the provider lists them (T-1440, D-231). Public. */
  @Get('players/:id/transfers')
  async playerTransfers(
    @Param('id') id: string,
    @Query('locale') locale: unknown,
  ): Promise<PlayerTransfers> {
    if (!UUID.test(id)) throw new NotFoundException(NO_PLAYER);
    const found = await this.catalog.playerTransfers(id.toLowerCase(), localeOf(locale));
    if (found === null) throw new NotFoundException(NO_PLAYER);
    return found;
  }

  /** A club's arrivals and departures as the provider lists them (T-1440, D-231). Public. */
  @Get('teams/:id/transfers')
  async teamTransfers(
    @Param('id') id: string,
    @Query('locale') locale: unknown,
  ): Promise<TeamTransfers> {
    if (!UUID.test(id)) throw new NotFoundException(NO_TEAM);
    const found = await this.catalog.teamTransfers(id.toLowerCase(), localeOf(locale));
    if (found === null) throw new NotFoundException(NO_TEAM);
    return found;
  }

  /** The team page (blueprint 5.2, T-036). Public. */
  @Get('teams/:id')
  async team(@Param('id') id: string, @Query('locale') locale: unknown): Promise<TeamPage> {
    if (!UUID.test(id)) throw new NotFoundException(NO_TEAM);
    const outcome = await this.catalog.team(id.toLowerCase(), localeOf(locale));
    if (outcome.kind === 'unknown_team') throw new NotFoundException(NO_TEAM);
    return outcome.page;
  }

  /**
   * The match centre's competition context (blueprint 4.2, T-840): the
   * table or group before kick-off, or the knockout tie. Public.
   */
  @Get('fixtures/:id/competition-context')
  async competitionContext(@Param('id') id: string): Promise<CompetitionContext> {
    if (!UUID.test(id)) throw new NotFoundException(NO_FIXTURE);
    const context = await this.catalog.competitionContext(id.toLowerCase());
    if (context === null) throw new NotFoundException(NO_FIXTURE);
    return context;
  }

  /**
   * The league table alone (T-1460), for the homepage. Public. `?season=` as the
   * page; `?counts=home`, `away` or `form` (T-2420) counts those matches only,
   * and the answer says which it counted.
   */
  @Get('competitions/:id/table')
  async competitionTable(
    @Param('id') id: string,
    @Query('season') season: unknown,
    @Query('locale') locale: unknown,
    @Query('counts') counts?: unknown,
  ): Promise<CompetitionTable> {
    if (!UUID.test(id)) throw new NotFoundException(NO_COMPETITION);
    const wanted = first(season);
    if (wanted !== undefined && !UUID.test(wanted)) throw new NotFoundException(NO_SEASON);
    const outcome = await this.catalog.competitionTable(
      id.toLowerCase(),
      wanted?.toLowerCase() ?? null,
      localeOf(locale),
      TABLE_COUNTS.find((known) => known === first(counts)) ?? 'all',
    );
    switch (outcome.kind) {
      case 'ok':
        return outcome.table;
      case 'unknown_competition':
        throw new NotFoundException(NO_COMPETITION);
      case 'unknown_season':
      case 'no_seasons':
        throw new NotFoundException(NO_SEASON);
    }
  }

  /** The competition page (blueprint 5.1, T-035). Public. `?season=` selects a season. */
  @Get('competitions/:id')
  async competition(
    @Param('id') id: string,
    @Query('season') season: unknown,
    @Query('locale') locale: unknown,
    @Query('min_minutes') minMinutes: unknown,
  ): Promise<CompetitionPage> {
    if (!UUID.test(id)) throw new NotFoundException(NO_COMPETITION);
    const wanted = first(season);
    if (wanted !== undefined && !UUID.test(wanted)) throw new NotFoundException(NO_SEASON);
    const floor = minMinutesOf(minMinutes);
    if (!floor.ok) {
      throw new BadRequestException({
        error: 'validation',
        message: 'The request is not valid.',
        fields: { min_minutes: `A whole number of minutes from 0 to ${LEADERS_MINUTES_MAX}.` },
      } satisfies ApiError);
    }
    const outcome = await this.catalog.competition(
      id.toLowerCase(),
      wanted?.toLowerCase() ?? null,
      localeOf(locale),
      floor.value,
    );
    switch (outcome.kind) {
      case 'ok':
        return outcome.page;
      case 'unknown_competition':
        throw new NotFoundException(NO_COMPETITION);
      case 'unknown_season':
      case 'no_seasons':
        throw new NotFoundException(NO_SEASON);
    }
  }
}
