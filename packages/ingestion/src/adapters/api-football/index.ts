/**
 * API-Football adapter (T-021): api-sports.io v3, written against the free
 * plan (100 requests/day, 10/minute, seasons limited to the plan's window).
 *
 * The adapter never reaches the network itself: it asks the injected
 * `Transport`, so the contract check replays recordings and the bake-off
 * counts requests. Every call returns an `AdapterResult`; nothing throws.
 * Provider field names stay in `map.ts`.
 */

import type {
  NormalisedAbsence,
  NormalisedCareerEntry,
  NormalisedCoach,
  NormalisedFixture,
  NormalisedFixtureDetail,
  NormalisedLineup,
  NormalisedLiveFixture,
  NormalisedPersonProfile,
  NormalisedPlayerSeasonLine,
  NormalisedSeasonCoverage,
  NormalisedSquadPlayer,
  NormalisedStanding,
  NormalisedTeamSeasonStats,
  NormalisedTeamFacts,
  NormalisedVenueFacts,
  NormalisedTransfer,
} from '../../normalised';
import type {
  AdapterConfig,
  AdapterError,
  AdapterFactory,
  AdapterManifest,
  AdapterResult,
  FixtureQuery,
  LiveQuery,
  ProviderAdapter,
  QuotaSignal,
  StandingsQuery,
  Transport,
  TransportResponse,
} from '../_contract';
import {
  COACH_ID_PREFIX,
  isRecord,
  liveExtras,
  mapFixture,
  mapIncidents,
  mapLineup,
  mapPeriods,
  mapPersonProfile,
  mapStandings,
  mapAvailability,
  mapPlayerStatistics,
  mapSeasonAvailability,
  mapSeasonCoverage,
  mapSquad,
  mapStatistics,
  seasonYear,
} from './map';
import { mapTeamFacts, mapVenue } from './club-facts';
import { mapCoaches } from './coaches';
import { mapPlayerCareer, mapPlayerSeason } from './player-seasons';
import { mapTeamSeasonStats } from './team-statistics';
import { mapTransfers } from './transfers';

export const API_FOOTBALL_BASE_URL = 'https://v3.football.api-sports.io';

export const API_FOOTBALL_MANIFEST: AdapterManifest = {
  provider: 'api_football',
  displayName: 'API-Football (api-sports.io)',
  criticalPath: true,
  licence: {
    kind: 'licensed_api',
    termsUrl: 'https://www.api-football.com/terms',
    // Bought on 2026-09-21 (D-076). The per-minute ceiling is not stated with
    // the plan, so it is not claimed here.
    tier: 'pro',
  },
  degradable: false,
  quota: { requestsPerDay: 7500, requestsPerMinute: null },
};

type Envelope = { response: unknown[]; errors: Record<string, string> };

/**
 * API-Football answers 200 to almost everything and reports problems in
 * `errors` (an object when there are any, an empty array when not). This
 * turns the envelope into either the `response` array or an `AdapterError`.
 */
/** The pauses before asking again after a per-minute refusal (T-1473). */
export const RATE_LIMIT_RETRY_MS: readonly number[] = [2_000, 5_000];

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The provider's per-minute limit, as opposed to the day's quota (`requests`),
 * which another ask today cannot cure. API-Football says it in the envelope
 * of a 200 answer (seen on production, 2026-10-20 to 22).
 */
function isRateLimit(error: AdapterError): boolean {
  // The envelope's own word only: an HTTP 429 is also how our budget
  // (`BudgetedTransport`) refuses an ask, and that refusal holds all day.
  return error.kind === 'quota' && error.message.includes('rateLimit:');
}

function envelope(
  response: TransportResponse,
): { ok: true; data: Envelope } | { ok: false; error: AdapterError } {
  if (response.status !== 200) {
    return {
      ok: false,
      error: {
        kind: response.status === 429 ? 'quota' : 'http',
        message: `HTTP ${response.status}`,
        status: response.status,
      },
    };
  }
  const body = response.body;
  // `/teams/statistics` answers with one object, not a list (T-1437): it is
  // read as a list of one, so every endpoint's `response` is a list here.
  const list = !isRecord(body)
    ? null
    : Array.isArray(body.response)
      ? body.response
      : isRecord(body.response)
        ? [body.response]
        : null;
  if (!isRecord(body) || list === null) {
    return {
      ok: false,
      error: { kind: 'malformed', message: 'body is not an API-Football envelope' },
    };
  }
  const errors = isRecord(body.errors) ? body.errors : {};
  const keys = Object.keys(errors);
  if (keys.length > 0) {
    const message = keys.map((k) => `${k}: ${String(errors[k])}`).join('; ');
    const kind: AdapterError['kind'] =
      'requests' in errors || 'rateLimit' in errors
        ? 'quota'
        : 'plan' in errors || 'access' in errors
          ? 'unsupported'
          : 'token' in errors
            ? 'http'
            : 'malformed';
    return { ok: false, error: { kind, message, status: kind === 'http' ? 401 : undefined } };
  }
  return {
    ok: true,
    data: {
      response: list,
      errors: Object.fromEntries(keys.map((k) => [k, String(errors[k])])),
    },
  };
}

/** The daily allowance API-Football reports on every answer (its documentation's "Rate limit"). */
const DAILY_LIMIT_HEADER = 'x-ratelimit-requests-limit';
const DAILY_REMAINING_HEADER = 'x-ratelimit-requests-remaining';

/**
 * What one API-Football answer says about the plan's day (T-1997). The day's
 * refusal is a 200 answer whose envelope carries a `requests` error -- "You
 * have reached the request limit for the day" -- which it answered to every
 * request on 2026-11-21 from about 10:30 to 20:27 UTC (finding
 * ops-2026-11-22-02). A clean envelope is a request served. A per-minute
 * `rateLimit`, any other error, a status other than 200 (our own budget's 429
 * among them) or a body that is not an envelope says nothing about the day.
 * The allowance is the pair of headers the provider documents for the day
 * (`x-ratelimit-requests-limit`, `-remaining`; the per-minute pair is
 * `x-ratelimit-limit` and `x-ratelimit-remaining`).
 */
export function apiFootballQuotaSignal(response: TransportResponse): QuotaSignal {
  const count = (name: string): number | null => {
    const raw = response.headers?.[name];
    if (raw === undefined || raw.trim() === '') return null;
    const value = Number(raw.trim());
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  };
  let refusedForDay: boolean | null = null;
  if (response.status === 200) {
    const body = response.body;
    if (isRecord(body) && isRecord(body.errors) && 'requests' in body.errors) {
      refusedForDay = true;
    } else if (envelope(response).ok) {
      refusedForDay = false;
    }
  }
  return {
    refusedForDay,
    dailyLimit: count(DAILY_LIMIT_HEADER),
    remainingToday: count(DAILY_REMAINING_HEADER),
  };
}

class ApiFootballAdapter implements ProviderAdapter {
  readonly manifest = API_FOOTBALL_MANIFEST;

  constructor(
    private readonly transport: Transport,
    private readonly config: AdapterConfig,
  ) {}

  private async get(path: string, params: Record<string, string>): Promise<TransportResponse> {
    const query = new URLSearchParams(params).toString();
    return this.transport.request(`${API_FOOTBALL_BASE_URL}${path}?${query}`, {
      method: 'GET',
      headers: this.config.apiKey === null ? {} : { 'x-apisports-key': this.config.apiKey },
    });
  }

  /**
   * One request → envelope, with transport failures turned into a result. A
   * per-minute refusal is asked again after a pause (T-1473): it says "not
   * this second", not "not today", and a job that bursts -- standings asks
   * every competition within three seconds -- otherwise loses its table for
   * an hour.
   */
  private async call(
    path: string,
    params: Record<string, string>,
  ): Promise<
    { ok: true; data: Envelope; receivedAt: string } | { ok: false; error: AdapterError }
  > {
    for (let attempt = 0; ; attempt += 1) {
      const result = await this.callOnce(path, params);
      const delay = RATE_LIMIT_RETRY_MS[attempt];
      if (result.ok || delay === undefined || !isRateLimit(result.error)) return result;
      await pause(delay);
    }
  }

  private async callOnce(
    path: string,
    params: Record<string, string>,
  ): Promise<
    { ok: true; data: Envelope; receivedAt: string } | { ok: false; error: AdapterError }
  > {
    let response: TransportResponse;
    try {
      response = await this.get(path, params);
    } catch (error: unknown) {
      return {
        ok: false,
        error: {
          kind: 'transport',
          message: error instanceof Error ? error.message : String(error),
        },
      };
    }
    const parsed = envelope(response);
    return parsed.ok ? { ...parsed, receivedAt: response.receivedAt } : parsed;
  }

  async listFixtures(query: FixtureQuery): Promise<AdapterResult<NormalisedFixture[]>> {
    const season = seasonYear(query.seasonLabel);
    if (season === null) {
      return {
        ok: false,
        error: { kind: 'unsupported', message: `cannot read a season from "${query.seasonLabel}"` },
        requests: 0,
      };
    }
    // One request either way; without the dates it is the whole season (T-505).
    const result = await this.call('/fixtures', {
      league: query.competitionExternalId,
      season: String(season),
      ...(query.wholeSeason === true ? {} : { from: query.from, to: query.to }),
    });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    const data = result.data.response
      .map((item) => mapFixture(item, result.receivedAt))
      .filter((f): f is NormalisedFixture => f !== null);
    return { ok: true, data, requests: 1, fetchedAt: result.receivedAt };
  }

  /**
   * The free plan refuses `/fixtures?ids=` ("Free plans do not have access to
   * the Ids parameter", recorded in the first attempt), so live state comes
   * from `live=all`: every match in play right now, one request, filtered to
   * the ids asked for. An empty id list means "everything live", which is how
   * the bake-off finds matches to follow. A fixture not in play is absent.
   */
  async getLive(query: LiveQuery): Promise<AdapterResult<NormalisedLiveFixture[]>> {
    const wanted = new Set(query.fixtureExternalIds);
    const result = await this.call('/fixtures', { live: 'all' });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    const data: NormalisedLiveFixture[] = [];
    for (const item of result.data.response) {
      const fixture = mapFixture(item, result.receivedAt);
      if (fixture !== null && (wanted.size === 0 || wanted.has(fixture.externalId))) {
        // The live list carries each match's events and its phase, so the
        // minute-by-minute job learns a scorer or a red card without a
        // detail request (T-830).
        data.push({ ...fixture, ...liveExtras(item, fixture) });
      }
    }
    return { ok: true, data, requests: 1, fetchedAt: result.receivedAt };
  }

  /**
   * `/fixtures?id=` carries the fixture, its lineups, events, statistics and
   * per-player statistics in one response, so lineup and detail cost one
   * request each and home/away are matched by team id, not array order.
   */
  private async fixtureById(
    fixtureExternalId: string,
  ): Promise<
    | { ok: true; item: Record<string, unknown>; fixture: NormalisedFixture; receivedAt: string }
    | { ok: false; error: AdapterError }
  > {
    const result = await this.call('/fixtures', { id: fixtureExternalId });
    if (!result.ok) return result;
    const item = result.data.response[0];
    if (!isRecord(item)) {
      return {
        ok: false,
        error: { kind: 'malformed', message: `no fixture ${fixtureExternalId} in response` },
      };
    }
    const fixture = mapFixture(item, result.receivedAt);
    if (fixture === null) {
      return {
        ok: false,
        error: {
          kind: 'malformed',
          message: `fixture ${fixtureExternalId} is missing required fields`,
        },
      };
    }
    return { ok: true, item, fixture, receivedAt: result.receivedAt };
  }

  async getLineup(fixtureExternalId: string): Promise<AdapterResult<NormalisedLineup>> {
    const result = await this.fixtureById(fixtureExternalId);
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    const lineup = mapLineup(
      result.item.lineups,
      result.item.players,
      result.fixture.externalId,
      result.fixture.home.externalId,
      result.fixture.away.externalId,
    );
    if (lineup === null) {
      return {
        ok: false,
        error: {
          kind: 'unsupported',
          message: `no lineup for fixture ${fixtureExternalId}`,
          // The fixture came back; its line-up is not announced yet (T-1376).
          unpublished: true,
        },
        requests: 1,
      };
    }
    return { ok: true, data: lineup, requests: 1, fetchedAt: result.receivedAt };
  }

  async getStandings(query: StandingsQuery): Promise<AdapterResult<NormalisedStanding[]>> {
    const season = seasonYear(query.seasonLabel);
    if (season === null) {
      return {
        ok: false,
        error: { kind: 'unsupported', message: `cannot read a season from "${query.seasonLabel}"` },
        requests: 0,
      };
    }
    const result = await this.call('/standings', {
      league: query.competitionExternalId,
      season: String(season),
    });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapStandings(result.data.response, result.receivedAt),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }

  async getFixtureDetail(
    fixtureExternalId: string,
  ): Promise<AdapterResult<NormalisedFixtureDetail>> {
    const result = await this.fixtureById(fixtureExternalId);
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    const { item, fixture } = result;
    const homeId = fixture.home.externalId;
    const detail: NormalisedFixtureDetail = {
      fixture,
      incidents: mapIncidents(item.events, fixture.externalId, homeId),
      lineup: mapLineup(
        item.lineups,
        item.players,
        fixture.externalId,
        homeId,
        fixture.away.externalId,
      ),
      statistics: mapStatistics(item.statistics, homeId),
      playerStatistics: mapPlayerStatistics(item.players, homeId, fixture.away.externalId),
      periods: mapPeriods(isRecord(item.fixture) ? item.fixture.periods : null),
    };
    return { ok: true, data: detail, requests: 1, fetchedAt: result.receivedAt };
  }

  async getAvailability(fixtureExternalId: string): Promise<AdapterResult<NormalisedAbsence[]>> {
    const result = await this.call('/injuries', { fixture: fixtureExternalId });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapAvailability(result.data.response, fixtureExternalId),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }

  /**
   * `/injuries?league=&season=`: every absence the provider listed for every
   * match of one competition's season, one request and not paged (T-1650,
   * D-306). Read for the training store's history only, never shown.
   */
  async getSeasonAbsences(query: StandingsQuery): Promise<AdapterResult<NormalisedAbsence[]>> {
    const season = seasonYear(query.seasonLabel);
    if (season === null) {
      return {
        ok: false,
        error: { kind: 'unsupported', message: `cannot read a season from "${query.seasonLabel}"` },
        requests: 0,
      };
    }
    const result = await this.call('/injuries', {
      league: query.competitionExternalId,
      season: String(season),
    });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapSeasonAvailability(result.data.response),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }

  /**
   * `/leagues?id=&season=`: what the provider covers for this league's season,
   * one request (T-1364). Only whether it reports absences is read.
   */
  async getSeasonCoverage(query: StandingsQuery): Promise<AdapterResult<NormalisedSeasonCoverage>> {
    const season = seasonYear(query.seasonLabel);
    if (season === null) {
      return {
        ok: false,
        error: { kind: 'unsupported', message: `cannot read a season from "${query.seasonLabel}"` },
        requests: 0,
      };
    }
    const result = await this.call('/leagues', {
      id: query.competitionExternalId,
      season: String(season),
    });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapSeasonCoverage(result.data.response, query.competitionExternalId, season),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }

  /** `/players/squads?team=`: the club's current squad, with numbers and positions, one request (T-1324, T-1428). */
  async getSquad(teamExternalId: string): Promise<AdapterResult<NormalisedSquadPlayer[]>> {
    const result = await this.call('/players/squads', { team: teamExternalId });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapSquad(result.data.response, teamExternalId),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }

  /**
   * `/players/profiles?player=`: a player's given and family names, birth
   * date, nationality and height, one request and no season (T-1398,
   * T-1428). `null` data when the provider has no entry for the id.
   */
  async getPersonProfile(
    personExternalId: string,
  ): Promise<AdapterResult<NormalisedPersonProfile | null>> {
    // A coach's number names another man's player profile (D-230): never sent
    // (T-1474), whichever job asks.
    if (personExternalId.startsWith(COACH_ID_PREFIX)) {
      return {
        ok: false,
        error: {
          kind: 'unsupported',
          message: `${personExternalId} is a coach; no player profile`,
        },
        requests: 0,
      };
    }
    const result = await this.call('/players/profiles', { player: personExternalId });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapPersonProfile(result.data.response, personExternalId),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }

  /**
   * `/players?id=&season=`: a player's totals for one season in every
   * competition the provider covers, one request (T-1431, D-223). Asked by
   * player id, the answer is one page.
   */
  async getPlayerSeason(
    personExternalId: string,
    seasonLabel: string,
  ): Promise<AdapterResult<NormalisedPlayerSeasonLine[]>> {
    const season = seasonYear(seasonLabel);
    if (season === null) {
      return {
        ok: false,
        error: { kind: 'unsupported', message: `cannot read a season from "${seasonLabel}"` },
        requests: 0,
      };
    }
    const result = await this.call('/players', { id: personExternalId, season: String(season) });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapPlayerSeason(result.data.response, personExternalId, season),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }

  /** `/players/teams?player=`: every team a player has played for, by season, one request (T-1431). */
  async getPlayerCareer(personExternalId: string): Promise<AdapterResult<NormalisedCareerEntry[]>> {
    const result = await this.call('/players/teams', { player: personExternalId });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapPlayerCareer(result.data.response),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }

  /**
   * `/teams/statistics?league=&season=&team=`: a team's season in one
   * competition, one request (T-1437, D-228).
   */
  async getTeamSeasonStats(
    competitionExternalId: string,
    seasonLabel: string,
    teamExternalId: string,
  ): Promise<AdapterResult<NormalisedTeamSeasonStats | null>> {
    const season = seasonYear(seasonLabel);
    if (season === null) {
      return {
        ok: false,
        error: { kind: 'unsupported', message: `cannot read a season from "${seasonLabel}"` },
        requests: 0,
      };
    }
    const result = await this.call('/teams/statistics', {
      league: competitionExternalId,
      season: String(season),
      team: teamExternalId,
    });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapTeamSeasonStats(result.data.response, {
        competitionExternalId,
        teamExternalId,
        seasonYear: season,
      }),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }

  /**
   * `/teams?league=&season=`: every team of the season with its founding
   * year and home ground, one request (T-1438, D-229). One page: the
   * provider does not page this answer.
   */
  async getSeasonTeams(query: StandingsQuery): Promise<AdapterResult<NormalisedTeamFacts[]>> {
    const season = seasonYear(query.seasonLabel);
    if (season === null) {
      return {
        ok: false,
        error: { kind: 'unsupported', message: `cannot read a season from "${query.seasonLabel}"` },
        requests: 0,
      };
    }
    const result = await this.call('/teams', {
      league: query.competitionExternalId,
      season: String(season),
    });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapTeamFacts(result.data.response),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }

  /** `/venues?id=`: one ground's capacity, address, surface and picture, one request (T-1438). */
  async getVenue(venueExternalId: string): Promise<AdapterResult<NormalisedVenueFacts | null>> {
    const result = await this.call('/venues', { id: venueExternalId });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapVenue(result.data.response, venueExternalId),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }

  /**
   * `/coachs?team=`: every coach the provider lists for a team, each with his
   * career, one request (T-1439, D-230). The endpoint is not paged.
   */
  async getTeamCoaches(teamExternalId: string): Promise<AdapterResult<NormalisedCoach[]>> {
    const result = await this.call('/coachs', { team: teamExternalId });
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapCoaches(result.data.response),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }

  /** `/transfers?team=`: every move into or out of one club the provider lists, one request (T-1440, D-231). */
  async getTeamTransfers(teamExternalId: string): Promise<AdapterResult<NormalisedTransfer[]>> {
    return this.transfers({ team: teamExternalId });
  }

  /** `/transfers?player=`: every move of one player the provider lists, one request (T-1440). */
  async getPlayerTransfers(personExternalId: string): Promise<AdapterResult<NormalisedTransfer[]>> {
    return this.transfers({ player: personExternalId });
  }

  private async transfers(
    params: Record<string, string>,
  ): Promise<AdapterResult<NormalisedTransfer[]>> {
    const result = await this.call('/transfers', params);
    if (!result.ok) return { ok: false, error: result.error, requests: 1 };
    return {
      ok: true,
      data: mapTransfers(result.data.response),
      requests: 1,
      fetchedAt: result.receivedAt,
    };
  }
}

export const createApiFootballAdapter: AdapterFactory = (transport, config) =>
  new ApiFootballAdapter(transport, config);
