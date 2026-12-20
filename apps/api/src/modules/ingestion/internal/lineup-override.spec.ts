import { describe, expect, it } from 'vitest';
import {
  type OverrideRow,
  addedShirts,
  applyOverride,
  fixtureOverrides,
  lineupTurned,
  otherSide,
  ownGoalRuleSide,
  squadOverrides,
  statisticsOnStoredSides,
} from './lineup-override';

/** An editor's line-up rules (T-2189, D-533): which rule a side takes. Pure. */
const row = (over: Partial<OverrideRow>): OverrideRow => ({
  id: 'rule',
  side: 'home',
  scope: 'match',
  kind: 'person',
  externalId: '7',
  personId: 'p-right',
  role: null,
  shirtNumber: null,
  position: null,
  ...over,
});

describe('fixtureOverrides and applyOverride', () => {
  it('maps an id to the rule’s person on its own side only', () => {
    const rules = fixtureOverrides([row({})]);
    expect(applyOverride(rules.get('home'), '7')).toEqual({
      kind: 'person',
      personId: 'p-right',
      ruleId: 'rule',
    });
    expect(applyOverride(rules.get('away'), '7')).toBeNull();
    expect(applyOverride(rules.get('home'), '8')).toBeNull();
  });

  it('lets a match rule win over a club-season rule, in either order', () => {
    const club = row({ scope: 'club', personId: 'p-club' });
    const match = row({ scope: 'match', personId: 'p-match' });
    for (const rows of [
      [club, match],
      [match, club],
    ]) {
      expect(applyOverride(fixtureOverrides(rows).get('home'), '7')).toMatchObject({
        kind: 'person',
        personId: 'p-match',
      });
    }
    // A match `drop` wins over a club `person` too.
    const dropped = fixtureOverrides([club, row({ kind: 'drop', personId: null })]);
    expect(applyOverride(dropped.get('home'), '7')).toMatchObject({ kind: 'drop' });
  });

  it('keeps the same id on the two sides of one match apart', () => {
    const rules = fixtureOverrides([
      row({ side: 'home', personId: 'p-home' }),
      row({ side: 'away', kind: 'drop', personId: null }),
    ]);
    expect(applyOverride(rules.get('home'), '7')).toMatchObject({
      kind: 'person',
      personId: 'p-home',
    });
    expect(applyOverride(rules.get('away'), '7')).toMatchObject({ kind: 'drop' });
  });

  it('collects a side’s adds once each, with their place', () => {
    const add = row({
      kind: 'add',
      externalId: null,
      personId: 'p-added',
      role: 'bench',
      shirtNumber: 21,
      position: 'forward',
    });
    const rules = fixtureOverrides([add, add]);
    expect(rules.get('home')?.adds).toEqual([
      { ruleId: 'rule', personId: 'p-added', role: 'bench', shirtNumber: 21, position: 'forward' },
    ]);
    expect(rules.get('home')?.byExternalId.size).toBe(0);
  });

  it('takes no rule for a missing side, a blank or absent id', () => {
    const rules = fixtureOverrides([row({})]);
    expect(applyOverride(undefined, '7')).toBeNull();
    expect(applyOverride(rules.get('home'), '')).toBeNull();
    expect(applyOverride(rules.get('home'), null)).toBeNull();
    expect(applyOverride(rules.get('home'), undefined)).toBeNull();
  });
});

describe('addedShirts', () => {
  it('holds an added player’s shirt unless the answer lists him itself', () => {
    const rules = fixtureOverrides([
      row({ kind: 'add', externalId: null, personId: 'p-a', role: 'bench', shirtNumber: 21 }),
      row({
        id: 'r2',
        kind: 'add',
        externalId: null,
        personId: 'p-b',
        role: 'bench',
        shirtNumber: 22,
      }),
    ]).get('home');
    expect([...addedShirts(rules, new Set(['p-b']))]).toEqual([21]);
    expect(addedShirts(undefined, new Set()).size).toBe(0);
  });
});

describe('squadOverrides', () => {
  it('maps and drops by id, and keeps no rule two seasons contradict', () => {
    const rules = squadOverrides([
      { id: 'a', externalId: '1', kind: 'person', personId: 'p-1' },
      { id: 'b', externalId: '2', kind: 'drop', personId: null },
      { id: 'c', externalId: '3', kind: 'person', personId: 'p-3' },
      { id: 'd', externalId: '3', kind: 'drop', personId: null },
      { id: 'e', externalId: '4', kind: 'drop', personId: null },
      { id: 'f', externalId: '4', kind: 'drop', personId: null },
    ]);
    expect([...rules.entries()]).toEqual([
      ['1', { kind: 'person', personId: 'p-1', ruleId: 'a' }],
      ['2', { kind: 'drop', ruleId: 'b' }],
      ['4', { kind: 'drop', ruleId: 'f' }],
    ]);
  });
});

describe('ownGoalRuleSide (T-2192)', () => {
  it('reads an own goal’s scorer on the other side, as the contract files it under the side credited', () => {
    expect(ownGoalRuleSide('home', { filed: false, other: true })).toBe('away');
    expect(ownGoalRuleSide('away', { filed: false, other: false })).toBe('home');
  });

  it('keeps the contract’s reading when the id names a player on both line-ups', () => {
    expect(ownGoalRuleSide('home', { filed: true, other: true })).toBe('away');
  });

  it('reads the filed side when only its line-up holds the scorer (a feed filing under the scorer)', () => {
    expect(ownGoalRuleSide('home', { filed: true, other: false })).toBe('home');
  });

  it('names the other side of a match', () => {
    expect(otherSide('home')).toBe('away');
    expect(otherSide('away')).toBe('home');
  });
});

describe('lineupTurned (T-2192)', () => {
  const place = (externalId: string) => ({
    externalId,
    name: `Player ${externalId}`,
    role: 'starter' as const,
    shirtNumber: 1,
    position: null,
    isCaptain: true,
    grid: { row: 1, col: 1 },
  });

  it('exchanges only the players, as align_lineup_sides moves only the rows', () => {
    const turned = lineupTurned({
      fixtureExternalId: 'x',
      home: { formation: '4-4-2', coach: null, kitColour: 'ff0000', players: [place('1')] },
      away: { formation: '3-5-2', coach: null, kitColour: null, players: [place('2')] },
    });
    expect(turned.home.formation).toBe('4-4-2');
    expect(turned.home.kitColour).toBe('ff0000');
    expect(turned.away.formation).toBe('3-5-2');
    expect(turned.home.players).toEqual([{ ...place('2'), isCaptain: false, grid: null }]);
    expect(turned.away.players).toEqual([{ ...place('1'), isCaptain: false, grid: null }]);
  });
});

describe('statisticsOnStoredSides (T-2192)', () => {
  const stat = (side: 'home' | 'away', id: string) => ({
    side,
    player: { externalId: id, name: `P${id}` },
    metric: 'minutes' as const,
    value: 90,
  });
  const read = (filed: string | null, other: string | null = filed, ruled = false) => ({
    filed,
    other,
    ruled,
  });
  const minutes = (home: string[], away: string[]) =>
    new Map([
      ['home' as const, new Set(home)],
      ['away' as const, new Set(away)],
    ]);

  it('puts a row on the side its person already has minutes on, and leaves the rest as filed', () => {
    const answer = [stat('home', '1'), stat('away', '2'), stat('home', '3'), stat('away', '4')];
    expect(
      statisticsOnStoredSides(
        answer,
        [read('p1'), read('p2'), read('p3'), read(null)],
        minutes(['p2'], ['p1']),
      ),
    ).toEqual([stat('away', '1'), stat('home', '2'), stat('home', '3'), stat('away', '4')]);
  });

  it('keeps a row whose person has minutes on its own side, even on both', () => {
    expect(
      statisticsOnStoredSides([stat('home', '1')], [read('p1')], minutes(['p1'], ['p1'])),
    ).toEqual([stat('home', '1')]);
  });

  it('reads a ruled id by the person it names on each side', () => {
    // On the away side 500 is W (no minutes); on the home side the rule's R has them.
    expect(
      statisticsOnStoredSides([stat('away', '500')], [read('w', 'r', true)], minutes(['r'], [])),
    ).toEqual([stat('home', '500')]);
  });

  it('turns a ruled id’s rows with the block only when asked', () => {
    const answer = [stat('away', '500')];
    const readings = [read('w', 'r', true)];
    const arbitrated = minutes([], ['w']);
    expect(statisticsOnStoredSides(answer, readings, arbitrated)).toEqual(answer);
    expect(statisticsOnStoredSides(answer, readings, arbitrated, { turnRuled: true })).toEqual([
      stat('home', '500'),
    ]);
  });
});
