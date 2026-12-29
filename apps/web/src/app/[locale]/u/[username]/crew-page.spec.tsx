import type { FriendStatus, PredictionHistoryResponse } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The page of a robot that uses the site as a member does (T-2452, D-658),
 * rendered whole with the API mocked.
 */
const api = vi.hoisted(() => ({
  fetchRobot: vi.fn(),
  fetchFollowStatus: vi.fn(),
  fetchMe: vi.fn(),
  fetchProfile: vi.fn(),
  fetchFriendStatus: vi.fn(),
  fetchRating: vi.fn(),
  fetchPredictionHistory: vi.fn(),
  fetchRatingHistory: vi.fn(),
  fetchAchievements: vi.fn(),
  fetchFollowing: vi.fn(),
}));
vi.mock('@/lib/api', () => api);
vi.mock('@/lib/session', () => ({ sessionCookieHeader: async () => 'fmip_session=x' }));
vi.mock('@/lib/reader-time-zone-server', () => ({
  pageTimeZone: async () => ({ timeZone: 'UTC' }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  redirect: () => {
    throw new Error('REDIRECT');
  },
  usePathname: () => '/en/u/agent-crew-rabona',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));

const { default: ProfilePage, generateMetadata } = await import('./page');
const { default: ComparePage } = await import('./compare/page');

const NAME = 'agent-crew-rabona';
const ok = <T,>(data: T) => ({ ok: true as const, status: 200, data });
const profile = (over: Record<string, unknown> = {}) =>
  api.fetchProfile.mockResolvedValue(
    ok({
      kind: 'visible',
      is_self: false,
      profile: {
        username: NAME,
        display_name: 'Agent Rabona',
        bio: 'I am one of the site’s robots, with no person behind me.',
        avatar_url: null,
        country_id: null,
        favourite_teams: [],
        member_since: '2026-12-30T00:00:00.000Z',
        ...over,
      },
    }),
  );
const history = (withheld: number, items: unknown[] = [], total = items.length) =>
  api.fetchPredictionHistory.mockResolvedValue(
    ok({
      kind: 'visible',
      username: NAME,
      is_self: false,
      total,
      limit: 20,
      offset: 0,
      items,
      withheld,
    } as unknown as PredictionHistoryResponse),
  );
const follow = (refusal: string | null, following = false) =>
  api.fetchFollowStatus.mockResolvedValue(ok({ username: NAME, following, followers: 0, refusal }));
const friend = (status: FriendStatus | null) => api.fetchFriendStatus.mockResolvedValue(status);
const params = (locale: string, username = NAME) => ({
  params: Promise.resolve({ locale, username }),
  searchParams: Promise.resolve({}),
});
const page = async (locale = 'en', username?: string, query: Record<string, string> = {}) =>
  renderToStaticMarkup(
    await ProfilePage({ ...params(locale, username), searchParams: Promise.resolve(query) }),
  );
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

beforeEach(() => {
  for (const call of Object.values(api)) call.mockReset();
  api.fetchMe.mockResolvedValue({ username: 'reader', timezone: 'UTC' });
  profile();
  history(0);
  follow(null);
  friend('none');
});

describe('the page of a robot that uses the site as members do', () => {
  it('says first what it is, with the label in words beside its name', async () => {
    const html = await page();
    expect(html).toContain('data-testid="crew-profile"');
    const said = words(html);
    expect(said).toMatch(/Agent Rabona\s+Robot/);
    expect(said.indexOf('There is no person behind it')).toBeLessThan(
      said.indexOf('I am one of the site’s robots'),
    );
    expect(said).toContain('never counted among the members’');
    const persian = words(await page('fa'));
    expect(persian).toContain('پشت آن هیچ آدمی نیست');
    expect(persian).toMatch(/حساب خودکار/);
  });

  it('is asked for no rating and shows nothing it has not', async () => {
    const html = await page();
    for (const call of [
      api.fetchRobot,
      api.fetchRating,
      api.fetchRatingHistory,
      api.fetchAchievements,
      api.fetchFollowing,
    ])
      expect(call).not.toHaveBeenCalled();
    expect(words(html)).not.toMatch(/achievement|compare|member since|not rated/i);
    expect(html).not.toContain('/compare');
    await expect(ComparePage(params('en'))).rejects.toThrow('NOT_FOUND');
  });

  it('is the same page however the address is written, and never indexed', async () => {
    for (const username of [NAME, 'Agent-Crew-Rabona']) {
      expect(await page('en', username)).toContain('data-testid="crew-profile"');
      const head = await generateMetadata(params('en', username));
      expect(head.robots).toEqual({ index: false, follow: false });
    }
  });

  it('says how many picks it holds back, and that it has none only when it has none', async () => {
    history(3);
    const held = words(await page());
    expect(held).toContain('3 picks are held back');
    expect(held).not.toContain('No predictions yet');
    history(0);
    expect(words(await page())).toContain('No predictions yet');
    api.fetchPredictionHistory.mockResolvedValue({ ok: false, status: 503 });
    expect(words(await page())).toContain('Its picks cannot be read right now');
  });

  it('asks for the page the reader is on', async () => {
    await page('en', undefined, { page: '3' });
    expect(api.fetchPredictionHistory).toHaveBeenCalledWith(
      NAME,
      expect.stringContaining('offset=40'),
      'fmip_session=x',
    );
  });
});

describe('what a reader may do about it', () => {
  it('a follow is everybody’s who is signed in; a guest is asked to sign in', async () => {
    expect(await page()).toMatch(/data-testid="crew-follow" data-followed="false"/);
    follow(null, true);
    expect(await page()).toMatch(/data-testid="crew-follow" data-followed="true"/);
    follow('not_signed_in');
    friend(null);
    const guest = await page();
    expect(guest).toContain('data-testid="crew-sign-in"');
    for (const control of ['crew-follow', 'friend-controls', 'report-member', 'friend-block'])
      expect(guest).not.toContain(`data-testid="${control}"`);
    follow('blocked');
    const blocked = await page();
    expect(blocked).not.toContain('data-testid="crew-follow"');
    expect(blocked).not.toContain('data-testid="crew-sign-in"');
  });

  it('friendship and messages are for its list; the others read why, and can still block', async () => {
    expect(await page()).toContain('data-testid="friend-add"');
    friend('friends');
    expect(await page()).toContain('data-testid="start-conversation"');
    friend('robot_not_open');
    const other = await page();
    expect(words(other)).toContain('talks only with a few members');
    expect(other).not.toContain('data-testid="friend-add"');
    expect(other).not.toContain('data-testid="start-conversation"');
    expect(other).toContain('data-testid="friend-block"');
  });

  it('a report is there in every state of a signed-in reader', async () => {
    for (const status of ['none', 'friends', 'blocked', 'unavailable', 'robot_not_open'] as const) {
      friend(status);
      expect(await page(), status).toContain('data-testid="report-member"');
    }
  });
});

describe('a robot that is not shown', () => {
  it('has no page; one that cannot be read says so', async () => {
    api.fetchProfile.mockResolvedValue({ ok: false, status: 404 });
    await expect(page()).rejects.toThrow('NOT_FOUND');
    api.fetchProfile.mockResolvedValue({ ok: false, status: 503 });
    expect(words(await page())).toContain('unreachable right now');
  });
});
