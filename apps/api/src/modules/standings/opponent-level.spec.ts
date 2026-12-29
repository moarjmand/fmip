import { describe, expect, it } from 'vitest';
import type { Covered, TableRow } from '@fmip/contracts';
import { NO_SHARED_TABLE, opponentLevels } from './internal/opponent-level';
import { rankTable, type Result } from './internal/table';

/** The opponent's level (T-2426, D-654): counted from the league's results, a chance of nothing. */
const CLUBS = ['a', 'b', 'c', 'd', 'e', 'f'];
const club = (id: string) => ({ id, name: id.toUpperCase(), shortName: null });

/**
 * Every club against every other at home, `rounds` times over: the earlier
 * letter wins at home by two and away by one, so the table reads a to f.
 */
function season(
  rounds: number,
  score = (home: number, away: number): number => (home < away ? 2 : 0),
) {
  const results: Result[] = [];
  for (let round = 0; round < rounds; round++)
    CLUBS.forEach((home, i) =>
      CLUBS.forEach((away, j) => {
        if (i === j) return;
        results.push({
          fixtureId: `f${results.length}`,
          kickoffAt: new Date(Date.UTC(2026, 7, 1 + results.length)).toISOString(),
          home: club(home),
          away: club(away),
          homeGoals: score(i, j),
          awayGoals: 1,
        });
      }),
    );
  return results;
}

const table = (
  results: Result[],
  coverage: Covered<TableRow[]>['coverage'] = 'available',
): Covered<TableRow[]> => ({
  coverage,
  last_updated_at: '2026-12-29T00:00:00.000Z',
  data: coverage === 'not_supplied' ? null : rankTable(results),
});
const levelsOf = (results: Result[], coverage?: Covered<TableRow[]>['coverage']) =>
  opponentLevels(results, table(results, coverage));

describe('how strong an opponent is, by the table', () => {
  it('puts the top of the table in the harder third and the foot in the easier', () => {
    const levels = levelsOf(season(1));
    expect(levels('a', 'home').data).toEqual({
      rule: 'opponent-level@1',
      level: 'harder',
      position: 1,
      points_per_match: 3,
      played: 10,
    });
    expect(levels('f', 'away').data).toMatchObject({ level: 'easier', position: 6 });
    const all = CLUBS.flatMap((c) => [
      levels(c, 'home').data!.level,
      levels(c, 'away').data!.level,
    ]);
    expect(['harder', 'middle', 'easier'].map((l) => all.filter((x) => x === l).length)).toEqual([
      4, 4, 4,
    ]);
  });

  it('counts the ground by the league’s own home edge, and only where there is one', () => {
    // Every match is won at home: the clubs are level, and only the ground tells them apart.
    const homeWins = levelsOf(season(1, () => 3));
    for (const c of CLUBS) {
      expect(homeWins(c, 'home').data!.level).toBe('harder');
      expect(homeWins(c, 'away').data!.level).toBe('easier');
    }
    // Every match is drawn: nobody is harder than anybody, anywhere.
    const draws = levelsOf(season(1, () => 1));
    for (const c of CLUBS)
      for (const side of ['home', 'away'] as const)
        expect(draws(c, side).data!.level).toBe('middle');
  });

  it('says nothing before the opponent has played five, and calls it limited until ten', () => {
    // Thirty matches among a to e, and x with four, then five, of them more.
    const base = season(2).filter((r) => r.home.id !== 'f' && r.away.id !== 'f');
    const extra = (n: number): Result[] =>
      Array.from({ length: n }, (_, i) => ({
        ...base[0]!,
        fixtureId: `x${i}`,
        home: club('x'),
        away: club(CLUBS[i]!),
      }));
    const few = levelsOf([...base, ...extra(4)])('x', 'home');
    expect(few).toEqual({
      coverage: 'not_supplied',
      last_updated_at: '2026-12-29T00:00:00.000Z',
      data: null,
      reason: 'few_matches',
    });
    const five = levelsOf([...base, ...extra(5)])('x', 'home');
    expect(five).toMatchObject({ coverage: 'limited', reason: null, data: { played: 5 } });
    expect(levelsOf([...base, ...extra(5)])('a', 'home').coverage).toBe('available');
  });

  it('says nothing of a league that has hardly begun, nor of a club it does not hold', () => {
    expect(levelsOf(season(1).slice(0, 29))('a', 'home')).toMatchObject({
      data: null,
      reason: 'few_matches',
    });
    expect(levelsOf(season(1))('stranger', 'away')).toMatchObject({
      data: null,
      reason: 'few_matches',
    });
  });

  it('is never better covered than the table it is counted from', () => {
    expect(levelsOf(season(1), 'limited')('a', 'home').coverage).toBe('limited');
    expect(levelsOf(season(1), 'delayed')('a', 'home').coverage).toBe('delayed');
    expect(levelsOf(season(1), 'not_supplied')('a', 'home')).toMatchObject({
      coverage: 'not_supplied',
      data: null,
      reason: 'no_shared_table',
    });
    expect(NO_SHARED_TABLE).toMatchObject({ coverage: 'not_supplied', data: null });
  });
});
