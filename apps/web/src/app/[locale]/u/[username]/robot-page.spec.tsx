import type { RobotPick, RobotResponse } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A robot's own page (T-2367, D-610), rendered whole with the API mocked: its
 * rule, record and picks, and nothing that only a person has.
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
vi.mock('@/lib/panel-social-actions', () => ({ setRobotFollowAction: async () => undefined }));
vi.mock('@/lib/report-actions', () => ({ reportMemberAction: async () => null }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  redirect: () => {
    throw new Error('REDIRECT');
  },
  usePathname: () => '/en/u/agent-form',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));

const { default: ProfilePage, generateMetadata } = await import('./page');
const { default: ComparePage } = await import('./compare/page');

const ok = <T,>(data: T) => ({ ok: true as const, status: 200, data });
const SINCE = '2026-12-29T00:00:00.000Z';
const pick = (over: Partial<RobotPick> = {}, status = 'finished'): RobotPick => ({
  match: {
    id: 'm1',
    kickoff_at: '2026-12-20T15:00:00.000Z',
    status,
    competition: { id: 'c1', name: 'Premier League' },
    home: { id: 'h1', name: 'Arsenal' },
    away: { id: 'a1', name: 'Everton' },
  },
  pick: { home: 2, away: 1, confidence: 4 },
  said: { en: 'Won five; the last one 0–0.', fa: 'پنج برد؛ آخری ۰–۰.' },
  picked_at: '2026-12-19T15:00:00.000Z',
  result: { kind: 'settled', home: 1, away: 1, outcome_right: false, score_right: false },
  ...over,
});
const answer = (over: Partial<RobotResponse> = {}) =>
  api.fetchRobot.mockResolvedValue(
    ok({
      generated_at: SINCE,
      robot: {
        username: 'agent-form',
        acting: true,
        rule: { version: 1, en: 'The better form.', fa: 'فرم بهتر.', since: SINCE },
        record: { settled: 40, outcome_right: 18, score_right: 3, passed: 5 },
      },
      rules: [{ version: 1, en: 'The better form.', fa: 'فرم بهتر.', since: SINCE }],
      picks: [pick()],
      total: 1,
      withheld: 0,
      page: 1,
      ...over,
    }),
  );
const follow = (refusal: string | null, following = false) =>
  api.fetchFollowStatus.mockResolvedValue(
    ok({ username: 'agent-form', following, followers: 0, refusal }),
  );
const params = (locale: string, username = 'agent-form') => ({
  params: Promise.resolve({ locale, username }),
  searchParams: Promise.resolve({}),
});
const page = async (locale = 'en', username?: string, query: Record<string, string> = {}) =>
  renderToStaticMarkup(
    await ProfilePage({
      ...params(locale, username),
      searchParams: Promise.resolve(query),
    }),
  );
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

beforeEach(() => {
  for (const call of Object.values(api)) call.mockReset();
  api.fetchMe.mockResolvedValue(null);
  answer();
  follow(null);
});

describe('a robot’s page', () => {
  it('has its rule, its record and what it said of each match', async () => {
    const said = words(await page());
    expect(said).toContain('there is no person behind it');
    expect(said).toContain('The better form.');
    expect(said).toContain('45%');
    expect(said).toContain('18 of 40 results right');
    expect(said).toContain('Arsenal v Everton');
    // Its own words, a score in them on one line.
    expect(said).toContain('Won five; the last one 0\u2060–\u20600.');
    expect(said).toMatch(/Wrong outcome · after 90 minutes 1–1/);
    const persian = words(await page('fa'));
    expect(persian).toContain('فرم بهتر.');
    expect(persian).toContain('پنج برد');
    expect(persian).not.toContain('Won five');
  });

  it('asks for nothing that only a person has, and shows none of it', async () => {
    const html = await page();
    for (const call of [
      api.fetchProfile,
      api.fetchFriendStatus,
      api.fetchRating,
      api.fetchRatingHistory,
      api.fetchAchievements,
      api.fetchPredictionHistory,
    ])
      expect(call).not.toHaveBeenCalled();
    expect(words(html)).not.toMatch(/friend|message|rating|achievement|compare|member since/i);
    expect(html).not.toContain('/compare');
    await expect(ComparePage(params('en'))).rejects.toThrow('NOT_FOUND');
  });

  it('is the same page however the address is written, and never indexed', async () => {
    for (const username of ['agent-form', 'Agent-Form']) {
      expect(await page('en', username)).toContain('data-testid="robot-profile"');
      api.fetchProfile.mockResolvedValue(ok({ kind: 'visible' }));
      const head = await generateMetadata(params('en', username));
      expect(head.title).toBe('Agent Form · Stadiomind');
      expect(head.robots).toEqual({ index: false, follow: false });
    }
  });

  it('says how many picks it holds back, and why', async () => {
    answer({ picks: [], total: 0, withheld: 3 });
    const said = words(await page());
    expect(said).toContain('3 picks are held back');
    expect(said).toContain('once you have predicted that match yourself, or at kick-off');
    expect(said).not.toContain('It has made no pick yet');
    answer({ picks: [], total: 0, withheld: 0 });
    expect(words(await page())).toContain('It has made no pick yet');
  });

  it('says how a pick stands before there is a result', async () => {
    const ahead = pick({ result: null }, 'scheduled');
    ahead.match.kickoff_at = '2999-01-01T00:00:00.000Z';
    answer({ picks: [ahead] });
    expect(words(await page())).toContain('Not started yet');
    answer({ picks: [pick({ result: null }, 'live')] });
    expect(words(await page())).toContain('Awaiting result');
    answer({ picks: [pick({ result: { kind: 'void' } }, 'cancelled')] });
    expect(words(await page())).toContain('Void');
  });

  it('gives no share under the floor', async () => {
    answer({
      robot: {
        username: 'agent-form',
        acting: false,
        rule: { version: 2, en: 'New rule.', fa: 'تازه.', since: SINCE },
        record: { settled: 12, outcome_right: 9, score_right: 1, passed: 0 },
      },
      rules: [
        { version: 2, en: 'New rule.', fa: 'تازه.', since: SINCE },
        { version: 1, en: 'Old rule.', fa: 'کهنه.', since: SINCE },
      ],
    });
    const said = words(await page());
    expect(said).toContain('12 of 30 finished picks');
    expect(said).not.toContain('75%');
    expect(said).toContain('not predicting at the moment');
    expect(said).toContain('With fewer than 30 finished picks');
    expect(said).toMatch(/1 earlier version of its rule Old rule\. From 29 December 2026/);
  });

  it('has a page for each twenty picks', async () => {
    answer({ total: 45, page: 2 });
    const html = await page('en', undefined, { page: '2' });
    expect(api.fetchRobot).toHaveBeenCalledWith('agent-form', 2, 'fmip_session=x');
    expect(html).toContain('href="/en/u/agent-form"');
    expect(html).toContain('href="/en/u/agent-form?page=3"');
    await page('en', undefined, { page: '99999' });
    expect(api.fetchRobot).toHaveBeenLastCalledWith('agent-form', 800, 'fmip_session=x');
  });
});

describe('following it', () => {
  it('is a member’s, a guest is asked to sign in, and one who cannot is told nothing', async () => {
    expect(await page()).toMatch(/data-testid="robot-follow" data-followed="false"/);
    follow(null, true);
    expect(await page()).toMatch(/data-testid="robot-follow" data-followed="true"/);
    follow('not_signed_in');
    const guest = await page();
    expect(guest).toContain('data-testid="robot-sign-in"');
    expect(guest).not.toContain('data-testid="robot-follow"');
    follow('blocked');
    const blocked = await page();
    expect(blocked).not.toContain('data-testid="robot-follow"');
    expect(blocked).not.toContain('data-testid="robot-sign-in"');
  });
});

describe('reporting it (D-650)', () => {
  it('is anybody’s who is signed in, one who blocked it too, and no guest’s', async () => {
    expect(await page()).not.toContain('data-testid="report-member"');
    api.fetchMe.mockResolvedValue({ username: 'reader', timezone: 'UTC' });
    const html = await page();
    expect(html).toContain('data-testid="report-member"');
    expect(html).not.toContain('data-testid="friend-block"');
    follow('blocked');
    expect(await page()).toContain('data-testid="report-member"');
  });
});

describe('a robot that is not shown', () => {
  it('has no page; one that cannot be read says so', async () => {
    api.fetchRobot.mockResolvedValue({ ok: false, status: 404 });
    await expect(page()).rejects.toThrow('NOT_FOUND');
    api.fetchRobot.mockResolvedValue({ ok: false, status: 503 });
    expect(words(await page())).toContain('unreachable right now');
  });
});
