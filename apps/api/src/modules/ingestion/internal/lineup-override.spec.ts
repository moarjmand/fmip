import { describe, expect, it } from 'vitest';
import {
  type OverrideRow,
  applyOverride,
  fixtureOverrides,
  squadOverrides,
} from './lineup-override';

/** An editor's line-up rules (T-2189, D-533): which rule a side takes. Pure. */
const row = (over: Partial<OverrideRow>): OverrideRow => ({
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
    expect(applyOverride(rules.get('home'), '7')).toEqual({ kind: 'person', personId: 'p-right' });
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
      expect(applyOverride(fixtureOverrides(rows).get('home'), '7')).toEqual({
        kind: 'person',
        personId: 'p-match',
      });
    }
    // A match `drop` wins over a club `person` too.
    const dropped = fixtureOverrides([club, row({ kind: 'drop', personId: null })]);
    expect(applyOverride(dropped.get('home'), '7')).toEqual({ kind: 'drop' });
  });

  it('keeps the same id on the two sides of one match apart', () => {
    const rules = fixtureOverrides([
      row({ side: 'home', personId: 'p-home' }),
      row({ side: 'away', kind: 'drop', personId: null }),
    ]);
    expect(applyOverride(rules.get('home'), '7')).toEqual({ kind: 'person', personId: 'p-home' });
    expect(applyOverride(rules.get('away'), '7')).toEqual({ kind: 'drop' });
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
      { personId: 'p-added', role: 'bench', shirtNumber: 21, position: 'forward' },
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

describe('squadOverrides', () => {
  it('maps and drops by id, and keeps no rule two seasons contradict', () => {
    const rules = squadOverrides([
      { externalId: '1', kind: 'person', personId: 'p-1' },
      { externalId: '2', kind: 'drop', personId: null },
      { externalId: '3', kind: 'person', personId: 'p-3' },
      { externalId: '3', kind: 'drop', personId: null },
      { externalId: '4', kind: 'drop', personId: null },
      { externalId: '4', kind: 'drop', personId: null },
    ]);
    expect([...rules.entries()]).toEqual([
      ['1', { kind: 'person', personId: 'p-1' }],
      ['2', { kind: 'drop' }],
      ['4', { kind: 'drop' }],
    ]);
  });
});
