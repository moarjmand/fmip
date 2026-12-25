import type {
  CompetitionKind,
  CompetitionScope,
  PlayerPage,
  PlayerSeasonRecord,
} from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import {
  REASON,
  cellText,
  compareHref,
  compareRows,
  pickerQuery,
  readCompareWith,
  readScope,
  resolveScope,
  rowBars,
  rowNote,
  scopesBySeason,
  scopesOf,
  sideTotals,
} from './player-compare';

/** The compare page's alignment and coverage rules (T-631). */

const S24 = '00000000-0000-4000-8000-000000002024';
const S25 = '00000000-0000-4000-8000-000000002025';
const LEAGUE = '00000000-0000-4000-8000-00000000000a';
const CUP = '00000000-0000-4000-8000-00000000000b';

function row(
  season: string,
  competition: string,
  overrides: Partial<PlayerSeasonRecord> = {},
): PlayerSeasonRecord {
  return {
    season: { id: season, label: season === S24 ? '2024/25' : '2025/26' },
    competition: {
      id: competition,
      name: competition === LEAGUE ? 'League' : 'Cup',
      short_name: null,
      kind: competition === LEAGUE ? 'league' : 'cup',
      scope: 'domestic',
    },
    team: { id: 't1', name: 'T1' },
    starts: 3,
    sub_appearances: 1,
    goals: 2,
    assists: 1,
    yellow_cards: 1,
    red_cards: 0,
    minutes: {
      coverage: 'available',
      total: 300,
      matches: 4,
      matches_with_minutes: 4,
      supplied_minutes: 300,
    },
    ...overrides,
  };
}

function record(rows: PlayerSeasonRecord[] | null): PlayerPage['record'] {
  return rows === null
    ? { coverage: 'not_supplied', last_updated_at: null, data: null }
    : { coverage: 'available', last_updated_at: '2025-09-01T00:00:00.000Z', data: rows };
}

describe('readCompareWith', () => {
  it('reads a UUID, lower-cased', () => {
    expect(readCompareWith({ with: S25.toUpperCase() })).toEqual({ state: 'id', id: S25 });
  });
  it('treats an absent or empty value as the picker', () => {
    expect(readCompareWith({})).toEqual({ state: 'absent' });
    expect(readCompareWith({ with: ' ' })).toEqual({ state: 'absent' });
  });
  it('calls anything else malformed, never a player', () => {
    expect(readCompareWith({ with: 'messi' })).toEqual({ state: 'malformed' });
  });
});

describe('scopes', () => {
  const a = record([row(S25, LEAGUE), row(S24, LEAGUE), row(S24, CUP)]);
  const b = record([row(S25, CUP), row(S24, LEAGUE)]);

  it('lists every season-and-competition once, newest first, marking the shared ones', () => {
    const scopes = scopesOf(a, b);
    expect(scopes.map((s) => [s.season.label, s.competition.name, s.shared])).toEqual([
      ['2025/26', 'League', false],
      ['2025/26', 'Cup', false],
      ['2024/25', 'League', true],
      ['2024/25', 'Cup', false],
    ]);
  });

  it('defaults to the newest shared scope', () => {
    expect(resolveScope(null, scopesOf(a, b))?.key).toBe(`${S24}:${LEAGUE}`);
  });

  it('honours a requested scope either player has, and ignores one neither has', () => {
    const scopes = scopesOf(a, b);
    expect(resolveScope(readScope({ season: S25, competition: CUP }), scopes)?.key).toBe(
      `${S25}:${CUP}`,
    );
    const unknown = '00000000-0000-4000-8000-00000000000c';
    expect(resolveScope(readScope({ season: S25, competition: unknown }), scopes)?.key).toBe(
      `${S24}:${LEAGUE}`,
    );
  });

  describe('the default competition (T-1857, D-379)', () => {
    const UCL = '00000000-0000-4000-8000-00000000000d';
    const FRIENDLIES = '00000000-0000-4000-8000-00000000000e';
    const named = (
      season: string,
      id: string,
      name: string,
      kind: CompetitionKind,
      scope: CompetitionScope,
    ): PlayerSeasonRecord =>
      row(season, id, {
        competition: { id, name, short_name: null, kind, scope },
      });
    const efl = (season: string) => named(season, CUP, 'EFL Cup', 'cup', 'domestic');
    const pl = (season: string) => named(season, LEAGUE, 'Premier League', 'league', 'domestic');
    const ucl = (season: string) =>
      named(season, UCL, 'UEFA Champions League', 'league', 'continental');
    const friendlies = (season: string) =>
      named(season, FRIENDLIES, 'Friendlies', 'friendly', 'international');

    it('opens on the domestic league a season shares, not the cup its name sorts before', () => {
      // Max Dowman v Bukayo Saka, 2026-11-17: both in the EFL Cup, the
      // Premier League and the Champions League; the page opened on the cup.
      const a = record([efl(S25), ucl(S25), pl(S25)]);
      const b = record([pl(S25), efl(S25), ucl(S25)]);
      const scopes = scopesOf(a, b);
      expect(scopes.map((s) => s.competition.name)).toEqual([
        'Premier League',
        'UEFA Champions League',
        'EFL Cup',
      ]);
      expect(resolveScope(null, scopes)?.key).toBe(`${S25}:${LEAGUE}`);
    });

    it('takes the next group when the league is not shared, friendlies last', () => {
      const a = record([friendlies(S25), efl(S25), ucl(S25), pl(S25)]);
      const b = record([friendlies(S25), efl(S25), ucl(S25)]);
      const scopes = scopesOf(a, b);
      expect(scopes.map((s) => [s.competition.name, s.shared])).toEqual([
        ['Premier League', false],
        ['UEFA Champions League', true],
        ['EFL Cup', true],
        ['Friendlies', true],
      ]);
      expect(resolveScope(null, scopes)?.key).toBe(`${S25}:${UCL}`);
    });

    it('keeps the newest shared season first: a cup this season over a league last season', () => {
      const a = record([efl(S25), pl(S24)]);
      const b = record([efl(S25), pl(S24)]);
      expect(resolveScope(null, scopesOf(a, b))?.key).toBe(`${S25}:${CUP}`);
    });

    it('passes over a friendly for an older competition both played (T-2273)', () => {
      const cup = (season: string, starts: number) => ({ ...efl(season), starts });
      const friendly = (starts: number) => ({ ...friendlies(S25), starts });
      const a = record([friendly(3), cup(S24, 9), pl(S25)]);
      const b = record([friendly(4), cup(S24, 7), ucl(S25)]);
      const scopes = scopesOf(a, b);
      expect(scopes.find((s) => s.shared)?.competition.name).toBe('Friendlies');
      expect(resolveScope(null, scopes)?.key).toBe(`${S24}:${CUP}`);
    });

    it('stays on this season’s league though last season’s has more matches (T-2273)', () => {
      const now = { ...pl(S25), starts: 5, sub_appearances: 0 };
      const last = { ...pl(S24), starts: 34 };
      expect(resolveScope(null, scopesOf(record([now, last]), record([now, last])))?.key).toBe(
        `${S25}:${LEAGUE}`,
      );
    });

    it('stays in the newest season though an older one has more matches (T-2273)', () => {
      const now = { ...ucl(S25), starts: 6 };
      const then = { ...pl(S24), starts: 24 };
      expect(resolveScope(null, scopesOf(record([now, then]), record([now, then])))?.key).toBe(
        `${S25}:${UCL}`,
      );
    });

    it('opens on friendlies when nothing else is shared', () => {
      const only = record([friendlies(S25)]);
      expect(resolveScope(null, scopesOf(only, only))?.key).toBe(`${S25}:${FRIENDLIES}`);
    });

    it('puts a competition without our kind and scope after every one with them', () => {
      const bare = row(S25, UCL, {
        competition: { id: UCL, name: 'A Cup', short_name: null },
      });
      const scopes = scopesOf(record([bare, efl(S25)]), record([bare, efl(S25)]));
      expect(scopes.map((s) => s.competition.name)).toEqual(['EFL Cup', 'A Cup']);
    });
  });

  it('falls back to everything on record when nothing is shared', () => {
    expect(resolveScope(null, scopesOf(record([row(S25, LEAGUE)]), record(null)))).toBeNull();
  });

  it('reads no scope from half a pair or a non-UUID', () => {
    expect(readScope({ season: S25 })).toBeNull();
    expect(readScope({ season: S25, competition: 'cup' })).toBeNull();
  });
});

describe('sideTotals', () => {
  it('sums a season split across two teams', () => {
    const side = sideTotals(
      record([row(S25, LEAGUE), row(S25, LEAGUE, { team: { id: 't2', name: 'T2' }, goals: 5 })]),
      scopesOf(record([row(S25, LEAGUE)]), record(null))[0] ?? null,
    );
    expect(side).toMatchObject({ held: true, totals: { starts: 6, goals: 7 } });
  });

  it('holds nothing, rather than zeros, when the player has no line-ups', () => {
    expect(sideTotals(record(null), null)).toEqual({ held: false, reason: REASON.noLineups });
  });

  it('holds nothing, rather than zeros, outside the scopes the player has a record in', () => {
    const scope = scopesOf(record([row(S25, CUP)]), record(null))[0] ?? null;
    expect(sideTotals(record([row(S24, LEAGUE)]), scope)).toEqual({
      held: false,
      reason: REASON.notInScope,
    });
  });
});

describe('compareRows', () => {
  const a = record([row(S25, LEAGUE, { goals: 4 })]);

  it('puts both numbers side by side when both hold them, zeros included', () => {
    const b = record([row(S25, LEAGUE, { goals: 0 })]);
    const goals = compareRows(a, b, resolveScope(null, scopesOf(a, b))).find(
      (r) => r.key === 'goals',
    );
    expect(goals).toMatchObject({ a: { value: 4 }, b: { value: 0 }, lacking: null });
  });

  it('makes a figure one side lacks a coverage state with a reason, never a zero', () => {
    const rows = compareRows(a, record(null), null);
    const goals = rows.find((r) => r.key === 'goals');
    expect(goals?.b).toEqual({ coverage: 'not_supplied', value: null, reason: REASON.noLineups });
    expect(goals?.lacking).toBe('b');
    expect(cellText('en', goals!.b)).toBe('not supplied');
    expect(rowNote('en', goals!, 'Ann', 'Bea')).toBe(
      'Bea: no line-ups on record, so this is not a comparison.',
    );
  });

  it('puts minutes side by side when the feed supplied them for every match (T-823)', () => {
    const b = record([
      row(S25, LEAGUE, {
        minutes: {
          coverage: 'available',
          total: 0,
          matches: 0,
          matches_with_minutes: 0,
          supplied_minutes: 0,
        },
      }),
    ]);
    const minutes = compareRows(a, b, null).find((r) => r.key === 'minutes');
    expect(minutes).toMatchObject({ a: { value: 300 }, b: { value: 0 }, lacking: null });
    expect(rowNote('en', minutes!, 'Ann', 'Bea')).toBeNull();
  });

  it('never invents minutes: not supplied only where the feed sent none', () => {
    const none = record([
      row(S25, LEAGUE, {
        minutes: {
          coverage: 'not_supplied',
          total: null,
          matches: 4,
          matches_with_minutes: 0,
          supplied_minutes: 0,
        },
      }),
    ]);
    const one = compareRows(a, none, null).find((r) => r.key === 'minutes');
    expect(one).toMatchObject({ a: { value: 300 }, b: { value: null }, lacking: 'b' });
    expect(rowNote('en', one!, 'Ann', 'Bea')).toBe(
      'Bea: no minutes recorded, so this is not a comparison.',
    );
    const both = compareRows(none, none, null).find((r) => r.key === 'minutes');
    expect(rowNote('en', both!, 'Ann', 'Bea')).toBe('No minutes recorded for either player.');
  });

  it('marks a partial season "at least", limited, never a smaller number as whole', () => {
    // Two teams in one season: one row whole, one with a match missing minutes.
    const moved = record([
      row(S25, LEAGUE),
      row(S25, LEAGUE, {
        team: { id: 't2', name: 'T2' },
        minutes: {
          coverage: 'limited',
          total: null,
          matches: 3,
          matches_with_minutes: 2,
          supplied_minutes: 150,
        },
      }),
    ]);
    const minutes = compareRows(moved, a, null).find((r) => r.key === 'minutes');
    expect(minutes?.a).toEqual({
      coverage: 'limited',
      value: 450,
      partial: { counted: 6, of: 7 },
    });
    expect(cellText('en', minutes!.a)).toBe('at least 450');
    expect(cellText('en', minutes!.b)).toBe('300');
    expect(minutes?.lacking).toBeNull();
    expect(rowNote('en', minutes!, 'Ann', 'Bea')).toBe(
      'Ann: minutes for 6 of 7 matches played; the rest were not supplied.',
    );
  });

  it('carries a limited record’s coverage onto its numbers', () => {
    const limited: PlayerPage['record'] = { ...a, coverage: 'limited' };
    const apps = compareRows(limited, a, null).find((r) => r.key === 'appearances');
    expect(apps?.a).toEqual({ coverage: 'limited', value: 4 });
  });

  it('gives every figure a row in a fixed order', () => {
    expect(compareRows(a, a, null).map((r) => r.key)).toEqual([
      'appearances',
      'starts',
      'sub_appearances',
      'minutes',
      'goals',
      'assists',
      'yellow_cards',
      'red_cards',
    ]);
  });
});

describe('links and queries', () => {
  it('builds the compare URL with and without a scope', () => {
    expect(compareHref('en', 'a', 'b')).toBe('/en/player/a/compare?with=b');
    const scope = scopesOf(record([row(S25, LEAGUE)]), record(null))[0]!;
    expect(compareHref('fa', 'a', 'b', scope)).toBe(
      `/fa/player/a/compare?with=b&season=${S25}&competition=${LEAGUE}`,
    );
  });

  it('searches people only, and not at all below the minimum length', () => {
    expect(pickerQuery('Ronaldo')).toBe('q=Ronaldo&limit=10&types=person');
    expect(pickerQuery('R')).toBeNull();
  });
});

describe('the folded filter and the bars (T-1804, D-402)', () => {
  it('groups the scopes under their season, newest first, keeping the order', () => {
    const a = record([row(S25, LEAGUE), row(S24, LEAGUE)]);
    const b = record([row(S25, CUP), row(S25, LEAGUE)]);
    const grouped = scopesBySeason(scopesOf(a, b));
    expect(grouped.map((g) => g.season.label)).toEqual(['2025/26', '2024/25']);
    expect(grouped[0]?.scopes.map((s) => [s.competition.name, s.shared])).toEqual([
      ['League', true],
      ['Cup', false],
    ]);
    expect(grouped[1]?.scopes).toHaveLength(1);
    expect(scopesBySeason([])).toEqual([]);
  });

  const a = record([row(S25, LEAGUE, { goals: 9, assists: 0, yellow_cards: 3 })]);
  const b = record([row(S25, LEAGUE, { goals: 3, assists: 0, yellow_cards: 0 })]);
  const rows = compareRows(a, b, resolveScope(null, scopesOf(a, b)));
  const of = (key: string) => rows.find((r) => r.key === key)!;

  it('draws each side as a share of the larger figure and marks the larger one', () => {
    expect(rowBars(of('goals'))).toEqual({ a: 1, b: 1 / 3, ahead: 'a' });
  });

  it('counts a match only its events prove as "at least", with no bar (T-2220, D-537)', () => {
    const proved = record([row(S25, LEAGUE, { events_only: 2 })]);
    const own = compareRows(proved, b, resolveScope(null, scopesOf(proved, b)));
    const appearances = own.find((r) => r.key === 'appearances')!;
    expect(appearances.a).toMatchObject({ coverage: 'limited', atLeast: true });
    expect(cellText('en', appearances.a)).toMatch(/^at least /);
    expect(rowBars(appearances)).toBeNull();
    expect(rowNote('en', appearances, 'Ann', 'Bea')).toBeNull();
  });

  it('marks no side on a tie, and draws no bar for nothing', () => {
    expect(rowBars(of('assists'))).toEqual({ a: 0, b: 0, ahead: null });
    expect(rowBars(of('appearances'))).toEqual({ a: 1, b: 1, ahead: null });
  });

  it('marks nobody on the cards, where more is not better', () => {
    expect(rowBars(of('yellow_cards'))).toBeNull();
    expect(rowBars(of('red_cards'))).toBeNull();
  });

  it('compares nothing a side lacks, nor a partial "at least" total', () => {
    const lacking = compareRows(a, record(null), null).find((r) => r.key === 'goals')!;
    expect(rowBars(lacking)).toBeNull();
    const partial = record([
      row(S25, LEAGUE, {
        minutes: {
          coverage: 'limited',
          total: null,
          matches: 4,
          matches_with_minutes: 3,
          supplied_minutes: 200,
        },
      }),
    ]);
    const minutes = compareRows(partial, a, null).find((r) => r.key === 'minutes')!;
    expect(rowBars(minutes)).toBeNull();
  });
});
