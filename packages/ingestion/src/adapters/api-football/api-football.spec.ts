import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkAdapterContract, loadScenarios } from '../../harness/contract-check';
import { validateIncident } from '../../harness/validate';
import { createApiFootballAdapter } from './index';
import {
  absenceKind,
  liveExtras,
  mapAvailability,
  mapFixture,
  imageUrl,
  mapIncidents,
  gridOf,
  kitColourOf,
  mapLineup,
  mapPlayerStatistics,
  mapSeasonCoverage,
  mapPersonProfile,
  mapSquad,
  mapStandings,
  mapStatistics,
  mapStatus,
  seasonLabel,
  seasonYear,
  roundNameOf,
  stageKindOf,
  statValue,
} from './map';

const FIXTURES_DIR = join(__dirname, '..', '_fixtures', 'api-football');

describe('API-Football adapter against its recordings', () => {
  it('passes the contract check on every recorded scenario', async () => {
    const scenarios = loadScenarios(FIXTURES_DIR);
    expect(scenarios.length).toBeGreaterThanOrEqual(5);
    const problems = await checkAdapterContract(createApiFootballAdapter, scenarios, {
      apiKey: 'test-key',
    });
    expect(problems).toEqual([]);
  });

  it('records both a served season and one the free plan refuses', () => {
    const names = loadScenarios(FIXTURES_DIR).map((s) => [s.name, s.expect.ok, s.expect.errorKind]);
    expect(names).toContainEqual(['list-fixtures-opening-weekend', true, undefined]);
    expect(names).toContainEqual(['list-fixtures-season-not-on-plan', false, 'unsupported']);
  });

  /**
   * T-1376. Before a line-up is announced, `/fixtures?id=` answers with the
   * fixture and an empty `lineups`. That is the recorded line-up answer with
   * its line-ups taken out, so no hand-written recording is needed.
   */
  it('tells a line-up not announced yet from a refusal', async () => {
    const recorded = loadScenarios(FIXTURES_DIR).find((s) => s.name === 'lineup-burnley-man-city');
    const body = structuredClone(recorded?.requests[0]?.body) as {
      response: { lineups: unknown[] }[];
    };
    for (const element of body.response) element.lineups = [];
    const answering = (answer: unknown) =>
      createApiFootballAdapter(
        {
          request: async () => ({ status: 200, body: answer, receivedAt: '2026-10-10T00:00:00Z' }),
        },
        { apiKey: 'test-key' },
      );

    const waiting = await answering(body).getLineup('1035037');
    expect(!waiting.ok && waiting.error).toMatchObject({ kind: 'unsupported', unpublished: true });

    // A plan that cannot ask is unsupported too, but it is not an answer.
    const refused = await answering({
      errors: { plan: 'Free plans do not have access to this season' },
      response: [],
    }).getLineup('1035037');
    expect(!refused.ok && refused.error.kind).toBe('unsupported');
    expect(!refused.ok && refused.error.unpublished).toBeUndefined();
  });
});

describe('the whole season in one request (T-505)', () => {
  const asked: string[] = [];
  const adapter = createApiFootballAdapter(
    {
      request: async (url) => {
        asked.push(url);
        return {
          status: 200,
          body: { errors: [], response: [] },
          receivedAt: '2026-09-26T00:00:00Z',
        };
      },
    },
    { apiKey: 'test-key' },
  );

  it('leaves the dates off, so a schedule published past the recorded end is not missed', async () => {
    const query = {
      competitionExternalId: '290',
      seasonLabel: '2026/27',
      from: '2026-09-23',
      to: '2026-11-08',
    };
    await adapter.listFixtures(query);
    await adapter.listFixtures({ ...query, wholeSeason: true });
    expect(asked[0]).toContain('from=2026-09-23');
    expect(asked[1]).toMatch(/\/fixtures\?league=290&season=2026$/);
  });
});

describe('mapping rules', () => {
  it('reads seasons both ways', () => {
    expect(seasonYear('2023/24')).toBe(2023);
    expect(seasonYear('2023')).toBe(2023);
    expect(seasonYear('23/24')).toBeNull();
    expect(seasonLabel(2023)).toBe('2023/24');
    expect(seasonLabel(1999)).toBe('1999/00');
  });

  it('maps every provider status to ours and refuses unknown ones', () => {
    expect(mapStatus('NS')).toBe('scheduled');
    expect(mapStatus('HT')).toBe('live');
    expect(mapStatus('AET')).toBe('finished');
    expect(mapStatus('WO')).toBe('awarded');
    // Interrupted and suspended are a stopped match, never play (T-2022).
    expect(mapStatus('INT')).toBe('suspended');
    expect(mapStatus('SUSP')).toBe('suspended');
    expect(mapStatus('XYZ')).toBeNull();
    expect(mapStatus(undefined)).toBeNull();
  });

  it('infers the stage kind from the round text', () => {
    expect(stageKindOf('Regular Season - 3')).toBe('league');
    expect(stageKindOf('Group A - 2')).toBe('group');
    // The Champions League's one table since 2024/25, as the provider spells it.
    expect(stageKindOf('League Stage - 1')).toBe('league');
    expect(stageKindOf('3rd Qualifying Round')).toBe('qualifying');
    expect(stageKindOf('Round of 16')).toBe('knockout');
    expect(stageKindOf('Relegation Round - 1')).toBe('playoff');
    expect(stageKindOf('Something else')).toBeNull();
  });

  /**
   * T-101, against the recorded Burnley v Manchester City (2023-08-11, 0-3):
   * Haaland played 80 minutes and scored twice; Ortega sat on the bench.
   */
  it('reads each player’s numbers from the detail, and nothing for a player who never came on', () => {
    const scenario = loadScenarios(FIXTURES_DIR).find((s) => s.name === 'detail-burnley-man-city');
    const request = scenario?.requests[0];
    const raw = request?.body;
    const body = (typeof raw === 'string' ? JSON.parse(raw) : raw) as {
      response: { players: unknown }[];
    };
    const stats = mapPlayerStatistics(body.response[0]?.players, '44', '50');
    const of = (playerId: string) =>
      Object.fromEntries(
        stats.filter((s) => s.player.externalId === playerId).map((s) => [s.metric, s.value]),
      );

    expect(of('1100')).toMatchObject({
      minutes: 80,
      rating: 8.6,
      goals: 2,
      shots: 3,
      shots_on_target: 2,
      passes: 11,
      key_passes: 2,
    });
    expect(stats.find((s) => s.player.externalId === '1100')?.side).toBe('away');
    // The provider left his assists null: absent, not zero.
    expect(of('1100')).not.toHaveProperty('assists');
    // An outfield player's "conceded" is the provider's zero, not a fact.
    expect(of('1100')).not.toHaveProperty('goals_conceded');
    // The unused substitute has no rows at all.
    expect(of('25004')).toEqual({});
    expect(stats.every((s) => s.value >= 0)).toBe(true);
  });

  /** T-103: who missed Burnley v Manchester City, as the provider recorded it. */
  it('reads who will miss a match, with the provider’s reason kept beside what it amounts to', () => {
    const scenario = loadScenarios(FIXTURES_DIR).find(
      (s) => s.name === 'availability-burnley-man-city',
    );
    const raw = scenario?.requests[0]?.body;
    const body = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { response: unknown };
    expect(mapAvailability(body.response, '1035037')).toEqual([
      {
        fixtureExternalId: '1035037',
        team: {
          externalId: '44',
          name: 'Burnley',
          imageUrl: 'https://media.api-sports.io/football/teams/44.png',
        },
        player: {
          externalId: '18957',
          name: 'M. Obafemi',
          imageUrl: 'https://media.api-sports.io/football/players/18957.png',
        },
        status: 'out',
        kind: 'injury',
        reason: 'Thigh Injury',
      },
    ]);
    // An entry for another match, or with a status the provider never defined, is not ours to read.
    expect(
      mapAvailability(
        [
          {
            player: { id: 1, name: 'A', type: 'Missing Fixture' },
            team: { id: 2, name: 'B' },
            fixture: { id: 9 },
          },
          {
            player: { id: 3, name: 'C', type: 'Rested' },
            team: { id: 2, name: 'B' },
            fixture: { id: 5 },
          },
        ],
        '5',
      ),
    ).toEqual([]);
  });

  it('reads what a reason amounts to, and keeps an unknown one as other', () => {
    expect(absenceKind('Knee Injury')).toBe('injury');
    expect(absenceKind('Suspended')).toBe('suspension');
    expect(absenceKind('Red Card')).toBe('suspension');
    expect(absenceKind('Illness')).toBe('illness');
    expect(absenceKind("Coach's decision")).toBe('other');
    expect(absenceKind(null)).toBeNull();
  });

  it('parses statistic values and drops what the provider left null', () => {
    expect(statValue('55%')).toBe(55);
    expect(statValue('1.23')).toBe(1.23);
    expect(statValue(7)).toBe(7);
    expect(statValue(null)).toBeNull();
    const stats = mapStatistics(
      [
        {
          team: { id: 44 },
          statistics: [
            { type: 'Ball Possession', value: '39%' },
            { type: 'Total Shots', value: null },
            { type: 'expected_goals', value: '0.61' },
            { type: 'Shots insidebox', value: 5 },
          ],
        },
      ],
      '44',
    );
    expect(stats).toEqual([
      { side: 'home', metric: 'possession_pct', value: 39 },
      { side: 'home', metric: 'expected_goals', value: 0.61 },
    ]);
  });

  it('does not show a clock on a finished match and never invents a full-time score', () => {
    const base = {
      fixture: { id: 1, date: '2023-08-11T19:00:00+00:00', status: { short: 'FT', elapsed: 90 } },
      league: { id: 39, name: 'Premier League', season: 2023, round: 'Regular Season - 1' },
      teams: { home: { id: 44, name: 'Burnley' }, away: { id: 50, name: 'Manchester City' } },
      goals: { home: 0, away: 3 },
      score: {
        halftime: { home: 0, away: 2 },
        fulltime: { home: 0, away: 3 },
        extratime: { home: null, away: null },
        penalty: { home: null, away: null },
      },
    };
    const finished = mapFixture(base, '2026-09-10T12:00:00Z');
    expect(finished?.minute).toBeNull();
    expect(finished?.scores.fullTime).toEqual({ home: 0, away: 3 });
    expect(finished?.scores.extraTime).toBeNull();
    expect(finished?.stage).toEqual({ name: 'Regular Season', kind: 'league' });

    const scheduled = mapFixture(
      {
        ...base,
        fixture: { ...base.fixture, status: { short: 'NS', elapsed: null } },
        goals: { home: null, away: null },
        score: {},
      },
      '2026-09-10T12:00:00Z',
    );
    expect(scheduled?.status).toBe('scheduled');
    expect(scheduled?.scores.current).toBeNull();
    expect(scheduled?.scores.fullTime).toBeNull();

    expect(
      mapFixture(
        { ...base, fixture: { ...base.fixture, status: { short: '??' } } },
        '2026-09-10T12:00:00Z',
      ),
    ).toBeNull();
  });

  it('maps an interrupted match as suspended, keeping the minute it stopped at (T-2022)', () => {
    const item = (short: string, elapsed: number | null) => ({
      fixture: { id: 7, date: '2026-10-10T12:00:00+00:00', status: { short, elapsed } },
      league: { id: 140, name: 'La Liga', season: 2026, round: 'Regular Season - 8' },
      teams: {
        home: { id: 728, name: 'Rayo Vallecano' },
        away: { id: 531, name: 'Athletic Club' },
      },
      goals: { home: 0, away: 0 },
      score: { halftime: { home: null, away: null }, fulltime: { home: null, away: null } },
    });
    const interrupted = mapFixture(item('INT', 25), '2026-12-06T12:00:00Z');
    expect(interrupted?.status).toBe('suspended');
    expect(interrupted?.minute).toBe(25);
    expect(interrupted?.scores.current).toEqual({ home: 0, away: 0 });
    const suspended = mapFixture(item('SUSP', null), '2026-12-06T12:00:00Z');
    expect(suspended?.status).toBe('suspended');
    expect(suspended?.minute).toBeNull();
    // Back in play: live again, with its minute.
    expect(mapFixture(item('1H', 26), '2026-12-09T19:01:00Z')?.status).toBe('live');
  });

  it('keeps extra time and a shoot-out only for a match that reached them (T-1681)', () => {
    const item = (short: string, extratime: unknown, penalty: unknown) => ({
      fixture: { id: 1553211, date: '2026-10-30T19:30:00+00:00', status: { short, elapsed: 90 } },
      league: { id: 106, name: 'Ekstraklasa', season: 2026, round: 'Regular Season - 13' },
      teams: { home: { id: 340, name: 'Gornik Zabrze' }, away: { id: 339, name: 'Legia' } },
      goals: { home: 0, away: 0 },
      score: {
        halftime: { home: 0, away: 0 },
        fulltime: { home: 0, away: 0 },
        extratime,
        penalty,
      },
    });
    const at = '2026-10-31T12:00:00Z';
    const zeros = { home: 0, away: 0 };
    // A league match the feed gave zeros for both periods it never had.
    const league = mapFixture(item('FT', zeros, zeros), at);
    expect(league?.scores.extraTime).toBeNull();
    expect(league?.scores.penalties).toBeNull();
    expect(mapFixture(item('ABD', zeros, zeros), at)?.scores.penalties).toBeNull();
    // After extra time: its goals kept, a zero shoot-out not.
    const aet = mapFixture(item('AET', { home: 4, away: 0 }, zeros), at);
    expect(aet?.scores.extraTime).toEqual({ home: 4, away: 0 });
    expect(aet?.scores.penalties).toBeNull();
    // A shoot-out decided, and one under way (level is a running score there).
    const pen = mapFixture(item('PEN', zeros, { home: 4, away: 2 }), at);
    expect(pen?.scores.extraTime).toEqual(zeros);
    expect(pen?.scores.penalties).toEqual({ home: 4, away: 2 });
    expect(mapFixture(item('PEN', zeros, { home: 3, away: 3 }), at)?.scores.penalties).toBeNull();
    expect(mapFixture(item('P', zeros, { home: 2, away: 2 }), at)?.scores.penalties).toEqual({
      home: 2,
      away: 2,
    });
    // A bare 1-0 is the provider's winner flag (T-2011, D-481): passed on as
    // sent, the winner it carries kept; the readers print no "1-0" of it.
    expect(mapFixture(item('PEN', zeros, { home: 0, away: 1 }), at)?.scores.penalties).toEqual({
      home: 0,
      away: 1,
    });
  });

  it('drops a match a day or more ahead that the provider calls live or finished (T-1350)', () => {
    const item = (date: string, short: string) => ({
      fixture: { id: 1545957, date, status: { short, elapsed: 90 } },
      league: {
        id: 36,
        name: 'Africa Cup of Nations - Qualification',
        season: 2027,
        round: 'Group Stage - 6',
      },
      teams: { home: { id: 28, name: 'Tunisia' }, away: { id: 1503, name: 'Botswana' } },
      goals: { home: 2, away: 2 },
      score: { fulltime: { home: 2, away: 2 } },
    });
    const at = '2026-10-01T16:00:00Z';
    expect(mapFixture(item('2027-03-28T16:00:00+00:00', 'FT'), at)).toBeNull();
    expect(mapFixture(item('2027-03-28T16:00:00+00:00', '1H'), at)).toBeNull();
    // Still listed when it is merely scheduled or postponed that far ahead.
    expect(mapFixture(item('2027-03-28T16:00:00+00:00', 'NS'), at)?.status).toBe('scheduled');
    expect(mapFixture(item('2027-03-28T16:00:00+00:00', 'PST'), at)?.status).toBe('postponed');
    // A kick-off within the day (time-zone slack, an early whistle) is taken as given.
    expect(mapFixture(item('2026-10-02T10:00:00+00:00', 'FT'), at)?.status).toBe('finished');
  });

  it('turns events into incidents with the side by team id and the substitute as the related player', () => {
    const incidents = mapIncidents(
      [
        {
          time: { elapsed: 4, extra: null },
          team: { id: 50 },
          player: { id: 1, name: 'Haaland' },
          assist: { id: 2, name: 'Rodri' },
          type: 'Goal',
          detail: 'Normal Goal',
        },
        {
          time: { elapsed: 45, extra: 2 },
          team: { id: 44 },
          player: { id: 3, name: 'A' },
          assist: { id: null, name: null },
          type: 'Card',
          detail: 'Yellow Card',
        },
        {
          time: { elapsed: 60, extra: null },
          team: { id: 44 },
          player: { id: 4, name: 'Off' },
          assist: { id: 5, name: 'On' },
          type: 'subst',
          detail: 'Substitution 1',
        },
        {
          time: { elapsed: 70, extra: null },
          team: { id: 50 },
          player: { id: null, name: null },
          assist: { id: null, name: null },
          type: 'Var',
          detail: 'Goal cancelled',
        },
        {
          time: { elapsed: 80, extra: null },
          team: { id: 50 },
          player: { id: null, name: null },
          assist: { id: null, name: null },
          type: 'Goal',
          detail: 'Normal Goal',
        },
      ],
      '1',
      '44',
    );
    expect(incidents.map((i) => [i.sequence, i.kind, i.side, i.addedTime])).toEqual([
      [1, 'goal', 'away', null],
      [2, 'yellow_card', 'home', 2],
      [3, 'substitution', 'home', null],
      [4, 'var', 'away', null],
    ]);
    expect(incidents[2]?.relatedPlayer).toEqual({ externalId: '5', name: 'On' });
    // Our words or none, never "Normal Goal" or "Substitution 1" (T-1378).
    expect(incidents.map((i) => i.detail)).toEqual([null, null, null, 'goal_cancelled']);
  });

  it('keeps a long shoot-out inside the contract: a kick past 120+30 has no added time (T-538)', () => {
    const kick = (extra: number) => ({
      time: { elapsed: 120, extra },
      team: { id: 44 },
      player: { id: 7, name: 'Taker' },
      assist: { id: null, name: null },
      type: 'Goal',
      detail: 'Penalty',
    });
    const incidents = mapIncidents([kick(1), kick(30), kick(31), kick(34)], '1', '44');
    expect(incidents.map((i) => [i.sequence, i.minute, i.addedTime])).toEqual([
      [1, 120, 1],
      [2, 120, 30],
      [3, 120, null],
      [4, 120, null],
    ]);
    expect(incidents.flatMap((i) => validateIncident(i))).toEqual([]);
  });

  it("marks a shoot-out's kicks by the provider's comment, never a penalty of play (T-1673)", () => {
    const event = (
      elapsed: number,
      extra: number | null,
      type: string,
      detail: string,
      comments: string | null,
    ) => ({
      time: { elapsed, extra },
      team: { id: 44 },
      player: { id: 7, name: 'Taker' },
      assist: { id: null, name: null },
      type,
      detail,
      comments,
    });
    const incidents = mapIncidents(
      [
        event(120, 1, 'Goal', 'Penalty', null),
        event(120, 1, 'Card', 'Yellow Card', 'Penalty Shootout'),
        event(120, 1, 'Goal', 'Penalty', 'Penalty Shootout'),
        event(120, 2, 'Goal', 'Missed Penalty', 'Penalty Shootout'),
        event(120, 3, 'Goal', 'Penalty', 'penalty shootout '),
      ],
      '1',
      '44',
    );
    expect(incidents.map((i) => [i.kind, i.inShootout])).toEqual([
      ['penalty_goal', false],
      ['yellow_card', false],
      ['penalty_goal', true],
      ['penalty_missed', true],
      ['penalty_goal', true],
    ]);
    expect(incidents.flatMap((i) => validateIncident(i))).toEqual([]);
    // The contract refuses a mark on anything but a penalty.
    expect(validateIncident({ ...incidents[1], inShootout: true })).toHaveLength(1);
  });
});

describe('the live list carries events and the half-time interval (T-830)', () => {
  it("maps each recorded element's events and says which are at half-time", () => {
    const scenario = loadScenarios(FIXTURES_DIR).find((s) => s.name === 'live-all-now');
    const body = scenario?.requests[0]?.body as {
      response: { fixture: { status: { short: string } }; events?: unknown[] }[];
    };
    expect(body.response.some((item) => item.fixture.status.short === 'HT')).toBe(true);
    for (const item of body.response) {
      const fixture = mapFixture(item, '2026-09-10T19:07:41.492Z');
      if (fixture === null) continue;
      const extras = liveExtras(item, fixture);
      expect(extras.halfTimeBreak).toBe(item.fixture.status.short === 'HT');
      // Every element of this recording carries its events array.
      expect(extras.incidents).toBeDefined();
      expect(extras.incidents?.length ?? 0).toBeLessThanOrEqual(item.events?.length ?? 0);
    }
  });

  it('leaves incidents absent, not empty, when the element has no events array', () => {
    const item = {
      fixture: { id: 1, date: '2026-09-10T19:00:00+00:00', status: { short: '1H', elapsed: 3 } },
      league: { id: 39, name: 'Premier League', season: 2026, round: 'Regular Season - 4' },
      teams: { home: { id: 44, name: 'Burnley' }, away: { id: 50, name: 'Manchester City' } },
      goals: { home: 0, away: 0 },
      score: {},
    };
    const fixture = mapFixture(item, '2026-09-10T19:05:00Z');
    expect(fixture).not.toBeNull();
    if (fixture === null) return;
    expect(liveExtras(item, fixture)).toEqual({ halfTimeBreak: false });
  });
});

describe('image addresses are carried inside ingestion (T-1320)', () => {
  const bodyOf = (name: string): { response: unknown[] } => {
    const raw = loadScenarios(FIXTURES_DIR).find((s) => s.name === name)?.requests[0]?.body;
    return (typeof raw === 'string' ? JSON.parse(raw) : raw) as { response: unknown[] };
  };
  const MEDIA =
    /^https:\/\/media\.api-sports\.io\/football\/(teams|leagues|players|coachs)\/\d+\.png$/;

  it('gives a fixture its competition logo and both crests', () => {
    const fixture = mapFixture(
      bodyOf('list-fixtures-opening-weekend').response[0],
      '2026-09-10T00:00:00Z',
    );
    expect(fixture?.competition.imageUrl).toBe(
      'https://media.api-sports.io/football/leagues/39.png',
    );
    expect(fixture?.home.imageUrl).toMatch(/\/teams\/\d+\.png$/);
    expect(fixture?.away.imageUrl).toMatch(/\/teams\/\d+\.png$/);
  });

  it("gives a fixture's competition its country's flag, and none to one of no country (T-1611)", () => {
    const fixture = mapFixture(
      bodyOf('list-fixtures-opening-weekend').response[0],
      '2026-09-10T00:00:00Z',
    );
    expect(fixture?.competition.countryFlagUrl).toBe(
      'https://media.api-sports.io/flags/gb-eng.svg',
    );
    // A continental or international league: the provider's country is
    // "World" and its flag null.
    const continental = mapFixture(
      {
        fixture: { id: 2, date: '2026-09-16T19:00:00+00:00', status: { short: 'NS' } },
        league: {
          id: 2,
          name: 'UEFA Champions League',
          country: 'World',
          season: 2026,
          logo: 'https://media.api-sports.io/football/leagues/2.png',
          flag: null,
        },
        teams: { home: { id: 44, name: 'Burnley' }, away: { id: 50, name: 'City' } },
        goals: {},
        score: {},
      },
      '2026-09-10T00:00:00Z',
    );
    expect(continental?.competition).toEqual({
      externalId: '2',
      name: 'UEFA Champions League',
      imageUrl: 'https://media.api-sports.io/football/leagues/2.png',
    });
  });

  it('gives every standings row its crest, and the table its logo', () => {
    const [table] = mapStandings(bodyOf('standings-final-table').response, '2026-09-10T00:00:00Z');
    expect(table?.competition.imageUrl).toBe('https://media.api-sports.io/football/leagues/39.png');
    expect(table?.rows.length).toBeGreaterThan(0);
    for (const row of table?.rows ?? []) expect(row.team.imageUrl).toMatch(MEDIA);
  });

  it('gives line-up players their photos from the per-player block, and the coach his', () => {
    const item = bodyOf('lineup-burnley-man-city').response[0] as {
      lineups: unknown;
      players: unknown;
      teams: { home: { id: number }; away: { id: number } };
    };
    const lineup = mapLineup(
      item.lineups,
      item.players,
      '1035037',
      String(item.teams.home.id),
      String(item.teams.away.id),
    );
    expect(lineup).not.toBeNull();
    expect(lineup?.home.coach?.imageUrl).toMatch(MEDIA);
    const players = [...(lineup?.home.players ?? []), ...(lineup?.away.players ?? [])];
    expect(players.filter((p) => p.imageUrl !== undefined).length).toBeGreaterThan(20);
    for (const p of players) if (p.imageUrl !== undefined) expect(p.imageUrl).toMatch(MEDIA);
  });

  it('gives a player statistic its player photo', () => {
    const item = bodyOf('detail-burnley-man-city').response[0] as {
      players: unknown;
      teams: { home: { id: number }; away: { id: number } };
    };
    const stats = mapPlayerStatistics(
      item.players,
      String(item.teams.home.id),
      String(item.teams.away.id),
    );
    expect(stats.length).toBeGreaterThan(0);
    for (const s of stats) expect(s.player.imageUrl).toMatch(MEDIA);
  });

  it('leaves out a rating of 0, the provider writing it for a player it did not rate (T-1618)', () => {
    const block = (rating: unknown) => [
      {
        team: { id: 44 },
        players: [
          {
            player: { id: 7, name: 'A. Player' },
            statistics: [{ games: { minutes: 64, rating, position: 'M' }, passes: { total: 30 } }],
          },
        ],
      },
    ];
    const metrics = (rating: unknown) =>
      mapPlayerStatistics(block(rating), '44', '50').map((s) => [s.metric, s.value]);
    expect(metrics('0')).toEqual([
      ['minutes', 64],
      ['passes', 30],
    ]);
    expect(metrics(0)).not.toContainEqual(['rating', 0]);
    expect(metrics('6.8')).toContainEqual(['rating', 6.8]);
  });

  it('carries nothing when the answer has no image, and only an https address', () => {
    const fixture = mapFixture(
      {
        fixture: { id: 1, date: '2026-09-10T19:00:00+00:00', status: { short: 'NS' } },
        league: {
          id: 39,
          name: 'Premier League',
          season: 2026,
          logo: 'http://x/39.png',
          flag: 'http://x/gb-eng.svg',
        },
        teams: { home: { id: 44, name: 'Burnley', logo: '' }, away: { id: 50, name: 'City' } },
        goals: {},
        score: {},
      },
      '2026-09-10T19:05:00Z',
    );
    expect(fixture?.competition).toEqual({ externalId: '39', name: 'Premier League' });
    expect(fixture?.home).toEqual({ externalId: '44', name: 'Burnley' });
    expect(imageUrl('https://media.api-sports.io/football/teams/44.png')).not.toBeNull();
    expect(imageUrl('javascript:alert(1)')).toBeNull();
    expect(imageUrl(42)).toBeNull();
  });
});

describe("a starter's place in the shape (T-1397, D-212)", () => {
  const recorded = (): {
    lineups: { startXI: { player: { grid: unknown } }[] }[];
    players: unknown;
    teams: { home: { id: number }; away: { id: number } };
  } => {
    const raw = loadScenarios(FIXTURES_DIR).find((s) => s.name === 'lineup-burnley-man-city')
      ?.requests[0]?.body;
    const body = (typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw)) as {
      response: unknown[];
    };
    return body.response[0] as ReturnType<typeof recorded>;
  };
  const map = (item: ReturnType<typeof recorded>) =>
    mapLineup(
      item.lineups,
      item.players,
      '1035037',
      String(item.teams.home.id),
      String(item.teams.away.id),
    );

  it('reads "row:column" as two whole numbers, and nothing else', () => {
    expect(gridOf('1:1')).toEqual({ row: 1, col: 1 });
    expect(gridOf('4:3')).toEqual({ row: 4, col: 3 });
    expect(gridOf('11:10')).toEqual({ row: 11, col: 10 });
    for (const bad of [
      null,
      undefined,
      21,
      '',
      '0:1',
      '1:0',
      '12:1',
      '2:',
      ':2',
      ' 2:1',
      '2:1 ',
      '2-1',
      '2:1:1',
      '02:1',
      '1.5:2',
      '-1:2',
    ]) {
      expect(gridOf(bad)).toBeNull();
    }
  });

  it('places every starter of the recorded 5-4-1 and 4-2-3-1, and nobody on the bench', () => {
    const lineup = map(recorded());
    expect(lineup).not.toBeNull();
    for (const side of [lineup!.home, lineup!.away]) {
      const starters = side.players.filter((p) => p.role === 'starter');
      expect(starters).toHaveLength(11);
      for (const p of starters) expect(p.grid).not.toBeNull();
      for (const p of side.players.filter((q) => q.role === 'bench')) expect(p.grid).toBeNull();
    }
    // Manchester City's 4-2-3-1: one goalkeeper, then four, two, three and one.
    const away = lineup!.away.players.filter((p) => p.role === 'starter');
    expect(lineup!.away.formation).toBe('4-2-3-1');
    const perRow = [1, 2, 3, 4, 5].map((row) => away.filter((p) => p.grid?.row === row).length);
    expect(perRow).toEqual([1, 4, 2, 3, 1]);
    expect(away.find((p) => p.grid?.row === 1)?.position).toBe('goalkeeper');
    // No provider string reaches the normalised line-up (rule 2).
    expect(JSON.stringify(lineup)).not.toMatch(/"grid":"/);
  });

  it("reads each side's outfield shirt colour, never the goalkeeper's (T-1415)", () => {
    const lineup = map(recorded())!;
    // Burnley at home in claret, Manchester City away in white.
    expect(lineup.home.kitColour).toBe('#990033');
    expect(lineup.away.kitColour).toBe('#ffffff');
    expect(kitColourOf({ team: { colors: { player: { primary: 'A1B2C3' } } } })).toBe('#a1b2c3');
    for (const bad of [null, 'fff', '#990033', 'red', '99003', '9900333', 'gg0033', 990033]) {
      expect(kitColourOf({ team: { colors: { player: { primary: bad } } } })).toBeNull();
    }
    expect(kitColourOf({ team: { colors: { goalkeeper: { primary: '66ffff' } } } })).toBeNull();
    expect(kitColourOf({})).toBeNull();
  });

  it('drops a malformed place and a place two starters share, keeping the rest', () => {
    const item = recorded();
    const home = item.lineups[0]!.startXI;
    home[1]!.player.grid = '2:x';
    home[2]!.player.grid = home[3]!.player.grid;
    const lineup = map(item)!;
    const side = [lineup.home, lineup.away].find((s) => s.formation === '5-4-1')!;
    const starters = side.players.filter((p) => p.role === 'starter');
    expect(starters.filter((p) => p.grid === null)).toHaveLength(3);
    expect(starters.filter((p) => p.grid !== null)).toHaveLength(8);
  });
});

describe('a club squad (T-1324)', () => {
  // CONSTRUCTED, not recorded: the shape of `/players/squads?team=` as
  // API-Football documents it (`response[0].players[]` with id, name, age,
  // number, position, photo). No squad answer has been recorded from the
  // provider; the ids and addresses below are invented for this test.
  const constructed = {
    get: 'players/squads',
    parameters: { team: '9001' },
    errors: [],
    results: 1,
    response: [
      {
        team: { id: 9001, name: 'Constructed FC', logo: 'https://example.test/teams/9001.png' },
        players: [
          {
            id: 70001,
            name: 'A. Keeper',
            age: 30,
            number: 1,
            position: 'Goalkeeper',
            photo: 'https://example.test/players/70001.png',
          },
          {
            id: 70002,
            name: 'B. Back',
            age: 24,
            number: null,
            position: 'Defender',
            photo: 'javascript:alert(1)',
          },
          { id: 70001, name: 'A. Keeper', photo: 'https://example.test/players/70001.png' },
          { name: 'No Id', photo: 'https://example.test/players/none.png' },
        ],
      },
    ],
  };

  it('asks once, by team, and keeps each player once with only an https photo', async () => {
    const asked: string[] = [];
    const adapter = createApiFootballAdapter(
      {
        request: async (url) => {
          asked.push(url);
          return { status: 200, body: constructed, receivedAt: '2026-10-01T00:00:00Z' };
        },
      },
      { apiKey: 'test-key' },
    );
    const result = await adapter.getSquad!('9001');
    expect(asked).toEqual(['https://v3.football.api-sports.io/players/squads?team=9001']);
    expect(result).toMatchObject({ ok: true, requests: 1 });
    expect(result.ok && result.data).toEqual([
      {
        externalId: '70001',
        name: 'A. Keeper',
        imageUrl: 'https://example.test/players/70001.png',
        shirtNumber: 1,
        position: 'goalkeeper',
      },
      { externalId: '70002', name: 'B. Back', shirtNumber: null, position: 'defender' },
    ]);
  });

  it('keeps a shirt number from 1 to 99 and the four positions only (T-1428)', () => {
    const one = (number: unknown, position: unknown) =>
      mapSquad(
        [{ team: { id: 9001 }, players: [{ id: 1, name: 'P', number, position }] }],
        '9001',
      )[0];
    expect(one(99, 'Attacker')).toMatchObject({ shirtNumber: 99, position: 'forward' });
    expect(one(10, 'Midfielder')).toMatchObject({ shirtNumber: 10, position: 'midfielder' });
    expect(one(0, 'Coach')).toMatchObject({ shirtNumber: null, position: null });
    expect(one(100, 'goalkeeper')).toMatchObject({ shirtNumber: null, position: null });
    expect(one('7', undefined)).toMatchObject({ shirtNumber: null, position: null });
    expect(one(7.5, '')).toMatchObject({ shirtNumber: null, position: null });
  });

  it('ignores an entry for another club, and counts a refusal as one request', async () => {
    expect(mapSquad(constructed.response, '1')).toEqual([]);
    expect(mapSquad(null, '9001')).toEqual([]);
    const adapter = createApiFootballAdapter(
      {
        request: async () => ({
          status: 200,
          body: { errors: { requests: 'limit reached' }, response: [] },
          receivedAt: '2026-10-01T00:00:00Z',
        }),
      },
      { apiKey: 'test-key' },
    );
    const result = await adapter.getSquad!('9001');
    expect(result).toMatchObject({ ok: false, requests: 1, error: { kind: 'quota' } });
  });
});

describe('a player profile (T-1398)', () => {
  // CONSTRUCTED, not recorded: the shape of `/players/profiles?player=` as
  // API-Football documents it (`response[].player` with id, name, firstname,
  // lastname, age, birth, nationality, height, weight, number, position,
  // photo). No profile answer has been recorded from the provider; the ids
  // below are invented, the names are a real player's as an example.
  const constructed = {
    get: 'players/profiles',
    parameters: { player: '80001' },
    errors: [],
    results: 1,
    paging: { current: 1, total: 1 },
    response: [
      {
        player: {
          id: 80001,
          name: 'M. Salah',
          firstname: 'Mohamed',
          lastname: 'Salah Hamed Mahrous  Ghaly',
          age: 34,
          birth: { date: '1992-06-15', place: 'Basyoun', country: 'Egypt' },
          nationality: 'Egypt',
          height: '175 cm',
          weight: '71 kg',
          photo: 'https://example.test/players/80001.png',
        },
      },
    ],
  };

  it('asks once, by player, and maps the names and the bio', async () => {
    const asked: string[] = [];
    const adapter = createApiFootballAdapter(
      {
        request: async (url) => {
          asked.push(url);
          return { status: 200, body: constructed, receivedAt: '2026-10-12T00:00:00Z' };
        },
      },
      { apiKey: 'test-key' },
    );
    const result = await adapter.getPersonProfile!('80001');
    expect(asked).toEqual(['https://v3.football.api-sports.io/players/profiles?player=80001']);
    expect(result).toMatchObject({ ok: true, requests: 1 });
    expect(result.ok && result.data).toEqual({
      externalId: '80001',
      shortName: 'M. Salah',
      name: {
        fullName: 'Mohamed Salah Hamed Mahrous Ghaly',
        givenName: 'Mohamed',
        familyName: 'Salah Hamed Mahrous Ghaly',
      },
      bio: {
        dateOfBirth: '1992-06-15',
        nationality: { name: 'Egypt', code: null },
        heightCm: 175,
        preferredFoot: null,
      },
    });
  });

  it('decodes HTML entities the provider sends', () => {
    const profile = mapPersonProfile(
      [
        {
          player: {
            id: 80002,
            name: 'P. O&apos;Neill',
            firstname: 'Patrick',
            lastname: 'O&apos;Neill &amp; Co&#39;s',
          },
        },
      ],
      '80002',
    );
    expect(profile).toMatchObject({
      externalId: '80002',
      shortName: "P. O'Neill",
      name: {
        fullName: "Patrick O'Neill & Co's",
        givenName: 'Patrick',
        familyName: "O'Neill & Co's",
      },
    });
  });

  it('is null for no entry or another player', () => {
    expect(mapPersonProfile([], '80001')).toBeNull();
    expect(mapPersonProfile(null, '80001')).toBeNull();
    expect(mapPersonProfile(constructed.response, '1')).toBeNull();
  });

  it('has no full name for a blank given or family name, and keeps the bio', () => {
    const blank = (firstname: unknown, lastname: unknown) =>
      mapPersonProfile(
        [{ player: { id: 80003, firstname, lastname, birth: { date: '2001-02-03' } } }],
        '80003',
      );
    for (const [first, last] of [
      ['', 'Salah'],
      ['Mohamed', '   '],
      [null, 'Salah'],
      ['Mohamed', '&nbsp;'],
      ['Mohamed', 42],
    ] as const) {
      expect(blank(first, last)).toMatchObject({ name: null, bio: { dateOfBirth: '2001-02-03' } });
    }
  });

  it('reads a bio field only when it can, and leaves it null otherwise (T-1428)', () => {
    const bio = (player: Record<string, unknown>) =>
      mapPersonProfile([{ player: { id: 80004, ...player } }], '80004')?.bio;
    expect(bio({})).toEqual({
      dateOfBirth: null,
      nationality: null,
      heightCm: null,
      preferredFoot: null,
    });
    for (const date of ['1992-02-30', '15/06/1992', '1899-12-31', '', 19920615, '1992-6-1']) {
      expect(bio({ birth: { date } })?.dateOfBirth).toBeNull();
    }
    expect(bio({ birth: { date: '2000-02-29' } })?.dateOfBirth).toBe('2000-02-29');
    expect(bio({ height: '188cm' })?.heightCm).toBe(188);
    expect(bio({ height: 190 })?.heightCm).toBe(190);
    for (const height of ['1.75 m', '99 cm', '251 cm', '175.5 cm', 'tall', null]) {
      expect(bio({ height })?.heightCm).toBeNull();
    }
    expect(bio({ nationality: 'Korea Republic' })?.nationality).toEqual({
      name: 'Korea Republic',
      code: 'KOR',
    });
    expect(bio({ nationality: 'Côte-d&apos;Ivoire' })?.nationality).toEqual({
      name: "Côte-d'Ivoire",
      code: null,
    });
    expect(bio({ nationality: 'Ivory-Coast' })?.nationality?.code).toBe('CIV');
    expect(bio({ nationality: '  ' })?.nationality).toBeNull();
  });

  it('counts a refusal as one request', async () => {
    const adapter = createApiFootballAdapter(
      {
        request: async () => ({
          status: 200,
          body: { errors: { requests: 'limit reached' }, response: [] },
          receivedAt: '2026-10-12T00:00:00Z',
        }),
      },
      { apiKey: 'test-key' },
    );
    const result = await adapter.getPersonProfile!('80001');
    expect(result).toMatchObject({ ok: false, requests: 1, error: { kind: 'quota' } });
  });

  it('never asks the player-profile endpoint about a coach id (T-1474)', async () => {
    let asked = 0;
    const adapter = createApiFootballAdapter(
      {
        request: async () => {
          asked += 1;
          return { status: 200, body: { errors: [], response: [] }, receivedAt: 'x' };
        },
      },
      { apiKey: 'test-key' },
    );
    const result = await adapter.getPersonProfile!('coach:9500');
    expect(asked).toBe(0);
    expect(result).toMatchObject({ ok: false, requests: 0, error: { kind: 'unsupported' } });
  });
});

describe('a standings table names its group (T-1333)', () => {
  const bodyOf = (name: string): { response: unknown[] } => {
    const raw = loadScenarios(FIXTURES_DIR).find((s) => s.name === name)?.requests[0]?.body;
    return (typeof raw === 'string' ? JSON.parse(raw) : raw) as { response: unknown[] };
  };

  /**
   * Constructed, not recorded: the shape of `/standings` for a group stage,
   * `league.standings` an array of groups whose rows each carry the group's
   * label. The labels are the ones the provider is documented to use.
   */
  function groupBody(labels: string[]): unknown[] {
    let team = 100;
    const row = (label: string, position: number): unknown => ({
      rank: position,
      team: { id: team++, name: `Team ${team}`, logo: null },
      points: 3,
      group: label,
      form: 'W',
      all: { played: 1, win: 1, draw: 0, lose: 0, goals: { for: 2, against: 0 } },
      update: '2026-10-01T00:00:00+00:00',
    });
    return [
      {
        league: {
          id: 5,
          name: 'UEFA Nations League',
          logo: 'https://media.api-sports.io/football/leagues/5.png',
          season: 2026,
          standings: labels.map((label) => [row(label, 1), row(label, 2)]),
        },
      },
    ];
  }

  it("reads the group's own name from each table's label", () => {
    const tables = mapStandings(
      groupBody(['League A - Group 1', 'League A, Group 2', 'Group B', 'GROUP_C']),
      '2026-10-01T00:00:00Z',
    );
    expect(tables.map((t) => t.group)).toEqual(['1', '2', 'B', 'C']);
    expect(tables.map((t) => t.stage)).toEqual(['League A', 'League A', null, null]);
  });

  it("reads the stage a group belongs to (T-1399): Argentina's two zones in each half", () => {
    const tables = mapStandings(
      groupBody([
        'Apertura - Group A',
        'Apertura - Group B',
        'Clausura - Group A',
        'Clausura - Group B',
      ]),
      '2026-10-01T00:00:00Z',
    );
    expect(tables.map((t) => [t.stage, t.group])).toEqual([
      ['Apertura', 'A'],
      ['Apertura', 'B'],
      ['Clausura', 'A'],
      ['Clausura', 'B'],
    ]);
  });

  it('names no stage for a table that is not a group', () => {
    const tables = mapStandings(
      groupBody(['UEFA Nations League', 'Apertura', 'Group Stage']),
      '2026-10-01T00:00:00Z',
    );
    expect(tables.map((t) => t.stage)).toEqual([null, null, null]);
  });

  it('gives no group to a table that is not one', () => {
    const tables = mapStandings(
      groupBody(['UEFA Nations League', 'Eastern Conference', 'Group Stage', 'League A']),
      '2026-10-01T00:00:00Z',
    );
    expect(tables.map((t) => t.group)).toEqual([null, null, null, null]);
  });

  it("reads a conference from its table's label (T-1667), with the league's name before it or not", () => {
    const tables = mapStandings(
      groupBody([
        'Eastern Conference',
        'Western Conference',
        'Major League Soccer - Eastern Conference',
        'MLS, Western Conference',
        'EASTERN_CONFERENCE',
        'western conference',
      ]),
      '2026-10-01T00:00:00Z',
    );
    expect(tables.map((t) => t.conference)).toEqual([
      'Eastern Conference',
      'Western Conference',
      'Eastern Conference',
      'Western Conference',
      'Eastern Conference',
      'Western Conference',
    ]);
    expect(tables.map((t) => [t.group, t.stage])).toEqual(Array(6).fill([null, null]));
  });

  it('reads no conference from a table that is not one', () => {
    const tables = mapStandings(
      groupBody([
        'Major League Soccer',
        'UEFA Conference League',
        'UEFA Europa Conference League',
        'Conference - Group A',
        'Group A',
        'Conference',
      ]),
      '2026-10-01T00:00:00Z',
    );
    expect(tables.map((t) => t.conference)).toEqual([null, null, null, null, null, null]);
  });

  it('keeps a recorded league table groupless', () => {
    const [table] = mapStandings(bodyOf('standings-final-table').response, '2026-10-01T00:00:00Z');
    expect(table?.group).toBeNull();
  });
});

describe('what the provider covers for a season (T-1364)', () => {
  // CONSTRUCTED, not recorded: the shape of `/leagues?id=&season=` as
  // API-Football documents it (`response[].seasons[].coverage.injuries`).
  // League 5 says no to injuries as `/leagues?current=true` did for the UEFA
  // Nations League on 2026-10-04; the other values are invented.
  const leagues = (injuries: unknown) => ({
    get: 'leagues',
    parameters: { id: '5', season: '2026' },
    errors: [],
    results: 1,
    response: [
      {
        league: { id: 5, name: 'UEFA Nations League', type: 'Cup' },
        country: { name: 'World', code: null, flag: null },
        seasons: [
          { year: 2024, current: false, coverage: { standings: true, injuries: true } },
          {
            year: 2026,
            current: true,
            coverage: { fixtures: { events: true, lineups: true }, standings: true, injuries },
          },
        ],
      },
    ],
  });

  it('asks once, by league and season year, and reads injuries as absences', async () => {
    const asked: string[] = [];
    const adapter = createApiFootballAdapter(
      {
        request: async (url) => {
          asked.push(url);
          return { status: 200, body: leagues(false), receivedAt: '2026-10-04T00:00:00Z' };
        },
      },
      { apiKey: 'test-key' },
    );
    const result = await adapter.getSeasonCoverage!({
      competitionExternalId: '5',
      seasonLabel: '2026/27',
    });
    expect(asked).toEqual(['https://v3.football.api-sports.io/leagues?id=5&season=2026']);
    expect(result).toEqual({
      ok: true,
      data: { absences: false },
      requests: 1,
      fetchedAt: '2026-10-04T00:00:00Z',
    });
  });

  it('reads only the season asked about, and says null when the answer does not say', () => {
    expect(mapSeasonCoverage(leagues(true).response, '5', 2026)).toEqual({ absences: true });
    expect(mapSeasonCoverage(leagues(false).response, '5', 2024)).toEqual({ absences: true });
    expect(mapSeasonCoverage(leagues('yes').response, '5', 2026)).toEqual({ absences: null });
    expect(mapSeasonCoverage(leagues(false).response, '5', 2025)).toEqual({ absences: null });
    expect(mapSeasonCoverage(leagues(false).response, '36', 2026)).toEqual({ absences: null });
    expect(mapSeasonCoverage(null, '5', 2026)).toEqual({ absences: null });
  });

  it('spends no request on a season label it cannot read', async () => {
    const adapter = createApiFootballAdapter(
      {
        request: async () => {
          throw new Error('must not be asked');
        },
      },
      { apiKey: 'test-key' },
    );
    const result = await adapter.getSeasonCoverage!({
      competitionExternalId: '5',
      seasonLabel: 'Spring',
    });
    expect(result).toMatchObject({ ok: false, requests: 0, error: { kind: 'unsupported' } });
  });
});

describe('the provider writes 0 for an id it does not know (T-1600)', () => {
  const recorded = (): {
    lineups: { coach: { id: unknown }; startXI: { player: { id: unknown } }[] }[];
    players: unknown;
    teams: { home: { id: number }; away: { id: number } };
  } => {
    const raw = loadScenarios(FIXTURES_DIR).find((s) => s.name === 'lineup-burnley-man-city')
      ?.requests[0]?.body;
    const body = (typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw)) as {
      response: unknown[];
    };
    return body.response[0] as ReturnType<typeof recorded>;
  };

  it('names no coach and no player for id 0, never one person for every unknown one', () => {
    const item = recorded();
    item.lineups[0]!.coach.id = 0;
    const named = item.lineups[0]!.startXI.length;
    item.lineups[0]!.startXI[0]!.player.id = 0;
    const lineup = mapLineup(
      item.lineups,
      item.players,
      '1035037',
      String(item.teams.home.id),
      String(item.teams.away.id),
    );
    expect(lineup?.home.coach ?? null).toBeNull();
    const starters = lineup?.home.players.filter((p) => p.role === 'starter') ?? [];
    expect(starters).toHaveLength(named - 1);
    expect(starters.map((p) => p.externalId)).not.toContain('0');
  });

  it('never names a player after the coach who shares his number (T-2020, D-230)', () => {
    // aud-2026-12-04-01: player 6 (L. Balerdi) was once adopted under coach 6's name.
    const item = recorded() as unknown as {
      lineups: {
        coach: { id: number; name: string };
        startXI: { player: { id: number; name: string } }[];
      }[];
      players: unknown;
      teams: { home: { id: number }; away: { id: number } };
    };
    item.lineups[0]!.coach.id = 6;
    item.lineups[0]!.coach.name = 'Chris Wilder';
    item.lineups[0]!.startXI[0]!.player.id = 6;
    item.lineups[0]!.startXI[0]!.player.name = 'L. Balerdi';
    const lineup = mapLineup(
      item.lineups,
      item.players,
      '1035037',
      String(item.teams.home.id),
      String(item.teams.away.id),
    );
    expect(lineup?.home.coach).toMatchObject({ externalId: 'coach:6', name: 'Chris Wilder' });
    const player = lineup?.home.players.find((p) => p.externalId === '6');
    expect(player?.name).toBe('L. Balerdi');
    const everyRef = [...(lineup?.home.players ?? []), ...(lineup?.away.players ?? [])].filter(
      (p) => p.name === 'Chris Wilder',
    );
    expect(everyRef).toEqual([]);
  });

  it('keeps a venue with id 0 as a name without an id', () => {
    const fixture = mapFixture(
      {
        fixture: {
          id: 1,
          date: '2026-09-10T19:00:00+00:00',
          status: { short: 'NS' },
          venue: { id: 0, name: 'Somewhere', city: 'Town' },
        },
        league: { id: 39, name: 'Premier League', season: 2026 },
        teams: { home: { id: 44, name: 'Burnley' }, away: { id: 50, name: 'City' } },
        goals: {},
        score: {},
      },
      '2026-09-10T19:05:00Z',
    );
    expect(fixture?.venue).toEqual({ externalId: null, name: 'Somewhere', city: 'Town' });
  });
});

describe('a name the provider pads is stored tidy (T-1711)', () => {
  it('trims and collapses the team, competition and venue names of a fixture', () => {
    const fixture = mapFixture(
      {
        fixture: {
          id: 1,
          date: '2026-09-10T19:00:00+00:00',
          status: { short: 'NS' },
          venue: { id: 7, name: '  Keanie  Park ', city: 'Johnstone' },
        },
        league: { id: 182, name: ' Scottish  League Cup ', season: 2026 },
        teams: {
          home: { id: 44, name: ' Johnstone Burgh' },
          away: { id: 50, name: 'Kahramanmaraş \t İstiklal Spor ' },
        },
        goals: {},
        score: {},
      },
      '2026-09-10T19:05:00Z',
    );
    expect(fixture?.competition.name).toBe('Scottish League Cup');
    expect(fixture?.home.name).toBe('Johnstone Burgh');
    expect(fixture?.away.name).toBe('Kahramanmaraş İstiklal Spor');
    expect(fixture?.venue?.name).toBe('Keanie Park');
  });

  it('drops a team whose name is only whitespace, as it drops a missing one', () => {
    const fixture = mapFixture(
      {
        fixture: { id: 1, date: '2026-09-10T19:00:00+00:00', status: { short: 'NS' } },
        league: { id: 182, name: 'Scottish League Cup', season: 2026 },
        teams: { home: { id: 44, name: '   ' }, away: { id: 50, name: 'City' } },
        goals: {},
        score: {},
      },
      '2026-09-10T19:05:00Z',
    );
    expect(fixture).toBeNull();
  });
});

describe("the MLS Cup play-offs under the league's own names (T-1946)", () => {
  const item = (leagueId: number, round: string): unknown => ({
    fixture: { id: 1, date: '2026-11-21T19:00:00+00:00', status: { short: 'NS' } },
    league: { id: leagueId, name: 'Major League Soccer', season: 2026, round },
    teams: { home: { id: 44, name: 'Home' }, away: { id: 50, name: 'Away' } },
    goals: {},
    score: {},
  });
  const mapped = (leagueId: number, round: string) =>
    mapFixture(item(leagueId, round), '2026-11-20T10:00:00Z');

  it('names each play-off round of the league (provider id 253)', () => {
    expect(roundNameOf('253', 'Round of 32')).toBe('Wild Card');
    expect(roundNameOf('253', 'Round of 16')).toBe('Round One');
    expect(roundNameOf('253', 'Quarter-finals')).toBe('Conference Semifinals');
    expect(roundNameOf('253', 'Semi-finals')).toBe('Conference Finals');
    expect(roundNameOf('253', 'Final')).toBe('MLS Cup');
    expect(roundNameOf('253', ' round of 16 ')).toBe('Round One');
  });

  it("leaves the league's own rounds and words it does not know as given", () => {
    expect(roundNameOf('253', 'Regular Season - 12')).toBe('Regular Season - 12');
    expect(roundNameOf('253', 'Round of 8')).toBe('Round of 8');
  });

  it('leaves every other competition alone, whatever it is called', () => {
    expect(roundNameOf('2', 'Round of 16')).toBe('Round of 16');
    expect(mapped(2, 'Round of 16')?.round).toBe('Round of 16');
    expect(mapped(2, 'Round of 16')?.stage).toEqual({ name: 'Round of 16', kind: 'knockout' });
  });

  it('carries the name as the round and as a knockout stage of the fixture', () => {
    const fixture = mapped(253, 'Round of 16');
    expect(fixture?.round).toBe('Round One');
    expect(fixture?.stage).toEqual({ name: 'Round One', kind: 'knockout' });
    expect(mapped(253, 'Round of 32')?.stage).toEqual({ name: 'Wild Card', kind: 'knockout' });
    expect(mapped(253, 'Final')?.stage).toEqual({ name: 'MLS Cup', kind: 'knockout' });
    expect(mapped(253, 'Regular Season - 3')?.stage).toEqual({
      name: 'Regular Season',
      kind: 'league',
    });
  });
});
