import type { SeasonFixture } from '@fmip/contracts';
import { LEAGUE_ZONE_KINDS } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import {
  competitionQuery,
  fixtureLine,
  formLine,
  formatFixtureDate,
  leadersHref,
  liveForTable,
  nextMatches,
  readMinMinutesParam,
  readSeasonParam,
  seasonHref,
  ZONE_KEY,
  ZONE_MARK,
  zoneBand,
  zonesAbsentLine,
} from './competition';
import { t } from '@/i18n/messages';

const ID = '00000000-0000-4000-8000-000000000302';

const fixture = (over: Partial<SeasonFixture> = {}): SeasonFixture => ({
  id: 'f1',
  kickoff_at: '2025-09-01T15:00:00.000Z',
  status: 'finished',
  round: null,
  stage: null,
  home: { id: 'a', name: 'Test Alpha', short_name: 'ALP' },
  away: { id: 'b', name: 'Test Beta', short_name: null },
  score: { home: 3, away: 1 },
  ...over,
});

describe('each club’s next match (T-2096)', () => {
  const now = Date.parse('2026-12-29T12:00:00.000Z');
  const at = (id: string, kickoff_at: string, over: Partial<SeasonFixture> = {}) =>
    fixture({ id, kickoff_at, status: 'scheduled', score: null, ...over });

  it('is the soonest one still to come, for both sides, whatever the list’s order', () => {
    const next = nextMatches(
      [at('later', '2027-01-10T15:00:00.000Z'), at('soon', '2027-01-03T15:00:00.000Z')],
      now,
    );
    expect(next.get('a')).toMatchObject({ fixture_id: 'soon', home: true, opponent: { id: 'b' } });
    expect(next.get('b')).toMatchObject({ fixture_id: 'soon', home: false, opponent: { id: 'a' } });
    expect(next.get('c')).toBeUndefined();
  });

  it('is never a match in play, postponed, or whose kick-off has passed without a word', () => {
    for (const over of [
      { status: 'live' },
      { status: 'postponed' },
      { kickoff_at: '2026-12-29T11:00:00.000Z' },
    ])
      expect(nextMatches([at('m', '2027-01-03T15:00:00.000Z', over)], now).size).toBe(0);
  });
});

describe('the live matches a table will count (T-2091)', () => {
  const now = Date.parse('2026-12-29T12:00:00.000Z');

  it('counts those in play that the API says the table counts, and none the feed left behind', () => {
    const live = (id: string, kickoff_at = '2026-12-29T11:00:00.000Z') =>
      fixture({ id, status: 'live', kickoff_at });
    const fixtures = [live('l'), live('play-off'), fixture({ id: 'done' })];
    expect(liveForTable({ table_live: ['l', 'done'], fixtures }, now)).toBe(1);
    // An API from before the field says nothing, so neither does the page.
    expect(liveForTable({ fixtures }, now)).toBe(0);
    // Still "live" a day after its kick-off: the feed gave it up.
    const left = live('l', '2026-12-28T11:00:00.000Z');
    expect(liveForTable({ table_live: ['l'], fixtures: [left] }, now)).toBe(0);
  });
});

describe('season selection', () => {
  it('reads a season id and ignores anything else', () => {
    expect(readSeasonParam({})).toBeNull();
    expect(readSeasonParam({ season: ID.toUpperCase() })).toBe(ID);
    expect(readSeasonParam({ season: ['x', ID] })).toBeNull();
    expect(readSeasonParam({ season: 'latest' })).toBeNull();
  });

  it('links the current season without a parameter and the others with one', () => {
    expect(seasonHref('en', 'c1', { id: ID, is_current: true })).toBe('/en/competition/c1');
    expect(seasonHref('fa', 'c1', { id: ID, is_current: false })).toBe(
      `/fa/competition/c1?season=${ID}`,
    );
    // T-1385: the section the reader is on is kept; the Overview needs none.
    expect(seasonHref('en', 'c1', { id: ID, is_current: false }, 'results')).toBe(
      `/en/competition/c1?season=${ID}&tab=results`,
    );
    expect(seasonHref('en', 'c1', { id: ID, is_current: true }, 'overview')).toBe(
      '/en/competition/c1',
    );
    expect(competitionQuery(null)).toBe('');
    expect(competitionQuery(ID)).toBe(`?season=${ID}`);
  });
});

describe('the minutes floor on the leaders (T-824)', () => {
  it('reads a whole number of minutes and drops anything else', () => {
    expect(readMinMinutesParam({})).toBeNull();
    expect(readMinMinutesParam({ min_minutes: '900' })).toBe(900);
    expect(readMinMinutesParam({ min_minutes: ['450', '900'] })).toBe(450);
    expect(readMinMinutesParam({ min_minutes: '0' })).toBeNull();
    expect(readMinMinutesParam({ min_minutes: '-5' })).toBeNull();
    expect(readMinMinutesParam({ min_minutes: '12.5' })).toBeNull();
    expect(readMinMinutesParam({ min_minutes: '10001' })).toBeNull();
  });

  it('puts the floor in the URL, keeping an older season', () => {
    expect(competitionQuery(null, 900)).toBe('?min_minutes=900');
    expect(competitionQuery(ID, 900)).toBe(`?season=${ID}&min_minutes=900`);
    expect(leadersHref('en', 'c1', { id: ID, is_current: true }, 450)).toBe(
      '/en/competition/c1?min_minutes=450&tab=players#leaders',
    );
    expect(leadersHref('en', 'c1', { id: ID, is_current: false }, null)).toBe(
      `/en/competition/c1?season=${ID}&tab=players#leaders`,
    );
  });
});

describe('labels', () => {
  it('names a fixture with the score once there is one, short names first', () => {
    expect(fixtureLine('en', fixture())).toBe('ALP 3–1 Test Beta');
    expect(fixtureLine('en', fixture({ score: null, status: 'scheduled' }))).toBe(
      'ALP v Test Beta',
    );
  });

  it('writes a fixture in Persian with Persian digits, each part isolated (T-1304, T-1375)', () => {
    // The names are their own runs and the score one right-to-left run, so the
    // home goals sit on the right, beside the home side, even when English
    // names stand in a Persian line.
    expect(fixtureLine('fa', fixture())).toBe(
      '\u2068ALP\u2069 \u2067۳–۱\u2069 \u2068Test Beta\u2069',
    );
    expect(fixtureLine('fa', fixture({ score: null, status: 'scheduled' }))).toBe(
      '⁨ALP⁩ - ⁨Test Beta⁩',
    );
    expect(formLine('fa', ['W', 'D', 'L'])).toBe('ب م ش');
  });

  it('spells out the form run and the kick-off in the viewer zone', () => {
    expect(formLine('en', ['W', 'D', 'L'])).toBe('W D L');
    expect(formLine('en', [])).toBe('');
    expect(formatFixtureDate('en', '2025-09-01T15:00:00.000Z', 'Asia/Tehran')).toBe(
      'Mon, 1 Sept 2025, 18:30',
    );
    // The same instant in Spanish: the weekday and the month are Spanish and
    // the clock is the same digits.
    expect(formatFixtureDate('es', '2025-09-01T15:00:00.000Z', 'Asia/Tehran')).toMatch(
      /^lun.*sept?.*18:30$/,
    );
  });
});

describe('league zones (T-1167)', () => {
  it('names and marks every kind, with a token colour class', () => {
    for (const kind of LEAGUE_ZONE_KINDS) {
      expect(t('en', ZONE_KEY[kind])).toBeTruthy();
      expect(ZONE_MARK[kind]).toMatch(/^border-s-(accent|strong|warning|danger|transparent)$/);
    }
    // Only the places a league phase puts out go unmarked (T-1761, D-381).
    expect(LEAGUE_ZONE_KINDS.filter((k) => ZONE_MARK[k] === 'border-s-transparent')).toEqual([
      'league_phase_out',
    ]);
  });
  it('reads a band', () => {
    expect(zoneBand('en', { kind: 'relegation', from: 18, to: 20 })).toBe('18–20');
    expect(zoneBand('en', { kind: 'relegation_playoff', from: 16, to: 16 })).toBe('16');
    expect(zoneBand('fa', { kind: 'relegation_playoff', from: 16, to: 16 })).toBe('۱۶');
  });
  it('says why a league shows none, and says nothing for a cup', () => {
    expect(zonesAbsentLine('en', { state: 'not_listed', reason: 'season_not_listed' })).toMatch(
      /not listed/,
    );
    expect(zonesAbsentLine('en', { state: 'not_listed', reason: 'not_a_league' })).toBeNull();
  });
});
