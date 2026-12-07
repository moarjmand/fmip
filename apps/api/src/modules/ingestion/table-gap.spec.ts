import { describe, expect, it } from 'vitest';
import { providerOnlyRow, providerOnlyVerdict, tableGap } from './ingestion-jobs.service';

/** T-030: the provider's table as a check on ours, without false alarms. */
describe('a gap in our table', () => {
  it('names a club the provider has played for and we have not, or not as often', () => {
    expect(tableGap('Arsenal', 5, undefined)).toBe(
      'Arsenal: provider 5 played, we hold no table row',
    );
    expect(tableGap('Arsenal', 5, 4)).toBe('Arsenal: provider 5 played, we have 4');
  });

  it('says nothing when the counts agree, or when the club has played nothing yet', () => {
    expect(tableGap('Arsenal', 5, 5)).toBeNull();
    // A league stage tabled before its first matchday: all zeros, no gap.
    expect(tableGap('Brighton', 0, undefined)).toBeNull();
  });
});

/** T-2030 (aud-2026-12-06-04): a provider row no match of ours can explain. */
describe('a provider-only row', () => {
  const row = (teamId: string, providerPlayed: number, ourPlayed: number | undefined) => ({
    teamId,
    providerPlayed,
    ourPlayed,
  });

  it('is the one team with no row of ours when every other team agrees', () => {
    expect(
      providerOnlyRow([
        row('a', 6, 6),
        row('b', 6, 6),
        row('ind', 6, undefined),
        row('c', 0, undefined),
      ]),
    ).toBe('ind');
  });

  it('is none when another team disagrees: the missing match may be theirs', () => {
    expect(providerOnlyRow([row('a', 6, 5), row('b', 6, 6), row('ind', 6, undefined)])).toBeNull();
  });

  it('is none when two teams have no row: a match between them may be missing', () => {
    expect(
      providerOnlyRow([row('a', 6, 6), row('x', 1, undefined), row('y', 1, undefined)]),
    ).toBeNull();
  });

  it('is none for a table of one row, or when nothing is absent', () => {
    expect(providerOnlyRow([row('ind', 6, undefined)])).toBeNull();
    expect(providerOnlyRow([row('a', 6, 6), row('b', 6, 6)])).toBeNull();
    expect(providerOnlyRow([])).toBeNull();
  });

  it('reads the whole season: one absent team in each of two conferences stays partial', () => {
    // A match between East and West that we lack: each is the only absent row
    // of its own table (review rev-2026-12-06-08).
    const east = [row('e1', 1, 1), row('east', 1, undefined)];
    const west = [row('w1', 1, 1), row('west', 1, undefined)];
    expect(providerOnlyRow(east)).toBe('east');
    expect(providerOnlyRow([...east, ...west])).toBeNull();
  });

  it('is none when one of our teams is in no provider row: it may hold the matches', () => {
    const rows = [row('a', 6, 6), row('ind', 6, undefined)];
    expect(providerOnlyRow(rows, ['a'])).toBe('ind');
    expect(providerOnlyRow(rows, ['a', 'ind-duplicate'])).toBeNull();
  });

  it('counts a team in two tables once', () => {
    expect(
      providerOnlyRow([
        row('a', 3, 3),
        row('ind', 3, undefined),
        row('b', 2, 2),
        row('ind', 2, undefined),
      ]),
    ).toBe('ind');
  });

  it('is none for a team with a row of ours in another table of the season', () => {
    // Its matches in that table disagree: a real gap, kept partial (review round 2).
    expect(
      providerOnlyRow([row('a', 6, 6), row('t', 6, undefined), row('b', 6, 6), row('t', 6, 4)]),
    ).toBeNull();
  });
});

/** T-2036: the reason a row absent from our tables is not set apart. */
describe('the provider-only verdict', () => {
  const row = (teamId: string, providerPlayed: number, ourPlayed: number | undefined) => ({
    teamId,
    providerPlayed,
    ourPlayed,
  });

  it('names each condition that held the row', () => {
    expect(providerOnlyVerdict([row('a', 6, 6), row('ind', 6, undefined)])).toEqual({
      teamId: 'ind',
    });
    expect(providerOnlyVerdict([row('a', 6, 5), row('ind', 6, undefined)])).toEqual({
      reason: '1 other rows disagree (first a)',
    });
    expect(providerOnlyVerdict([row('a', 6, 6), row('ind', 6, undefined)], ['a', 'q'])).toEqual({
      reason: '1 teams of our tables have no provider row (first q)',
    });
    expect(providerOnlyVerdict([row('x', 1, undefined), row('y', 1, undefined)])).toEqual({
      reason: '2 teams absent from our tables',
    });
  });
});
