import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalisedNamesService, NAMES_TTL_MS } from './localised-names.service';

// The names cache and the skipped lookups (T-2115, rev-2026-12-09-04), with a
// fake pool that answers the two queries the service makes and counts them.
const ALPHA = '11111111-1111-4111-8111-111111111111';
const BETA = '22222222-2222-4222-8222-222222222222';
const SPAIN = '33333333-3333-4333-8333-333333333333';

function fakePool(languages: string[]) {
  const names: Record<string, Record<string, string>> = {
    fa: { [ALPHA]: 'آلفا' },
    en: { [BETA]: 'Beta FC' },
  };
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes('SELECT DISTINCT language')) {
      return { rows: languages.map((language) => ({ language })) };
    }
    const [locale, ids] = params as [string, string[]];
    const rows: { id: string; name: string | null; iso2: string | null }[] = [];
    for (const id of ids) {
      const name = names[locale]?.[id];
      if (name !== undefined) rows.push({ id, name, iso2: null });
      if (id === SPAIN) rows.push({ id, name: null, iso2: 'ES' });
    }
    return { rows };
  });
  return { pool: { query } as unknown as Pool, query };
}

const lookups = (query: ReturnType<typeof vi.fn>) =>
  query.mock.calls.filter(([sql]) => !String(sql).includes('SELECT DISTINCT language')).length;

const answer = () => ({
  home: { id: ALPHA, name: 'Alpha' },
  away: { id: BETA, name: 'Beta' },
  country: { id: SPAIN, name: 'Spain' },
});

describe('LocalisedNamesService cache (T-2115)', () => {
  const before = process.env.API_READ_CACHE;
  beforeEach(() => {
    delete process.env.API_READ_CACHE;
    vi.useFakeTimers({ now: Date.parse('2026-12-13T12:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
    if (before === undefined) delete process.env.API_READ_CACHE;
    else process.env.API_READ_CACHE = before;
  });

  it('looks the names up once for the same locale and entities, in any order, within the TTL', async () => {
    const { pool, query } = fakePool(['fa', 'en']);
    const service = new LocalisedNamesService(pool);
    const first = await service.localise(answer(), 'fa');
    expect(first.home.name).toBe('آلفا');
    expect(first.away.name).toBe('Beta');
    expect(first.country.name).toBe('اسپانیا');
    const reordered = { a: answer().country, b: answer().away, c: answer().home };
    const second = await service.localise(reordered, 'fa');
    expect(second.c.name).toBe('آلفا');
    expect(second.a.name).toBe('اسپانیا');
    expect(lookups(query)).toBe(1);

    // Another locale, or another set of entities, is its own entry.
    expect((await service.localise(answer(), 'en')).away.name).toBe('Beta FC');
    expect((await service.localise({ home: answer().home }, 'fa')).home.name).toBe('آلفا');
    expect(lookups(query)).toBe(3);

    // Past the TTL the names are read again.
    vi.advanceTimersByTime(NAMES_TTL_MS + 1);
    await service.localise(answer(), 'fa');
    expect(lookups(query)).toBe(4);
  });

  it('shares one lookup between concurrent reads of the same answer', async () => {
    const { pool, query } = fakePool(['fa']);
    const service = new LocalisedNamesService(pool);
    const [a, b] = await Promise.all([
      service.localise(answer(), 'fa'),
      service.localise(answer(), 'fa'),
    ]);
    expect(a.home.name).toBe('آلفا');
    expect(b.home.name).toBe('آلفا');
    expect(lookups(query)).toBe(1);
  });

  it('still looks up English, which has name rows of its own (D-210)', async () => {
    const { pool, query } = fakePool(['fa', 'en']);
    const service = new LocalisedNamesService(pool);
    const out = await service.localise(answer(), 'en');
    expect(out.away.name).toBe('Beta FC');
    // No CLDR rename in English: "Spain" stays the canonical name.
    expect(out.country.name).toBe('Spain');
    expect(lookups(query)).toBe(1);
  });

  it('skips the lookup for a locale with no name rows and no region names', async () => {
    const { pool, query } = fakePool(['fa', 'en']);
    const service = new LocalisedNamesService(pool);
    const payload = answer();
    expect(await service.localise(payload, 'en-GB')).toBe(payload);
    // A tag ICU has no data for.
    expect(await service.localise(payload, 'qqq')).toBe(payload);
    expect(lookups(query)).toBe(0);
    // The languages are read once for both, then kept.
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('still looks up a locale without name rows when its region names change a country', async () => {
    const { pool, query } = fakePool(['en']);
    const service = new LocalisedNamesService(pool);
    expect((await service.localise(answer(), 'de')).country.name).toBe('Spanien');
    expect(lookups(query)).toBe(1);
  });

  it('makes no query without a locale or without a named entity', async () => {
    const { pool, query } = fakePool(['fa']);
    const service = new LocalisedNamesService(pool);
    await service.localise(answer(), null);
    await service.localise({ score: 2 }, 'fa');
    expect(query).not.toHaveBeenCalled();
  });

  it('computes every read when API_READ_CACHE is off', async () => {
    process.env.API_READ_CACHE = 'off';
    const { pool, query } = fakePool(['fa']);
    const service = new LocalisedNamesService(pool);
    await service.localise(answer(), 'fa');
    await service.localise(answer(), 'fa');
    expect(lookups(query)).toBe(2);
  });
});
