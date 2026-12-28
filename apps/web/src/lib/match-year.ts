import { formatDate } from '@/i18n/format';

/** Within half a year, on either side of now, a day and a month name one day only. */
const PLAIN_FOR_MS = 182 * 24 * 60 * 60 * 1000;

/**
 * The year to write beside a match's day in a list, or `null` where the day
 * and the month say enough (T-2410, T-2411): only a match of another year,
 * by the locale's own calendar, and more than half a year away. In January
 * the matches of December are still plain days.
 */
export function yearOfMatch(
  locale: string,
  kickoffAt: string,
  timeZone: string,
  now: Date = new Date(),
): string | null {
  if (Math.abs(now.getTime() - Date.parse(kickoffAt)) <= PLAIN_FOR_MS) return null;
  const yearOf = (iso: string) => formatDate(locale, iso, timeZone, { year: 'numeric' });
  const year = yearOf(kickoffAt);
  return year === yearOf(now.toISOString()) ? null : year;
}
