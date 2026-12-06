import { describe, expect, it } from 'vitest';
import { providerOnlyRow, tableGap } from './ingestion-jobs.service';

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
});
