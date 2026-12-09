import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The page's language, as the locale proxy forwards it (T-1312).
let reader: string | null = 'fa';
vi.mock('next/headers', () => ({
  headers: async () => new Headers(reader === null ? {} : { 'x-fmip-locale': reader }),
}));

const {
  fetchAdminOverview,
  fetchBreakingNews,
  fetchCompetition,
  fetchEntityNews,
  fetchFixtureNews,
  fetchMatchCentre,
  fetchModelAccuracy,
  fetchModelUpset,
  fetchNewsSection,
  fetchScores,
  fetchStory,
  forgetStoryShown,
  STORY_SHOWN_HOLD_MS,
  storyShownTo,
} = await import('./api');

describe('the API client asks for names in the reader language (T-1312)', () => {
  const urls: string[] = [];

  beforeEach(() => {
    urls.length = 0;
    reader = 'fa';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        return new Response('{}', { status: 200 });
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('asks for the accuracy without its calibration only when told (T-1751)', async () => {
    await fetchModelAccuracy('month');
    await fetchModelAccuracy('week', { calibration: false });
    expect(urls[0]).toMatch(/\/model\/accuracy\?period=month(?:&locale=fa)?$/);
    expect(urls[1]).toMatch(/\/model\/accuracy\?period=week&calibration=omit(?:&locale=fa)?$/);
  });

  it('passes the reader locale on the scores list and the match centre', async () => {
    await fetchScores('from=2026-10-01&tz=Asia%2FTehran', undefined);
    await fetchMatchCentre('abc');
    expect(urls[0]).toMatch(/\/scores\?from=2026-10-01&tz=Asia%2FTehran&locale=fa$/);
    expect(urls[1]).toMatch(/\/fixtures\/abc\?locale=fa$/);
  });

  it('keeps a locale the caller chose, and leaves the console in English', async () => {
    await fetchCompetition('c1', '', 'ar');
    await fetchAdminOverview(undefined);
    expect(urls[0]).toMatch(/locale=ar$/);
    expect(urls[0]).not.toMatch(/locale=fa/);
    expect(urls[1]).toMatch(/\/admin\/overview$/);
  });

  it('asks for English too (D-178), and for nothing outside a page request', async () => {
    reader = 'en';
    await fetchMatchCentre('abc');
    reader = null;
    await fetchMatchCentre('abc');
    expect(urls[0]).toMatch(/\/fixtures\/abc\?locale=en$/);
    expect(urls[1]).toMatch(/\/fixtures\/abc$/);
  });

  it("asks for the model's upset of the day in the reader's zone and language (T-1507)", async () => {
    await fetchModelUpset({ date: '2026-10-25', tz: 'Asia/Tehran' });
    await fetchModelUpset();
    expect(urls[0]).toMatch(/\/model\/upset\?date=2026-10-25&tz=Asia%2FTehran&locale=fa$/);
    expect(urls[1]).toMatch(/\/model\/upset\?locale=fa$/);
  });

  it('asks for every news list in the page language, which keeps /fa to Persian sources (T-1718, D-348)', async () => {
    await fetchNewsSection('?section=latest&limit=31', 'fa', undefined);
    await fetchNewsSection('?section=trending&limit=5', 'fa', undefined);
    await fetchBreakingNews('fa');
    await fetchFixtureNews('m1', 'fa');
    await fetchEntityNews('team', 't1', 'fa');
    await fetchEntityNews('competition', 'c1', 'fa');
    await fetchEntityNews('person', 'p1', 'fa');
    await fetchStory('s1', null, 'fa');
    expect(urls).toHaveLength(8);
    for (const url of urls) expect(new URL(url).searchParams.get('locale')).toBe('fa');
    expect(urls[0]).toMatch(/\/news\?section=latest&limit=31&locale=fa$/);
    expect(urls[3]).toMatch(/\/fixtures\/m1\/news\?locale=fa$/);
    expect(urls[4]).toMatch(/\/teams\/t1\/news\?locale=fa$/);
    expect(urls[5]).toMatch(/\/competitions\/c1\/news\?locale=fa$/);
    expect(urls[6]).toMatch(/\/players\/p1\/news\?locale=fa$/);
  });
});

describe('storyShownTo holds the answer per story and locale (T-2010)', () => {
  const urls: string[] = [];
  let status = 200;

  beforeEach(() => {
    urls.length = 0;
    status = 200;
    forgetStoryShown();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        return new Response(status === 200 ? '{}' : '{"message":"x"}', { status });
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('asks once with the locale named, then answers from memory until the hold ends', async () => {
    const t0 = 1_000_000;
    expect(await storyShownTo('s1', 'fa', t0)).toBe(true);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/\/news\/stories\/s1\?locale=fa$/);
    expect(await storyShownTo('s1', 'fa', t0 + 1000)).toBe(true);
    expect(urls).toHaveLength(1);
    status = 404;
    expect(await storyShownTo('s1', 'fa', t0 + STORY_SHOWN_HOLD_MS + 1)).toBe(false);
    expect(urls).toHaveLength(2);
    // A 404 is a definite answer and is held too.
    expect(await storyShownTo('s1', 'fa', t0 + STORY_SHOWN_HOLD_MS + 2)).toBe(false);
    expect(urls).toHaveLength(2);
  });

  it('holds no failure other than a 404', async () => {
    status = 503;
    expect(await storyShownTo('s2', 'en', 1)).toBe(false);
    status = 200;
    expect(await storyShownTo('s2', 'en', 2)).toBe(true);
    expect(urls).toHaveLength(2);
  });
});

describe('an API answer that does not come is no answer (T-2064, D-502)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives every request a deadline longer than the API’s own wait for a connection', async () => {
    const { API_TIMEOUT_MS } = await import('./api');
    expect(API_TIMEOUT_MS).toBe(10_000);
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return new Response('{}', { status: 200 });
      }),
    );
    await fetchModelAccuracy('month');
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('gives a write a minute, not ten seconds (rev-2026-12-09-02)', async () => {
    const { API_WRITE_TIMEOUT_MS, apiRequest } = await import('./api');
    expect(API_WRITE_TIMEOUT_MS).toBe(60_000);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 200 })),
    );
    await apiRequest('/auth/register', { method: 'POST', body: {} });
    await apiRequest('/model/accuracy');
    expect(timeout.mock.calls.map((c) => c[0])).toEqual([60_000, 10_000]);
    timeout.mockRestore();
  });

  it('turns a timed-out request, or a body cut off by the deadline, into status 0', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }),
    );
    expect(await fetchModelAccuracy('month')).toMatchObject({ ok: false, status: 0 });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const body = new ReadableStream({
          start(controller) {
            controller.error(new DOMException('aborted', 'TimeoutError'));
          },
        });
        return new Response(body, { status: 200 });
      }),
    );
    expect(await fetchModelAccuracy('month')).toMatchObject({ ok: false, status: 0 });
  });
});
