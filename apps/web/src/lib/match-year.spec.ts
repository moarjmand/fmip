import { describe, expect, it } from 'vitest';
import { yearOfMatch } from './match-year';

describe('yearOfMatch (T-2411)', () => {
  const january = new Date('2027-01-10T12:00:00Z');
  const december = new Date('2026-12-28T12:00:00Z');
  const year = (day: string, now: Date, locale = 'en') =>
    yearOfMatch(locale, `${day}T14:00:00Z`, 'UTC', now);

  it('says the year of a match of another year that is more than half a year away', () => {
    expect(year('2025-09-23', december)).toBe('2025');
    expect(year('2026-06-20', january)).toBe('2026');
    expect(year('2027-08-14', december)).toBe('2027');
  });

  it('leaves a near match of another year, and any of this year, as a plain day', () => {
    expect(year('2026-12-20', january)).toBeNull();
    expect(year('2027-05-23', december)).toBeNull();
    expect(year('2026-01-10', december)).toBeNull();
  });

  it('goes by the locale’s own calendar', () => {
    // 10 March 2026 is still 1404 and 10 April is 1405, as December 2026 is.
    expect(year('2026-03-10', december, 'fa')).toBe('۱۴۰۴');
    expect(year('2026-04-10', december, 'fa')).toBeNull();
  });
});
