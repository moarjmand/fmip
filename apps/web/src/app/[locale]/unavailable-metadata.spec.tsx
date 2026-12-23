import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Api from '@/lib/api';

/**
 * T-2067 (D-505): when the primary read of a player, team, match or
 * competition page fails for any reason but 404 -- the API busy (503),
 * failing (500, 502) or not answering (status 0) -- the page's "cannot be shown right now" state is never indexed:
 * robots `noindex` and no canonical. A 404 keeps its own handling, and a page
 * whose data came is indexable as before.
 */

const api = vi.hoisted(() => ({
  fetchPlayer: vi.fn(),
  fetchTeam: vi.fn(),
  fetchMatchCentre: vi.fn(),
  fetchCompetition: vi.fn(),
  fetchCoach: vi.fn(),
  fetchProfile: vi.fn(),
  fetchPredictionShare: vi.fn(),
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  ...api,
}));
vi.mock('@/lib/session', () => ({ sessionCookieHeader: async () => undefined }));

const pages = {
  player: { load: () => import('./player/[id]/page'), read: api.fetchPlayer },
  team: { load: () => import('./team/[id]/page'), read: api.fetchTeam },
  match: { load: () => import('./match/[id]/page'), read: api.fetchMatchCentre },
  competition: { load: () => import('./competition/[id]/page'), read: api.fetchCompetition },
  coach: { load: () => import('./coach/[id]/page'), read: api.fetchCoach },
  member: { load: () => import('./u/[username]/page'), read: api.fetchProfile },
};

let id = 0;
/** A fresh id per call: the match page keeps its read per id for the request. */
const nextId = () => `00000000-0000-4000-8000-${(++id).toString().padStart(12, '0')}`;

const failed = (status: number) => ({ ok: false, status, error: null, setCookie: null });

describe.each(Object.entries(pages))('the %s page when its data did not come', (_, page) => {
  beforeEach(() => {
    page.read.mockReset();
  });

  const metadata = async () => {
    const { generateMetadata } = await page.load();
    return generateMetadata({
      params: Promise.resolve({ locale: 'en', id: nextId(), username: `member_${id}` }),
      searchParams: Promise.resolve({}),
    } as never);
  };

  it.each([503, 0, 500, 502])(
    'is not indexed and has no canonical when the read answered %i',
    async (status) => {
      page.read.mockResolvedValue(failed(status));
      const meta = await metadata();
      expect(meta.robots).toEqual({ index: false, follow: false });
      expect(meta.alternates).toBeNull();
      expect(typeof meta.title).toBe('string');
    },
    // The first import of a page module is slow on a cold transform.
    90_000,
  );

  it('titles a 404 as the page not found, never indexed, without a canonical (T-2195)', async () => {
    page.read.mockResolvedValue(failed(404));
    const meta = await metadata();
    expect(meta.title).toBe('Page not found · Stadiomind');
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect(meta.alternates).toBeNull();
  }, 90_000);
});

describe('the pages that keep their own rule beside the 404 title (T-2224)', () => {
  it('titles an unknown shared pick as not found and still sends no referrer', async () => {
    api.fetchPredictionShare.mockResolvedValue(failed(404));
    const { generateMetadata } = await import('./called-it/[token]/page');
    const meta = await generateMetadata({
      params: Promise.resolve({ locale: 'en', token: 'unknown' }),
    });
    expect(meta.title).toBe('Page not found · Stadiomind');
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect(meta.referrer).toBe('no-referrer');
  }, 90_000);

  it('gives a profile its owner hides the title of its address, nothing more', async () => {
    api.fetchProfile.mockResolvedValue({
      ok: true,
      status: 200,
      data: { kind: 'restricted', username: 'hidden_one' },
      setCookie: null,
    });
    const { generateMetadata } = await import('./u/[username]/page');
    const meta = await generateMetadata({
      params: Promise.resolve({ locale: 'en', username: 'hidden_one' }),
    });
    expect(meta.title).toBe('@hidden_one · Stadiomind');
  }, 90_000);

  it.each([
    ['a malformed player', 'nobody', {}],
    ['a malformed second player', '00000000-0000-4000-8000-00000000aaaa', { with: 'nobody' }],
    [
      'a second player who does not exist',
      '00000000-0000-4000-8000-00000000aaaa',
      { with: '00000000-0000-4000-8000-00000000bbbb' },
    ],
  ])(
    'titles a comparison with %s as not found',
    async (_, player, query) => {
      api.fetchPlayer.mockReset();
      api.fetchPlayer.mockResolvedValue(failed(404));
      const { generateMetadata } = await import('./player/[id]/compare/page');
      const meta = await generateMetadata({
        params: Promise.resolve({ locale: 'en', id: player }),
        searchParams: Promise.resolve(query),
      });
      expect(meta.title).toBe('Page not found · Stadiomind');
      expect(meta.robots).toEqual({ index: false, follow: false });
    },
    90_000,
  );
});
