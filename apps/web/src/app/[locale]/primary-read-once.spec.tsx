import type * as ReactModule from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Navigation from 'next/navigation';
import type * as Api from '@/lib/api';

/**
 * T-2067: the player, team, match and competition pages (and, T-2404, the
 * comparison of players) read their primary data once per request. `generateMetadata` and the page share it through
 * React's `cache()`, so the two never disagree (one indexable while the other
 * shows the "cannot be shown right now" state) and the API is asked once.
 *
 * Outside a server render React's `cache()` keeps nothing, so here it is
 * stood in for by one that keeps each answer by its arguments until the
 * request (the test) ends -- what React does for one server request.
 */

const request = vi.hoisted(() => ({ kept: new Map<string, unknown>() }));

vi.mock('react', async (original) => ({
  ...(await original<typeof ReactModule>()),
  cache: <A extends unknown[], R>(fn: (...args: A) => R) => {
    const own = Symbol('cached');
    return (...args: A): R => {
      const key = `${own.toString()}:${String(fn)}:${JSON.stringify(args)}`;
      if (!request.kept.has(key)) request.kept.set(key, fn(...args));
      return request.kept.get(key) as R;
    };
  },
}));

// Every read of the API answers busy: the page then draws its honest state
// without reaching anything past its primary read.
vi.mock('@/lib/api', async (original) => {
  const real = await original<typeof Api>();
  const busy = async () => ({ ok: false, status: 503, error: null, setCookie: null });
  const mocked: Record<string, unknown> = { ...real };
  for (const [name, value] of Object.entries(real)) {
    if (name.startsWith('fetch') && typeof value === 'function') mocked[name] = vi.fn(busy);
  }
  return mocked;
});
vi.mock('@/lib/session', () => ({ sessionCookieHeader: async () => undefined }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof Navigation>()),
  notFound: () => {
    throw new Error('not found');
  },
}));

const api = (await import('@/lib/api')) as unknown as Record<string, ReturnType<typeof vi.fn>>;

const pages = {
  player: { load: () => import('./player/[id]/page'), read: 'fetchPlayer' },
  'player compare': { load: () => import('./player/[id]/compare/page'), read: 'fetchPlayer' },
  team: { load: () => import('./team/[id]/page'), read: 'fetchTeam' },
  match: { load: () => import('./match/[id]/page'), read: 'fetchMatchCentre' },
  competition: { load: () => import('./competition/[id]/page'), read: 'fetchCompetition' },
};

const ID = '00000000-0000-4000-8000-00000000b001';

describe.each(Object.entries(pages))('the %s page', (_, page) => {
  beforeEach(() => {
    request.kept.clear();
    for (const fn of Object.values(api)) if (vi.isMockFunction(fn)) fn.mockClear();
  });

  it('reads its primary data once for the metadata and the page together', async () => {
    const { default: Page, generateMetadata } = await page.load();
    const props = {
      params: Promise.resolve({ locale: 'en', id: ID }),
      searchParams: Promise.resolve({}),
    } as never;
    const meta = await generateMetadata(props);
    // The match page's one read asks twice on a 5xx (`retryUnreachable`).
    const byMetadata = api[page.read]!.mock.calls.length;
    expect(byMetadata).toBe(page.read === 'fetchMatchCentre' ? 2 : 1);
    await Page(props);
    expect(api[page.read]).toHaveBeenCalledTimes(byMetadata);
    // And the two agree: the busy answer is not indexed.
    expect(meta.robots).toEqual({ index: false, follow: false });
    // The first import of a page module is slow on a cold transform.
  }, 90_000);
});
