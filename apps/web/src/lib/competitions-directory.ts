import type { CompetitionDirectoryEntry } from '@fmip/contracts';

/** How many competitions a rail names before "All competitions" covers the rest. */
export const BAR_COMPETITIONS = 12;

type Query = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined): string =>
  (Array.isArray(value) ? value[0] : value) ?? '';

/**
 * What the All competitions page's filter opens with (T-1433, T-2293): the
 * words of `?q=`. `?country=eng`, the address of a country while the page had
 * a tile for each (T-1612, D-283), still opens that country's competitions:
 * its name is put before the words. A code of no country we follow says
 * nothing, so an old link opens the whole list and not an empty one.
 */
export function directoryFilter(
  directory: readonly Pick<CompetitionDirectoryEntry, 'country'>[],
  query: Query,
): string {
  const code = one(query.country).trim().toLowerCase();
  const country =
    code === ''
      ? undefined
      : directory.find((c) => c.country?.code?.toLowerCase() === code)?.country;
  return [country?.name ?? '', one(query.q).slice(0, 80)]
    .filter((part) => part.trim() !== '')
    .join(' ');
}
