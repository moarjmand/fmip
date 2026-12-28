import type {
  CompetitionPage,
  CompetitionTable,
  PublicAccuracyPoint,
  PublicModelAccuracyResponse,
  SeasonFixture,
  TableRow,
} from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import {
  MATCHWEEK_LIMIT,
  ROUND_SPLIT_AT,
  availableTabs,
  countedUpcoming,
  currentMatchweek,
  catchUpGroups,
  catchUpMatches,
  catchUpsOver,
  defaultRound,
  hasTable,
  lastResultDay,
  leagueModel,
  leagueNumbers,
  mainResults,
  matchList,
  hasPartTables,
  partTableOf,
  matchesHref,
  readTableParam,
  tableHref,
  monthInSeason,
  monthsTotal,
  nextMatchDay,
  perMatch,
  readRoundParam,
  readTabParam,
  readViewParam,
  resultsBefore,
  roundDays,
  roundHref,
  seasonDigits,
  seasonOutlook,
  seasonRounds,
  sharePercent,
  stageHref,
  stillToCome,
  tabHref,
  tableMissing,
} from './competition-overview';

/**
 * The Hybrid competition page's helpers (T-1385, D-203): the tab the URL
 * opens, which round the Overview shows, fixtures by round with no provider
 * label printed, and the season's figures counted from stored results only.
 */

const SEASON = '00000000-0000-4000-8000-0000000000aa';
let n = 0;
function fx(over: Partial<SeasonFixture> = {}): SeasonFixture {
  n += 1;
  return {
    id: `f${String(n).padStart(3, '0')}`,
    kickoff_at: '2026-10-01T16:00:00.000Z',
    status: 'scheduled',
    round: 'Regular Season - 8',
    stage: { id: 'st', name: 'Regular Season' },
    home: { id: `h${n}`, name: `Home ${n}`, short_name: null },
    away: { id: `a${n}`, name: `Away ${n}`, short_name: null },
    score: null,
    ...over,
  };
}

const row = (id: string): TableRow => ({
  position: 1,
  team: { id, name: id, short_name: null },
  played: 1,
  won: 1,
  drawn: 0,
  lost: 0,
  goals_for: 1,
  goals_against: 0,
  goal_difference: 1,
  points: 3,
  form: ['W'],
});

const covered = <T>(data: T | null) => ({
  coverage: data === null ? ('not_supplied' as const) : ('available' as const),
  last_updated_at: null,
  data,
});

type Shape = Pick<CompetitionPage, 'table' | 'group_tables' | 'bracket'> & {
  competition: { kind: CompetitionPage['competition']['kind'] };
};
const shape = (over: Partial<Shape>): Shape => ({
  table: covered<TableRow[]>(null),
  group_tables: null,
  bracket: null,
  competition: { kind: 'league' },
  ...over,
});

describe('the tabs (T-1385, T-1498)', () => {
  it('opens on the Overview for nothing or anything it does not know', () => {
    expect(readTabParam({})).toBe('overview');
    expect(readTabParam({ tab: 'table' })).toBe('table');
    expect(readTabParam({ tab: ['players', 'table'] })).toBe('players');
    expect(readTabParam({ tab: 'standings' })).toBe('overview');
  });

  it('opens a retired Hybrid tab’s address on the tab that holds it now (T-1498)', () => {
    expect(readTabParam({ tab: 'fixtures' })).toBe('matches');
    expect(readTabParam({ tab: 'results' })).toBe('matches');
    expect(readTabParam({ tab: 'stats' })).toBe('overview');
    expect(readTabParam({ tab: 'model' })).toBe('model');
  });

  it('keeps the season and the floor in a tab’s address; the Overview needs no tab', () => {
    const current = { id: SEASON, is_current: true };
    const old = { id: SEASON, is_current: false };
    expect(tabHref('en', 'c1', current, 'overview')).toBe('/en/competition/c1');
    expect(tabHref('fa', 'c1', current, 'matches')).toBe('/fa/competition/c1?tab=matches');
    expect(tabHref('en', 'c1', old, 'players', 900)).toBe(
      `/en/competition/c1?season=${SEASON}&min_minutes=900&tab=players`,
    );
  });

  it('gives a league a table, rows or none, and a knockout cup none', () => {
    expect(hasTable(shape({}))).toBe(true);
    expect(hasTable(shape({ competition: { kind: 'cup' } }))).toBe(false);
    expect(hasTable(shape({ competition: { kind: 'cup' }, table: covered([row('a')]) }))).toBe(
      true,
    );
    expect(hasTable(shape({ competition: { kind: 'cup' }, group_tables: covered([]) }))).toBe(true);
    expect(availableTabs(shape({ competition: { kind: 'cup' } }))).toEqual([
      'overview',
      'matches',
      'players',
      'model',
      'news',
    ]);
    // A continental cup's knockout rounds still have a tab of their own.
    expect(
      availableTabs(shape({ competition: { kind: 'cup' }, bracket: { rounds: [] } })),
    ).toContain('table');
  });
});

describe('the Table tab’s part tables (T-2421)', () => {
  it('reads the table asked for, and the whole one for anything else', () => {
    expect(readTableParam({ table: 'home' })).toBe('home');
    expect(readTableParam({ table: ['form', 'home'] })).toBe('form');
    for (const params of [{}, { table: '' }, { table: 'all' }, { table: 'neutral' }])
      expect(readTableParam(params)).toBe('all');
  });

  it('gives each its address, the season kept', () => {
    const now = { id: 's2', is_current: true };
    const old = { id: 's1', is_current: false };
    expect(tableHref('en', 'c', now, 'all')).toBe('/en/competition/c?tab=table');
    expect(tableHref('fa', 'c', now, 'away')).toBe('/fa/competition/c?tab=table&table=away');
    expect(tableHref('en', 'c', old, 'form')).toBe(
      '/en/competition/c?season=s1&tab=table&table=form',
    );
  });

  it('are a league’s with one table and a result, and nobody else’s', () => {
    const covered = (played: number) => ({
      coverage: 'available' as const,
      last_updated_at: null,
      data: [{ played } as TableRow],
    });
    const league = {
      competition: { kind: 'league' as const },
      table: covered(3),
      group_tables: null,
      conference_tables: null,
    };
    expect(hasPartTables(league)).toBe(true);
    expect(hasPartTables({ ...league, table: covered(0) })).toBe(false);
    expect(hasPartTables({ ...league, competition: { kind: 'cup' } })).toBe(false);
    const several = { coverage: 'available' as const, last_updated_at: null, data: [] };
    expect(hasPartTables({ ...league, group_tables: several })).toBe(false);
    expect(hasPartTables({ ...league, conference_tables: several })).toBe(false);
  });

  it('are shown only when they are the ones asked for, of the season on the page (rule 3)', () => {
    const table = { coverage: 'available' as const, last_updated_at: null, data: [] };
    const answer = { season: { id: 's1' }, counts: 'home', table } as unknown as CompetitionTable;
    expect(partTableOf(answer, 'home', 's1')).toBe(table);
    expect(partTableOf(answer, 'away', 's1')).toBeNull();
    expect(partTableOf(answer, 'home', 's2')).toBeNull();
    // An API that does not know the question answers with the whole table, unmarked.
    const older = { season: { id: 's1' }, table } as unknown as CompetitionTable;
    expect(partTableOf(older, 'home', 's1')).toBeNull();
    expect(partTableOf(null, 'home', 's1')).toBeNull();
  });
});

describe('the Overview’s round (T-1385)', () => {
  it('takes the next scheduled match’s round, played and unplayed alike, by kick-off', () => {
    const played = fx({
      status: 'finished',
      kickoff_at: '2026-09-30T16:00:00.000Z',
      score: { home: 1, away: 0 },
    });
    const old = fx({
      status: 'finished',
      round: 'Regular Season - 7',
      score: { home: 0, away: 0 },
    });
    const later = fx({ kickoff_at: '2026-10-02T16:00:00.000Z' });
    const next = fx({ kickoff_at: '2026-10-01T16:00:00.000Z' });
    const week = currentMatchweek('en', {
      results: [played, old],
      fixtures: [next, later],
    });
    expect(week?.state).toBe('next');
    expect(week?.label).toBe('Matchweek 8');
    expect(week?.fixtures.map((f) => f.id)).toEqual([played.id, next.id, later.id]);
  });

  it('lets a live match set the round, and a postponed old match never does', () => {
    const postponed = fx({
      status: 'postponed',
      round: 'Regular Season - 3',
      kickoff_at: '2026-08-01T16:00:00.000Z',
    });
    const live = fx({ status: 'live', round: 'Regular Season - 9' });
    expect(currentMatchweek('en', { results: [], fixtures: [postponed, live] })?.label).toBe(
      'Matchweek 9',
    );
    expect(currentMatchweek('en', { results: [], fixtures: [postponed, fx()] })?.label).toBe(
      'Matchweek 8',
    );
    // Nor one still scheduled long after its kick-off (T-1710, D-343).
    const awaiting = fx({ round: 'Regular Season - 7', freshness: 'awaiting_update' });
    expect(currentMatchweek('en', { results: [], fixtures: [awaiting, fx()] })?.label).toBe(
      'Matchweek 8',
    );
  });

  it('shows the last round played when nothing is left, and nothing for an empty season', () => {
    const last = fx({
      status: 'finished',
      round: 'Final',
      stage: null,
      score: { home: 2, away: 1 },
    });
    const week = currentMatchweek('en', { results: [last], fixtures: [] });
    expect(week?.state).toBe('latest');
    expect(week?.label).toBe('Final');
    expect(currentMatchweek('en', { results: [], fixtures: [] })).toBeNull();
  });

  it('never prints a round we cannot name, and gathers the week instead of a null round', () => {
    const unknown = fx({ round: 'Something New', stage: null });
    expect(currentMatchweek('en', { results: [], fixtures: [unknown] })?.label).toBeNull();
    const a = fx({ round: null, stage: null, kickoff_at: '2026-10-01T16:00:00.000Z' });
    const b = fx({ round: null, stage: null, kickoff_at: '2026-10-05T16:00:00.000Z' });
    const c = fx({ round: null, stage: null, kickoff_at: '2026-10-20T16:00:00.000Z' });
    const week = currentMatchweek('en', { results: [], fixtures: [a, b, c] });
    expect(week?.label).toBeNull();
    expect(week?.fixtures.map((f) => f.id)).toEqual([a.id, b.id]);
  });

  it('shows at most a dozen matches of a big round and counts the rest', () => {
    const many = Array.from({ length: MATCHWEEK_LIMIT + 4 }, () =>
      fx({ round: '3rd Round', stage: null }),
    );
    const week = currentMatchweek('en', { results: [], fixtures: many });
    expect(week?.fixtures).toHaveLength(MATCHWEEK_LIMIT);
    expect(week?.more).toBe(4);
  });

  it('names the round in Persian, with Persian digits', () => {
    expect(currentMatchweek('fa', { results: [], fixtures: [fx()] })?.label).toBe('هفته‌ی ۸');
  });
});

describe('the season in figures (T-1385)', () => {
  it('counts from results with a score and says what it left out', () => {
    const numbers = leagueNumbers([
      fx({ status: 'finished', score: { home: 2, away: 1 } }),
      fx({ status: 'finished', score: { home: 0, away: 0 } }),
      fx({ status: 'finished', score: { home: 1, away: 1 } }),
      fx({ status: 'finished', score: { home: 0, away: 3 } }),
      fx({ status: 'finished', score: null }),
    ]);
    expect(numbers).toEqual({
      coverage: 'limited',
      counted: 4,
      unscored: 1,
      qualifying: 0,
      goals: 8,
      homeWins: 1,
      draws: 2,
      goalless: 1,
    });
    expect(perMatch('en', numbers.goals, numbers.counted)).toBe('2.00');
    expect(sharePercent('en', numbers.draws, numbers.counted)).toBe('50%');
  });

  it("counts a cup's main competition only, and names the qualifying matches left out (T-1394)", () => {
    // The Champions League on 11 October 2026: 90 qualifying matches stored
    // with the 18 of the league phase's first matchday. "108 results" was the
    // two read as one season.
    const qualifying = Array.from({ length: 90 }, () =>
      fx({ status: 'finished', score: { home: 4, away: 0 }, qualifying: true }),
    );
    const leaguePhase = [
      ...Array.from({ length: 9 }, () =>
        fx({ status: 'finished', score: { home: 2, away: 1 }, qualifying: false }),
      ),
      ...Array.from({ length: 5 }, () =>
        fx({ status: 'finished', score: { home: 1, away: 1 }, qualifying: false }),
      ),
      ...Array.from({ length: 4 }, () =>
        fx({ status: 'finished', score: { home: 0, away: 2 }, qualifying: false }),
      ),
    ];
    const numbers = leagueNumbers([...qualifying, ...leaguePhase]);
    expect(numbers).toMatchObject({
      coverage: 'available',
      counted: 18,
      qualifying: 90,
      homeWins: 9,
      draws: 5,
      goalless: 0,
      goals: 45,
    });
    expect(perMatch('en', numbers.goals, numbers.counted)).toBe('2.50');
    expect(mainResults([...qualifying, ...leaguePhase])).toHaveLength(18);
    // A league season has no qualifying match: every result is counted.
    expect(mainResults(leaguePhase)).toHaveLength(18);
  });

  it('is not supplied without a scored result, never a row of noughts', () => {
    expect(leagueNumbers([]).coverage).toBe('not_supplied');
    expect(leagueNumbers([fx({ status: 'finished', score: null })]).coverage).toBe('not_supplied');
  });

  it('writes figures and the season label in Persian digits', () => {
    expect(perMatch('fa', 7, 4)).toBe('۱٫۷۵');
    expect(sharePercent('fa', 1, 4)).toMatch(/۲۵/);
    expect(seasonDigits('fa', '2026/27')).toBe('۲۰۲۶/۲۷');
    expect(seasonDigits('en', '2026/27')).toBe('2026/27');
  });
});

describe('the day of matches (T-1498)', () => {
  const season = (fixtures: SeasonFixture[], results: SeasonFixture[] = []) => ({
    fixtures,
    results,
  });

  it('takes the day of the next match in the reader’s zone, finished matches that day included', () => {
    const early = fx({ id: 'e', kickoff_at: '2026-10-25T13:00:00.000Z' });
    const late = fx({ id: 'l', kickoff_at: '2026-10-25T16:30:00.000Z' });
    const done = fx({
      id: 'd',
      kickoff_at: '2026-10-25T08:00:00.000Z',
      status: 'finished',
      score: { home: 1, away: 0 },
    });
    const tomorrow = fx({ id: 't', kickoff_at: '2026-10-26T19:00:00.000Z' });
    const day = nextMatchDay(season([late, early, tomorrow], [done]), 'Europe/London');
    expect(day?.day).toBe('2026-10-25');
    expect(day?.fixtures.map((f) => f.id)).toEqual(['d', 'e', 'l']);
  });

  it('reads the day in the reader’s zone: 23:30 in London is the next day in Tehran', () => {
    const f = fx({ kickoff_at: '2026-10-25T22:30:00.000Z' });
    expect(nextMatchDay(season([f]), 'Europe/London')?.day).toBe('2026-10-25');
    expect(nextMatchDay(season([f]), 'Asia/Tehran')?.day).toBe('2026-10-26');
  });

  it('lets a live match set the day, and never an old match the feed left scheduled', () => {
    // The API's word (T-1710, D-343), never the page's own clock.
    const stale = fx({
      id: 's',
      kickoff_at: '2026-10-20T13:00:00.000Z',
      freshness: 'awaiting_update',
    });
    const next = fx({ id: 'n', kickoff_at: '2026-10-28T13:00:00.000Z' });
    expect(nextMatchDay(season([stale, next]), 'UTC')?.day).toBe('2026-10-28');
    // Without the word the match is still to come: the page does not re-judge it.
    expect(nextMatchDay(season([{ ...stale, freshness: null }, next]), 'UTC')?.day).toBe(
      '2026-10-20',
    );
    const live = fx({ id: 'v', kickoff_at: '2026-10-25T08:30:00.000Z', status: 'live' });
    expect(nextMatchDay(season([live, next]), 'UTC')?.day).toBe('2026-10-25');
  });

  it('has no day when nothing is left to play', () => {
    const done = fx({ status: 'finished', score: { home: 0, away: 0 } });
    expect(nextMatchDay(season([], [done]), 'UTC')).toBeNull();
    expect(nextMatchDay(season([fx({ status: 'postponed' })]), 'UTC')).toBeNull();
  });

  it('gives the latest day of results before the match day, finished matches only', () => {
    const sat = (id: string, h: number) =>
      fx({
        id,
        kickoff_at: `2026-10-24T1${h}:00:00.000Z`,
        status: 'finished',
        score: { home: h, away: 0 },
      });
    const sun = fx({
      id: 'sun',
      kickoff_at: '2026-10-25T08:00:00.000Z',
      status: 'finished',
      score: { home: 2, away: 2 },
    });
    const off = fx({ id: 'off', kickoff_at: '2026-10-24T18:00:00.000Z', status: 'postponed' });
    const page = season([off], [sun, sat('b', 6), sat('a', 4)]);
    expect(lastResultDay(page, 'UTC', '2026-10-25')?.fixtures.map((f) => f.id)).toEqual(['a', 'b']);
    expect(lastResultDay(page, 'UTC', null)?.day).toBe('2026-10-25');
    expect(lastResultDay(season([]), 'UTC', null)).toBeNull();
  });
});

describe('the model in this league (T-1498)', () => {
  const metrics = (
    matches: number,
    over: Partial<PublicAccuracyPoint> = {},
  ): PublicAccuracyPoint => ({
    period: '2026-10',
    period_start: '2026-10-01',
    period_end: '2026-11-01',
    complete: true,
    forecasts: matches * 2,
    matches,
    coverage: matches === 0 ? 'not_supplied' : matches < 30 ? 'limited' : 'available',
    log_loss: matches === 0 ? null : 1,
    brier: matches === 0 ? null : 0.6,
    rps: matches === 0 ? null : 0.225,
    accuracy: matches === 0 ? null : 0.52,
    uniform_rps: matches === 0 ? null : 0.244,
    ...over,
  });
  const answer = (
    competitions: PublicModelAccuracyResponse['competitions'],
  ): PublicModelAccuracyResponse => ({
    period: 'month',
    minimum_matches: 30,
    reference: { uniform_log_loss: 1.0986, uniform_brier: 0.6667, uniform_accuracy: 1 / 3 },
    overall: {
      competition: null,
      model_versions: ['m@1'],
      total: metrics(40),
      points: [],
      calibration: { minimum_forecasts: 30, coverage: 'not_supplied', bins: [] },
    },
    competitions,
    versions: [],
    last_updated_at: '2026-10-25T06:00:00.000Z',
  });

  it('is unreachable when the answer did not come', () => {
    expect(leagueModel(null, 'c1')).toEqual({ state: 'unreachable' });
  });

  it('is not supplied for a league the model has not forecast, or has scored nothing in', () => {
    expect(leagueModel(answer([]), 'c1').state).toBe('not_supplied');
    const empty = answer([
      {
        competition: { id: 'c1', name: 'Premier League' },
        model_versions: [],
        total: metrics(0),
        points: [],
      },
    ]);
    expect(leagueModel(empty, 'c1').state).toBe('not_supplied');
  });

  it('takes the newest scored month, keeps every month newest first, and the league’s total', () => {
    const series = {
      competition: { id: 'c1', name: 'Premier League' },
      model_versions: ['dixon-coles-elo@0.6.0'],
      total: metrics(55),
      points: [
        metrics(30, { period: '2026-09', period_start: '2026-09-01' }),
        metrics(25, { period: '2026-10', period_start: '2026-10-01' }),
      ],
    };
    const model = leagueModel(answer([series]), 'c1');
    expect(model.state).toBe('scored');
    if (model.state !== 'scored') return;
    expect(model.latest.period).toBe('2026-10');
    expect(model.latest.coverage).toBe('limited');
    expect(model.months.map((m) => m.period)).toEqual(['2026-10', '2026-09']);
    expect(model.total.matches).toBe(55);
    expect(model.modelVersions).toEqual(['dixon-coles-elo@0.6.0']);
    // The answer is never mutated: its points stay oldest first.
    expect(series.points[0]!.period).toBe('2026-09');
  });

  describe('on one season’s page (T-1556, D-278)', () => {
    const series = {
      competition: { id: 'c1', name: 'Premier League' },
      model_versions: ['dixon-coles-elo@0.6.0'],
      total: metrics(70),
      points: [
        metrics(10, {
          period: '2026-05',
          period_start: '2026-05-01',
          accuracy: 0.4,
          rps: 0.25,
          uniform_rps: 0.24,
        }),
        metrics(30, {
          period: '2026-09',
          period_start: '2026-09-01',
          accuracy: 0.5,
          rps: 0.2,
          uniform_rps: 0.24,
        }),
        metrics(30, {
          period: '2026-10',
          period_start: '2026-10-01',
          accuracy: 0.6,
          rps: 0.22,
          uniform_rps: 0.25,
        }),
      ],
    };
    const current = { start_date: '2026-08-15', end_date: '2027-05-23' };
    const past = { start_date: '2025-08-16', end_date: '2026-05-24' };

    it('counts only the season’s months, and sums them into the season’s total', () => {
      const model = leagueModel(answer([series]), 'c1', current);
      expect(model.state).toBe('scored');
      if (model.state !== 'scored') return;
      expect(model.months.map((m) => m.period)).toEqual(['2026-10', '2026-09']);
      expect(model.total.matches).toBe(60);
      expect(model.total.coverage).toBe('available');
      expect(model.total.accuracy).toBeCloseTo(0.55, 10);
      expect(model.total.rps).toBeCloseTo(0.21, 10);
      expect(model.total.uniform_rps).toBeCloseTo(0.245, 10);
    });

    it('never shows an older season this month’s record', () => {
      const model = leagueModel(answer([series]), 'c1', past);
      expect(model.state).toBe('scored');
      if (model.state !== 'scored') return;
      expect(model.latest.period).toBe('2026-05');
      expect(model.total.matches).toBe(10);
      expect(model.total.coverage).toBe('limited');
      const before = { start_date: '2024-08-16', end_date: '2025-05-25' };
      expect(leagueModel(answer([series]), 'c1', before).state).toBe('not_supplied');
    });

    it('keeps the API’s own total when every month is the season’s', () => {
      const whole = { start_date: '2026-01-01', end_date: '2027-05-31' };
      const model = leagueModel(answer([series]), 'c1', whole);
      if (model.state !== 'scored') throw new Error('not scored');
      expect(model.total).toBe(series.total);
    });

    it('reads a month as the season’s when the two share a day, at both ends', () => {
      expect(monthInSeason('2026-08-01', current)).toBe(true);
      expect(monthInSeason('2027-05-01', current)).toBe(true);
      expect(monthInSeason('2026-07-01', current)).toBe(false);
      expect(monthInSeason('2027-06-01', current)).toBe(false);
    });

    it('sums nothing into nothing: no figure without a match', () => {
      expect(monthsTotal([])).toEqual({
        forecasts: 0,
        matches: 0,
        coverage: 'not_supplied',
        log_loss: null,
        brier: null,
        rps: null,
        accuracy: null,
        uniform_rps: null,
      });
    });
  });
});

describe('the season round by round (T-1636, D-298)', () => {
  const played = (over: Partial<SeasonFixture>) =>
    fx({ status: 'finished', score: { home: 1, away: 1 }, ...over });
  const mw = (round: number, kickoff: string, over: Partial<SeasonFixture> = {}) =>
    fx({ round: `Regular Season - ${round}`, kickoff_at: kickoff, ...over });

  it('groups every stored match by its round, results and fixtures alike, in the order played', () => {
    const r8 = played({ round: 'Regular Season - 8', kickoff_at: '2026-10-18T14:00:00.000Z' });
    const r9a = played({ round: 'Regular Season - 9', kickoff_at: '2026-10-24T14:00:00.000Z' });
    const r9b = mw(9, '2026-10-26T20:00:00.000Z');
    const r10 = mw(10, '2026-10-31T15:00:00.000Z');
    // Matchweek 9's match moved to after Matchweek 10 stays in Matchweek 9.
    const r9late = mw(9, '2026-11-04T19:30:00.000Z');
    const rounds = seasonRounds(
      'en',
      { results: [r9a, r8], fixtures: [r9b, r10, r9late] },
      'Europe/London',
    );
    expect(rounds.map((r) => [r.number, r.label, r.fixtures.map((f) => f.id)])).toEqual([
      [1, 'Matchweek 8', [r8.id]],
      [2, 'Matchweek 9', [r9a.id, r9b.id, r9late.id]],
      [3, 'Matchweek 10', [r10.id]],
    ]);
    expect(rounds[1]!.first).toBe(r9a.kickoff_at);
    expect(rounds[1]!.last).toBe(r9late.kickoff_at);
    expect(seasonRounds('fa', { results: [r8], fixtures: [] }, 'Asia/Tehran')[0]!.label).toBe(
      'هفته‌ی ۸',
    );
  });

  it('keeps a cup’s two legs in one round, and each stage’s rounds apart', () => {
    const stage = (id: string, name: string) => ({ id, name });
    const groups = stage('g', 'Group Stage');
    const knockout = stage('k', 'Knockout');
    const g1 = fx({
      stage: groups,
      round: 'Group Stage - 1',
      kickoff_at: '2026-09-16T19:00:00.000Z',
    });
    const g1b = fx({
      stage: groups,
      round: 'Group Stage - 1',
      kickoff_at: '2026-09-17T19:00:00.000Z',
    });
    const leg1 = fx({
      stage: knockout,
      round: 'Round of 16',
      kickoff_at: '2027-02-17T20:00:00.000Z',
    });
    const leg2 = fx({
      stage: knockout,
      round: 'Round of 16',
      kickoff_at: '2027-03-10T20:00:00.000Z',
    });
    // The same words in another stage are another round.
    const other = fx({
      stage: stage('q', 'Qualifying'),
      round: 'Round of 16',
      kickoff_at: '2026-07-01T18:00:00.000Z',
    });
    const rounds = seasonRounds(
      'en',
      { results: [], fixtures: [leg2, g1b, leg1, other, g1] },
      'UTC',
    );
    expect(rounds.map((r) => r.fixtures.map((f) => f.id))).toEqual([
      [other.id],
      [g1.id, g1b.id],
      [leg1.id, leg2.id],
    ]);
    expect(rounds[2]!.label).toBe('Round of 16');
    expect(roundDays(rounds[2]!, 'UTC').map((d) => d.day)).toEqual(['2027-02-17', '2027-03-10']);
  });

  it('groups matches stored without a round by their day in the reader’s zone, unnamed', () => {
    const late = fx({ round: null, stage: null, kickoff_at: '2026-10-25T22:30:00.000Z' });
    const next = fx({ round: null, stage: null, kickoff_at: '2026-10-26T12:00:00.000Z' });
    const london = seasonRounds('en', { results: [], fixtures: [late, next] }, 'Europe/London');
    expect(london.map((r) => [r.label, r.fixtures.length])).toEqual([
      [null, 1],
      [null, 1],
    ]);
    // 22:30 in London is 02:00 the next day in Tehran: the same day as the other.
    const tehran = seasonRounds('en', { results: [], fixtures: [late, next] }, 'Asia/Tehran');
    expect(tehran.map((r) => r.fixtures.length)).toEqual([2]);
  });

  it('opens on the round being played, else the next, else the last played', () => {
    const r8 = played({ round: 'Regular Season - 8', kickoff_at: '2026-10-18T14:00:00.000Z' });
    const r9 = played({ round: 'Regular Season - 9', kickoff_at: '2026-10-24T14:00:00.000Z' });
    const r9next = mw(9, '2026-10-26T20:00:00.000Z');
    const r10 = mw(10, '2026-10-31T15:00:00.000Z');
    const at = (fixtures: SeasonFixture[], results: SeasonFixture[]) =>
      defaultRound(seasonRounds('en', { results, fixtures }, 'UTC'))?.label;
    expect(at([r9next, r10], [r9, r8])).toBe('Matchweek 9');
    expect(at([r10], [r9, r8])).toBe('Matchweek 10');
    const live = mw(10, '2026-10-25T08:30:00.000Z', { status: 'live' });
    expect(at([r9next, live], [r9, r8])).toBe('Matchweek 10');
    // An old match the feed left "scheduled" does not pull the page back to its round.
    const stale = mw(7, '2026-10-11T14:00:00.000Z', { freshness: 'awaiting_update' });
    expect(at([stale, r10], [r9, r8])).toBe('Matchweek 10');
    // Nothing left to play: the last round with a result.
    expect(at([], [r9, r8])).toBe('Matchweek 9');
    expect(at([mw(11, '2026-11-07T15:00:00.000Z', { status: 'postponed' })], [r8])).toBe(
      'Matchweek 8',
    );
    expect(defaultRound([])).toBeNull();
  });

  // Persian Gulf Pro League 2026/27 as stored on 8 December (T-2053): nine
  // matches a round; Matchweek 11 played on 30-31 October but for three
  // matches moved to 12-14 December; Matchweek 13 with two postponed shells
  // still dated 19 November; Matchweeks 12-15 played; 16 and 17 to come. The
  // provider has published 17 of the 34 matchweeks.
  const iran = () => {
    const results: SeasonFixture[] = [];
    const fixtures: SeasonFixture[] = [];
    const add = (round: number, day: string, status: SeasonFixture['status'], count = 1) => {
      for (let i = 0; i < count; i += 1) {
        const f =
          status === 'finished'
            ? played({
                round: `Regular Season - ${round}`,
                kickoff_at: `2026-${day}T13:00:00.000Z`,
              })
            : mw(round, `2026-${day}T13:00:00.000Z`, { status });
        (status === 'finished' ? results : fixtures).push(f);
      }
    };
    add(10, '10-25', 'finished', 9);
    add(11, '10-30', 'finished', 6);
    add(11, '12-12', 'scheduled', 2);
    add(11, '12-14', 'scheduled', 1);
    add(12, '11-06', 'finished', 9);
    add(13, '11-19', 'postponed', 2);
    add(13, '11-20', 'finished', 7);
    add(14, '11-27', 'finished', 9);
    add(15, '12-04', 'finished', 9);
    add(16, '12-17', 'scheduled', 9);
    add(17, '12-23', 'scheduled', 9);
    return { results, fixtures };
  };

  it('opens on the current matchweek, not on one the season has moved past (T-2053)', () => {
    const page = iran();
    const rounds = seasonRounds('en', page, 'Asia/Tehran');
    expect(rounds.map((r) => r.label)).toEqual(
      [10, 11, 12, 13, 14, 15, 16, 17].map((n) => `Matchweek ${n}`),
    );
    const opening = defaultRound(rounds);
    expect(opening?.label).toBe('Matchweek 16');
    // The header names the same round.
    expect(currentMatchweek('en', page)?.label).toBe('Matchweek 16');
    // The latest results are Matchweek 15's, not those of 25 October.
    const before = resultsBefore(opening, page, 'Asia/Tehran');
    expect(before).toBe('2026-12-17');
    expect(lastResultDay(page, 'Asia/Tehran', before)?.day).toBe('2026-12-04');
    // Matchweek 11 keeps its three catch-up matches, one picker step away.
    expect(rounds[1]!.fixtures.filter((f) => f.status === 'scheduled')).toHaveLength(3);
    // A catch-up match being played opens its round, and the latest results
    // card still shows the season's latest results (rev-2026-12-07-10).
    const live = mw(11, '2026-12-12T13:00:00.000Z', { status: 'live' });
    const playing = { ...page, fixtures: [...page.fixtures, live] };
    const playingRounds = seasonRounds('en', playing, 'Asia/Tehran');
    const liveOpening = defaultRound(playingRounds);
    expect(liveOpening?.label).toBe('Matchweek 11');
    const liveBefore = resultsBefore(liveOpening, playing, 'Asia/Tehran', playingRounds);
    expect(liveBefore).toBe('2026-12-12');
    expect(lastResultDay(playing, 'Asia/Tehran', liveBefore)?.day).toBe('2026-12-04');
    // With nothing else to come, the catch-up matches open their round, and
    // the card is the latest results, not 25 October.
    const onlyCatchUp = {
      ...page,
      fixtures: page.fixtures.filter((f) => f.round === 'Regular Season - 11'),
    };
    const catchUpRounds = seasonRounds('en', onlyCatchUp, 'Asia/Tehran');
    const catchUpOpening = defaultRound(catchUpRounds);
    expect(catchUpOpening?.label).toBe('Matchweek 11');
    expect(currentMatchweek('en', onlyCatchUp)?.label).toBe('Matchweek 11');
    const catchUpBefore = resultsBefore(catchUpOpening, onlyCatchUp, 'Asia/Tehran', catchUpRounds);
    expect(lastResultDay(onlyCatchUp, 'Asia/Tehran', catchUpBefore)?.day).toBe('2026-12-04');
    // The current round's card is unchanged by the rounds: the day before it.
    expect(resultsBefore(opening, page, 'Asia/Tehran', rounds)).toBe('2026-12-17');
  });

  it('never lets another family’s complete round move a split league’s round past (rev-2026-12-07-09)', () => {
    const split = (name: string, round: number, kickoff: string, status: SeasonFixture['status']) =>
      fx({
        stage: { id: 'st', name: 'Regular Season' },
        round: `${name} - ${round}`,
        kickoff_at: kickoff,
        status,
        ...(status === 'finished' ? { score: { home: 1, away: 0 } } : {}),
      });
    // Championship Round 1: two played on Saturday, one on Sunday; Relegation
    // Round 1 all played on Saturday afternoon; Round 2 of both next week.
    const results = [
      split('Championship Round', 1, '2027-03-13T12:00:00.000Z', 'finished'),
      split('Championship Round', 1, '2027-03-13T12:00:00.000Z', 'finished'),
      split('Relegation Round', 1, '2027-03-13T14:00:00.000Z', 'finished'),
      split('Relegation Round', 1, '2027-03-13T14:00:00.000Z', 'finished'),
    ];
    const fixtures = [
      split('Championship Round', 1, '2027-03-14T15:00:00.000Z', 'scheduled'),
      split('Championship Round', 2, '2027-03-20T12:00:00.000Z', 'scheduled'),
      split('Relegation Round', 2, '2027-03-20T14:00:00.000Z', 'scheduled'),
    ];
    const rounds = seasonRounds('en', { results, fixtures }, 'UTC');
    const opening = defaultRound(rounds);
    expect(opening?.fixtures.map((f) => f.round)).toContain('Championship Round - 1');
    expect(currentMatchweek('en', { results, fixtures })?.fixtures[0]?.round).toBe(
      'Championship Round - 1',
    );
  });

  it('orders "Matchday", "Round" and "Matchweek" rounds by number, never "Round of 16" (T-2053)', () => {
    const at = (round: string, day: string, status: SeasonFixture['status'] = 'finished') =>
      fx({ round, kickoff_at: `2026-${day}T15:00:00.000Z`, status });
    for (const word of ['Matchday', 'Round', 'Matchweek']) {
      const rounds = seasonRounds(
        'en',
        {
          results: [at(`${word} 6`, '10-04'), at(`${word} 8`, '10-18'), at(`${word} 7`, '10-25')],
          fixtures: [at(`${word} 7`, '11-01', 'scheduled'), at(`${word} 9`, '11-08', 'scheduled')],
        },
        'UTC',
      );
      expect(rounds.map((r) => r.fixtures[0]!.round)).toEqual(
        [6, 7, 8, 9].map((n) => `${word} ${n}`),
      );
      // Matchweek 7's late match is a catch-up: Round 9 is the current one.
      expect(defaultRound(rounds)?.fixtures[0]!.round).toBe(`${word} 9`);
    }
    const cup = seasonRounds(
      'en',
      {
        results: [at('Round of 32', '10-01'), at('Round of 16', '11-01')],
        fixtures: [at('Round of 32', '11-20', 'scheduled')],
      },
      'UTC',
    );
    expect(cup.map((r) => r.fixtures[0]!.round)).toEqual(['Round of 32', 'Round of 16']);
    // A cup round is never moved past: its match to come opens it.
    expect(defaultRound(cup)?.fixtures[0]!.round).toBe('Round of 32');
  });

  it('lists a matchweek played weeks late in its number’s place (T-2053, UAE Pro League)', () => {
    // UAE Pro League 2026/27: Matchweek 7's first match was played on 28
    // November, the other six moved to 29-30 December; Matchweeks 8-10 played.
    const r = (n: number, day: string, status: SeasonFixture['status'] = 'finished') =>
      status === 'finished'
        ? played({ round: `Regular Season - ${n}`, kickoff_at: `2026-${day}T13:00:00.000Z` })
        : mw(n, `2026-${day}T13:00:00.000Z`, { status });
    const results = [r(6, '10-16'), r(8, '11-07'), r(9, '11-19'), r(7, '11-28'), r(10, '12-03')];
    const fixtures = [
      r(11, '12-12', 'scheduled'),
      r(12, '12-23', 'scheduled'),
      r(7, '12-29', 'scheduled'),
    ];
    const rounds = seasonRounds('en', { results, fixtures }, 'Asia/Dubai');
    expect(rounds.map((x) => [x.number, x.label])).toEqual(
      [6, 7, 8, 9, 10, 11, 12].map((n, i) => [i + 1, `Matchweek ${n}`]),
    );
    expect(defaultRound(rounds)?.label).toBe('Matchweek 11');
    // Before 11 December Matchweek 11 is the next round as before.
    expect(currentMatchweek('en', { results, fixtures })?.label).toBe('Matchweek 11');
  });

  it('never skips a round because a match of the next one was brought forward (T-2053)', () => {
    // Matchweek 16's match played early, during Matchweek 14's week.
    const early = played({ round: 'Regular Season - 16', kickoff_at: '2026-11-25T19:00:00.000Z' });
    const r14 = played({ round: 'Regular Season - 14', kickoff_at: '2026-11-22T15:00:00.000Z' });
    const r15a = played({ round: 'Regular Season - 15', kickoff_at: '2026-11-29T15:00:00.000Z' });
    const r15b = mw(15, '2026-11-30T20:00:00.000Z');
    const r16 = mw(16, '2026-12-05T15:00:00.000Z');
    const rounds = seasonRounds(
      'en',
      { results: [r14, early, r15a], fixtures: [r15b, r16] },
      'UTC',
    );
    expect(rounds.map((x) => x.label)).toEqual(['Matchweek 14', 'Matchweek 15', 'Matchweek 16']);
    expect(defaultRound(rounds)?.label).toBe('Matchweek 15');
    // Matchweek 15 complete: Matchweek 16, brought-forward match and all.
    const done = played({ ...r15b, status: 'finished' });
    expect(
      defaultRound(
        seasonRounds('en', { results: [r14, early, r15a, done], fixtures: [r16] }, 'UTC'),
      )?.label,
    ).toBe('Matchweek 16');
  });

  describe('the matches put off from earlier rounds (T-2393, D-640)', () => {
    // The Persian Gulf Pro League on 28 December 2026: the page opens on
    // Matchweek 18, on 12 January, and two of Matchweek 13 are played tomorrow.
    const done = (n: number, at: string) =>
      played({ round: `Regular Season - ${n}`, kickoff_at: at });
    const results = [
      done(17, '2026-12-24T13:00:00.000Z'),
      done(17, '2026-12-24T15:00:00.000Z'),
      done(16, '2026-12-18T13:00:00.000Z'),
      done(13, '2026-11-19T13:00:00.000Z'),
    ];
    const khorramabad = mw(13, '2026-12-29T12:00:00.000Z', { id: 'cu1' });
    const babak = mw(13, '2026-12-29T14:00:00.000Z', { id: 'cu2' });
    const january = mw(18, '2027-01-12T13:00:00.000Z', { id: 'n1' });
    const at = (fixtures: SeasonFixture[]) =>
      seasonRounds('en', { results, fixtures }, 'Asia/Tehran');
    const ids = (rounds: ReturnType<typeof at>, shown = defaultRound(rounds)) =>
      catchUpMatches(rounds, shown).map((m) => [m.round.label, m.fixture.id]);

    it('lists what is played before the round the page opens on, with its own round', () => {
      const rounds = at([khorramabad, babak, january]);
      expect(defaultRound(rounds)?.label).toBe('Matchweek 18');
      expect(ids(rounds)).toEqual([
        ['Matchweek 13', 'cu1'],
        ['Matchweek 13', 'cu2'],
      ]);
      expect(catchUpGroups(catchUpMatches(rounds, defaultRound(rounds)), 'Asia/Tehran')).toEqual([
        { day: '2026-12-29', round: expect.anything(), fixtures: [khorramabad, babak] },
      ]);
    });

    it('leaves out one played after that round begins, one with no date, and one gone quiet', () => {
      const later = mw(13, '2027-01-20T13:00:00.000Z', { id: 'later' });
      const postponed = mw(13, '2026-12-29T12:00:00.000Z', { id: 'off', status: 'postponed' });
      const quiet = mw(16, '2026-12-27T12:00:00.000Z', {
        id: 'quiet',
        freshness: 'awaiting_update',
      });
      expect(ids(at([later, postponed, quiet, january]))).toEqual([]);
    });

    it('has none in a week with nothing put off', () => {
      expect(ids(at([january]))).toEqual([]);
      expect(catchUpMatches([], null)).toEqual([]);
    });

    it('leaves out the round shown, and keeps the others put off, while one is being played', () => {
      const live = mw(13, '2026-12-29T12:00:00.000Z', { id: 'live', status: 'live' });
      const other = mw(16, '2026-12-30T12:00:00.000Z', { id: 'other' });
      const rounds = at([live, other, january]);
      expect(defaultRound(rounds)?.label).toBe('Matchweek 13');
      expect(ids(rounds)).toEqual([['Matchweek 16', 'other']]);
    });

    it('lists every other one when only matches put off are left', () => {
      const other = mw(16, '2027-02-02T12:00:00.000Z', { id: 'other' });
      const rounds = at([khorramabad, other]);
      expect(defaultRound(rounds)?.label).toBe('Matchweek 13');
      expect(ids(rounds)).toEqual([['Matchweek 16', 'other']]);
    });

    it('does not take a round for played by the one match brought forward from it', () => {
      const week = (n: number, day: number, size: number) =>
        Array.from({ length: size }, (_, i) =>
          mw(n, `2027-01-${day}T1${i}:00:00.000Z`, { id: `w${n}-${i}` }),
        );
      const early = done(20, '2026-12-20T13:00:00.000Z');
      const off = Array.from({ length: 3 }, (_, i) =>
        mw(20, '2027-01-26T13:00:00.000Z', { id: `off${i}`, status: 'postponed' }),
      );
      const coming = [...week(18, 12, 4), ...week(19, 19, 4)];
      // Stored alone, or with the rest of its round postponed and one after it to come.
      for (const more of [[], [...off, ...week(21, 30, 4)]]) {
        const rounds = seasonRounds(
          'en',
          { results: [early], fixtures: [...coming, ...more] },
          'Asia/Tehran',
        );
        expect(defaultRound(rounds)?.label).toBe('Matchweek 18');
        expect(ids(rounds)).toEqual([]);
      }
    });

    it('measures a round by the usual one, not by one unusually large', () => {
      const large = Array.from({ length: 12 }, (_, i) =>
        played({ round: 'Regular Season - 5', kickoff_at: `2026-09-1${i % 10}T13:00:00.000Z` }),
      );
      const rounds = seasonRounds(
        'en',
        { results: [...results, ...large], fixtures: [khorramabad, babak, january] },
        'Asia/Tehran',
      );
      expect(defaultRound(rounds)?.label).toBe('Matchweek 18');
      expect(ids(rounds)).toHaveLength(2);
    });

    it('opens on the current round while it and a match put off are both being played', () => {
      const late = mw(13, '2027-01-12T12:00:00.000Z', { id: 'late', status: 'live' });
      const own = mw(18, '2027-01-12T13:00:00.000Z', { id: 'own', status: 'live' });
      const fixtures = [late, own, mw(18, '2027-01-13T13:00:00.000Z')];
      const rounds = at(fixtures);
      expect(defaultRound(rounds)?.label).toBe('Matchweek 18');
      // The header names the same round.
      expect(currentMatchweek('en', { results, fixtures })?.label).toBe('Matchweek 18');
      expect(ids(rounds)).toEqual([['Matchweek 13', 'late']]);
    });

    it('stands over the round the page opens on, never over another or over results', () => {
      const page = { results, fixtures: [khorramabad, babak, january] };
      const rounds = seasonRounds('en', page, 'Asia/Tehran');
      const opening = defaultRound(rounds)!;
      const other = rounds.find((r) => r.label === 'Matchweek 17')!;
      const over = (...args: Parameters<typeof catchUpsOver>) =>
        catchUpsOver(...args).map((m) => m.fixture.id);
      const list = (view: 'upcoming' | 'results', asked: number | null = null) =>
        matchList(view, rounds, page, asked);
      expect(over('overview', rounds, opening, null)).toEqual(['cu1', 'cu2']);
      expect(over('overview', rounds, other, null)).toEqual([]);
      expect(over('matches', rounds, opening, list('upcoming'))).toEqual(['cu1', 'cu2']);
      const thirteen = rounds.find((r) => r.label === 'Matchweek 13')!;
      expect(over('matches', rounds, opening, list('upcoming', thirteen.number))).toEqual([]);
      expect(over('matches', rounds, opening, list('results'))).toEqual([]);
      expect(over('table', [], null, null)).toEqual([]);
    });
  });

  it('counts the latest results back from the round opened on, or shows the last ones', () => {
    const r8 = played({ round: 'Regular Season - 8', kickoff_at: '2026-10-18T14:00:00.000Z' });
    const r9 = played({ round: 'Regular Season - 9', kickoff_at: '2026-10-24T14:00:00.000Z' });
    const r9next = mw(9, '2026-10-26T20:00:00.000Z');
    const open = { results: [r9, r8], fixtures: [r9next] };
    const opening = defaultRound(seasonRounds('en', open, 'UTC'));
    // Matchweek 9 still has a match to play: the results card is the day before it.
    expect(resultsBefore(opening, open, 'UTC')).toBe('2026-10-24');
    expect(lastResultDay(open, 'UTC', resultsBefore(opening, open, 'UTC'))?.day).toBe('2026-10-18');
    // Nothing left to play: the last results, never "no results" (rule 3).
    const closed = { results: [r9, r8], fixtures: [] };
    const last = defaultRound(seasonRounds('en', closed, 'UTC'));
    expect(resultsBefore(last, closed, 'UTC')).toBeNull();
    expect(lastResultDay(closed, 'UTC', resultsBefore(last, closed, 'UTC'))?.day).toBe(
      '2026-10-24',
    );
    expect(resultsBefore(null, { results: [], fixtures: [] }, 'UTC')).toBeNull();
  });

  it('reads `?round=` as a round of this season, and links one keeping the season', () => {
    expect(readRoundParam({ round: '9' }, 38)).toBe(9);
    expect(readRoundParam({ round: ['3', '4'] }, 38)).toBe(3);
    for (const raw of ['0', '39', '-1', '9a', '', '09', '1e1']) {
      expect(readRoundParam({ round: raw }, 38)).toBeNull();
    }
    expect(readRoundParam({}, 38)).toBeNull();
    expect(roundHref('en', 'c', { id: 's', is_current: true }, 9)).toBe(
      '/en/competition/c?round=9#match-day',
    );
    expect(roundHref('fa', 'c', { id: 's1', is_current: false }, 2)).toBe(
      '/fa/competition/c?season=s1&round=2#match-day',
    );
  });

  it('lists a round too large to show at once a week at a time (T-2073)', () => {
    // Friendlies 2026: one provider round of 390 matches. Here 71 over three
    // weeks, a Sunday-evening match in UTC falling on Monday in Tehran.
    const friendly = { id: 'fr', name: 'Club Friendlies' };
    const at = (day: number, hour = 16) => new Date(Date.UTC(2026, 6, day, hour)).toISOString();
    const days = [6, 7, 8, 13, 14, 15, 20];
    const fixtures = Array.from({ length: 70 }, (_, i) =>
      fx({ round: 'Club Friendlies 1', stage: friendly, kickoff_at: at(days[i % 7]!) }),
    );
    fixtures.push(fx({ round: 'Club Friendlies 1', stage: friendly, kickoff_at: at(19, 21) }));
    const page = { results: [], fixtures };
    const utc = seasonRounds('en', page, 'UTC');
    expect(utc.map((r) => r.fixtures.length)).toEqual([30, 31, 10]);
    expect(utc.map((r) => r.number)).toEqual([1, 2, 3]);
    expect(utc.every((r) => r.week === true)).toBe(true);
    expect(utc[1]!.first).toBe(at(13));
    expect(utc[1]!.last).toBe(at(19, 21));
    // The week is the reader's: Sunday 19 July 21:00 UTC is Monday 20 July in Tehran.
    const tehran = seasonRounds('en', page, 'Asia/Tehran');
    expect(tehran.map((r) => r.fixtures.length)).toEqual([30, 30, 11]);
    expect(tehran[2]!.first).toBe(at(19, 21));
    // At the limit a round stays whole, and a regular round has no week mark.
    const whole = seasonRounds(
      'en',
      { results: [], fixtures: fixtures.slice(0, ROUND_SPLIT_AT) },
      'UTC',
    );
    expect(whole).toHaveLength(1);
    expect(whole[0]!.week).toBeUndefined();
  });
});

describe('the Matches tab, one round at a time (T-1762, D-378)', () => {
  const at = (day: string) => `${day}T15:00:00.000Z`;
  const r9 = [1, 2].map(() =>
    fx({
      round: 'Regular Season - 9',
      kickoff_at: at('2026-10-24'),
      status: 'finished',
      score: { home: 1, away: 0 },
    }),
  );
  const r10done = fx({
    round: 'Regular Season - 10',
    kickoff_at: at('2026-10-30'),
    status: 'finished',
    score: { home: 0, away: 0 },
  });
  const r10next = fx({ round: 'Regular Season - 10', kickoff_at: at('2026-10-31') });
  const r11 = [fx({ round: 'Regular Season - 11', kickoff_at: at('2026-11-07') })];
  const page = { results: [r10done, ...r9], fixtures: [r10next, ...r11] };
  const rounds = seasonRounds('en', page, 'UTC');

  it('reads `?view=`: results, else upcoming', () => {
    expect(readViewParam({ view: 'results' })).toBe('results');
    expect(readViewParam({ view: 'upcoming' })).toBe('upcoming');
    expect(readViewParam({ view: ['results', 'x'] })).toBe('results');
    expect(readViewParam({ view: 'all' })).toBe('upcoming');
    expect(readViewParam({})).toBe('upcoming');
    // An old Hybrid address to the results lands on them.
    expect(readViewParam({ tab: 'results' })).toBe('results');
    expect(readViewParam({ tab: 'fixtures' })).toBe('upcoming');
    expect(readViewParam({ tab: 'results', view: 'upcoming' })).toBe('upcoming');
  });

  it('opens Upcoming at the Overview’s round, holding only that round’s matches to come', () => {
    const list = matchList('upcoming', rounds, page, null);
    expect(list.round).toBe(defaultRound(rounds));
    expect(list.round?.number).toBe(2);
    expect(list.fixtures).toEqual([r10next]);
    expect(list.rounds.map((r) => r.number)).toEqual([2, 3]);
  });

  it('opens Results at the round of the latest result, holding only its results', () => {
    const list = matchList('results', rounds, page, null);
    expect(list.round?.number).toBe(2);
    expect(list.fixtures).toEqual([r10done]);
    expect(list.rounds.map((r) => r.number)).toEqual([1, 2]);
  });

  it('opens the round asked for when the list holds it, else its own', () => {
    expect(matchList('results', rounds, page, 1).round?.number).toBe(1);
    expect(matchList('results', rounds, page, 3).round?.number).toBe(2);
    expect(matchList('upcoming', rounds, page, 3).round?.number).toBe(3);
    expect(matchList('upcoming', rounds, page, 1).round?.number).toBe(2);
  });

  it('holds no round when its list is empty', () => {
    expect(matchList('upcoming', [], { results: [] }, null)).toEqual({
      view: 'upcoming',
      rounds: [],
      round: null,
      fixtures: [],
    });
    const notYet = { results: [], fixtures: r11 };
    expect(matchList('results', seasonRounds('en', notYet, 'UTC'), notYet, null).round).toBeNull();
  });

  it('never opens Upcoming on a round of void matches alone (code review, 2026-11-07)', () => {
    // The season is over but for a postponed match of round 3.
    const late = fx({
      round: 'Regular Season - 3',
      kickoff_at: at('2026-09-01'),
      status: 'postponed',
    });
    const done = { results: r9, fixtures: [late] };
    const seasonEnd = seasonRounds('en', done, 'UTC');
    const list = matchList('upcoming', seasonEnd, done, null);
    // No round to open on; the picker still lists round 3, which `?round=` opens.
    expect(list.round).toBeNull();
    expect(list.fixtures).toEqual([]);
    expect(list.rounds.map((r) => r.label)).toEqual(['Matchweek 3']);
    expect(matchList('upcoming', seasonEnd, done, 1).fixtures).toEqual([late]);
    // Mid-season, a leftover cancelled or awaiting match never sets the round
    // either: Upcoming opens on the round of the next match to be played.
    for (const left of [
      fx({ round: 'Regular Season - 3', kickoff_at: at('2026-09-01'), status: 'cancelled' }),
      fx({
        round: 'Regular Season - 3',
        kickoff_at: at('2026-09-01'),
        freshness: 'awaiting_update',
      }),
    ]) {
      const running = { results: r9, fixtures: [left, ...r11] };
      const opened = matchList('upcoming', seasonRounds('en', running, 'UTC'), running, null);
      expect(opened.round?.label).toBe('Matchweek 11');
      expect(opened.rounds.map((r) => r.label)).toEqual(['Matchweek 3', 'Matchweek 11']);
    }
  });

  it('asks the model only about a match being played or still to come (T-1710)', () => {
    expect(stillToCome(fx({ status: 'scheduled' }))).toBe(true);
    expect(stillToCome(fx({ status: 'live' }))).toBe(true);
    for (const status of ['postponed', 'cancelled', 'abandoned', 'finished', 'suspended']) {
      expect(stillToCome(fx({ status }))).toBe(false);
    }
    expect(stillToCome(fx({ status: 'scheduled', freshness: 'awaiting_update' }))).toBe(false);
  });

  it('counts on Upcoming neither a settled-unplayed nor a postponed match (T-2035, T-2073)', () => {
    for (const status of ['scheduled', 'live', 'suspended']) {
      expect(countedUpcoming(fx({ status }))).toBe(true);
    }
    for (const status of ['postponed', 'cancelled', 'abandoned', 'awarded']) {
      expect(countedUpcoming(fx({ status }))).toBe(false);
    }
  });

  it('links a list and its rounds, and a knockout round’s chip, keeping the season', () => {
    const current = { id: 's2', is_current: true };
    const old = { id: 's1', is_current: false };
    expect(matchesHref('en', 'c', current, 'results')).toBe(
      '/en/competition/c?tab=matches&view=results',
    );
    expect(matchesHref('fa', 'c', old, 'upcoming', 10)).toBe(
      '/fa/competition/c?season=s1&tab=matches&view=upcoming&round=10',
    );
    expect(stageHref('en', 'c', old, 'quarter_final')).toBe(
      '/en/competition/c?season=s1&tab=table&stage=quarter_final#bracket',
    );
  });

  it('says a table is missing only for a season with knockout rounds and no table (D13)', () => {
    const cup = (over: Partial<Shape>): Shape => ({
      table: covered<TableRow[]>([]),
      group_tables: null,
      bracket: { rounds: [] },
      competition: { kind: 'cup' },
      ...over,
    });
    expect(tableMissing(cup({}))).toBe(true);
    expect(tableMissing(cup({ table: covered([row('x')]) }))).toBe(false);
    expect(tableMissing(cup({ group_tables: covered([]) }))).toBe(false);
    // A domestic cup has no bracket: no table, and nothing missing.
    expect(tableMissing(cup({ bracket: null }))).toBe(false);
  });
});

describe('seasonOutlook (T-2009, readiness 846499ba)', () => {
  const NOW = Date.parse('2026-12-02T12:00:00Z');
  const season = (over: { end_date?: string; is_current?: boolean } = {}) => ({
    id: SEASON,
    label: '2026/27',
    start_date: '2026-07-01',
    end_date: '2027-05-31',
    is_current: true,
    stages: [],
    ...over,
  });
  const played = fx({
    status: 'finished',
    kickoff_at: '2026-11-28T15:00:00Z',
    score: { home: 1, away: 0 },
  });

  it('adds nothing while a match is live or one is to come within 14 days', () => {
    const live = fx({ status: 'live', kickoff_at: '2026-12-02T11:00:00Z' });
    expect(seasonOutlook({ season: season(), results: [played], fixtures: [live] }, NOW)).toEqual({
      state: 'soon',
    });
    const near = fx({ kickoff_at: '2026-12-16T11:59:00Z' });
    expect(seasonOutlook({ season: season(), results: [], fixtures: [near] }, NOW)).toEqual({
      state: 'soon',
    });
  });

  it('names the stored kick-off of the next match when it is further than 14 days away', () => {
    const later = fx({ kickoff_at: '2027-01-16T15:00:00Z' });
    const evenLater = fx({ kickoff_at: '2027-02-06T15:00:00Z' });
    expect(
      seasonOutlook({ season: season(), results: [played], fixtures: [evenLater, later] }, NOW),
    ).toEqual({ state: 'next', at: '2027-01-16T15:00:00Z' });
  });

  it('never takes a postponed match or one awaiting an update as the next one', () => {
    const postponed = fx({ status: 'postponed', kickoff_at: '2026-12-05T15:00:00Z' });
    const awaiting = fx({ kickoff_at: '2026-12-01T15:00:00Z', freshness: 'awaiting_update' });
    const later = fx({ kickoff_at: '2027-03-24T15:00:00Z' });
    expect(
      seasonOutlook(
        { season: season(), results: [played], fixtures: [postponed, awaiting, later] },
        NOW,
      ),
    ).toEqual({ state: 'next', at: '2027-03-24T15:00:00Z' });
  });

  it('says no match is scheduled while the season is still running by its dates', () => {
    const postponed = fx({ status: 'postponed', kickoff_at: '2026-01-13T15:00:00Z' });
    expect(
      seasonOutlook({ season: season(), results: [played], fixtures: [postponed] }, NOW),
    ).toEqual({ state: 'none', postponed: 1, suspended: 0, awaiting: 0 });
    // A season with no result yet is never called finished.
    expect(
      seasonOutlook(
        {
          season: season({ end_date: '2026-06-30' }),
          results: [],
          fixtures: [fx({ status: 'cancelled' })],
        },
        NOW,
      ),
    ).toEqual({ state: 'none', postponed: 0, suspended: 0, awaiting: 0 });
  });

  it('never calls a season over while a match of it is pending: the Hazfi case', () => {
    // Hazfi Cup 2025/26 as stored: current, its dates over, the Round of 16
    // played but one match postponed in January with no new date.
    const hazfi = { ...season({ end_date: '2026-06-30' }), label: '2025/26' };
    const postponed = fx({ status: 'postponed', kickoff_at: '2026-01-13T15:00:00Z' });
    expect(seasonOutlook({ season: hazfi, results: [played], fixtures: [postponed] }, NOW)).toEqual(
      { state: 'none', postponed: 1, suspended: 0, awaiting: 0 },
    );
    // A past season too, and a suspended match or one awaiting an update
    // blocks it the same way, counted as postponed only when it is one.
    expect(
      seasonOutlook(
        {
          season: season({ is_current: false }),
          results: [played],
          fixtures: [postponed, fx({ status: 'postponed' })],
        },
        NOW,
      ),
    ).toEqual({ state: 'none', postponed: 2, suspended: 0, awaiting: 0 });
    const suspended = fx({ status: 'suspended', kickoff_at: '2026-05-01T15:00:00Z' });
    const awaiting = fx({ kickoff_at: '2026-05-20T15:00:00Z', freshness: 'awaiting_update' });
    // Each counted by its own kind, the reason said beside "No match scheduled".
    expect(seasonOutlook({ season: hazfi, results: [played], fixtures: [suspended] }, NOW)).toEqual(
      { state: 'none', postponed: 0, suspended: 1, awaiting: 0 },
    );
    expect(
      seasonOutlook({ season: hazfi, results: [played], fixtures: [awaiting, postponed] }, NOW),
    ).toEqual({ state: 'none', postponed: 1, suspended: 0, awaiting: 1 });
    // Cancelled, abandoned and awarded matches are settled: the season is over.
    for (const status of ['cancelled', 'abandoned', 'awarded'] as const)
      expect(
        seasonOutlook({ season: hazfi, results: [played], fixtures: [fx({ status })] }, NOW),
      ).toEqual({ state: 'finished' });
  });

  it('says the season is finished once nothing is left and its dates are over, or it is a past one', () => {
    expect(
      seasonOutlook(
        { season: season({ end_date: '2026-11-30' }), results: [played], fixtures: [] },
        NOW,
      ),
    ).toEqual({ state: 'finished' });
    // The last day itself still counts as the season.
    expect(
      seasonOutlook(
        { season: season({ end_date: '2026-12-02' }), results: [played], fixtures: [] },
        NOW,
      ),
    ).toEqual({ state: 'none', postponed: 0, suspended: 0, awaiting: 0 });
    expect(
      seasonOutlook(
        { season: season({ is_current: false }), results: [played], fixtures: [] },
        NOW,
      ),
    ).toEqual({ state: 'finished' });
  });

  it('says nothing for a season with no match stored', () => {
    expect(seasonOutlook({ season: season(), results: [], fixtures: [] }, NOW)).toBeNull();
  });
});

describe("an editor's stage names the round on the competition page (T-2191, D-480)", () => {
  const first = { id: 'p1', name: 'First Round Proper', source: 'editor' as const };
  const second = { id: 'p2', name: 'Second Round Proper', source: 'editor' as const };
  const r1 = fx({
    status: 'finished',
    score: { home: 2, away: 1 },
    round: '1/128-finals',
    stage: first,
    kickoff_at: '2026-11-08T15:00:00.000Z',
  });
  const r2 = fx({ round: 'Round of 128', stage: second, kickoff_at: '2026-12-06T15:00:00.000Z' });

  it("labels each round by the editor's stage alone, never the feed's round beside it", () => {
    const page = { results: [r1], fixtures: [r2] };
    expect(currentMatchweek('en', page)?.label).toBe('Second Round Proper');
    expect(currentMatchweek('fa', page)?.label).toBe('دور دوم اصلی');
    expect(seasonRounds('en', page, 'Europe/London').map((r) => r.label)).toEqual([
      'First Round Proper',
      'Second Round Proper',
    ]);
    expect(seasonRounds('fa', page, 'Asia/Tehran').map((r) => r.label)).toEqual([
      'دور اول اصلی',
      'دور دوم اصلی',
    ]);
  });

  it("keeps the feed's round beside a stage the feed linked", () => {
    const fed = fx({
      round: 'Round of 128',
      stage: { id: 'p2', name: 'Second Round Proper', source: 'provider' },
      kickoff_at: '2026-12-06T15:00:00.000Z',
    });
    expect(currentMatchweek('en', { results: [], fixtures: [fed] })?.label).toBe(
      'Second Round Proper · Round of 128',
    );
  });
});
