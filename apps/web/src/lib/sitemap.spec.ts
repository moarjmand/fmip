import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  fetchCompetitions: vi.fn(),
  fetchTeams: vi.fn(),
  fetchScores: vi.fn(),
  fetchNewsSection: vi.fn(),
}));
vi.mock('./api', () => api);
vi.mock('./demonstration', () => ({ isDemonstrationData: () => false }));

import {
  AHEAD_DAYS,
  HOLD_MS,
  HOLD_PARTIAL_MS,
  NEWS_PAGES,
  PAST_DAYS,
  forgetSitemap,
  readSitemapSources,
  sitemapChunks,
  sitemapEntries,
  sitemapFiles,
  sitemapIndexXml,
  utcDay,
} from './sitemap';

const ORIGIN = 'https://example.test';
const NOW = new Date('2026-12-01T10:00:00Z');

const scoresAnswer = (ids: { id: string; last_updated_at: string }[]) => ({
  ok: true,
  data: { pinned: [], groups: [{ fixtures: ids }] },
});
const newsAnswer = (
  stories: { story_id: string; published_at: string | null; fetched_at: string }[],
  next_before: string | null,
) => ({ ok: true, data: { stories: { data: stories }, next_before } });

beforeEach(() => {
  forgetSitemap();
  api.fetchCompetitions.mockResolvedValue([{ id: 'comp-1' }]);
  api.fetchTeams.mockResolvedValue([{ id: 'team-1' }]);
  api.fetchScores.mockImplementation(async (query: string) =>
    query.includes(`from=${utcDay(NOW, -PAST_DAYS)}`)
      ? scoresAnswer([{ id: 'past-1', last_updated_at: '2026-11-30T22:00:00Z' }])
      : scoresAnswer([{ id: 'next-1', last_updated_at: '2026-11-29T08:00:00Z' }]),
  );
  api.fetchNewsSection.mockImplementation(async (query: string) =>
    query.includes('before=')
      ? newsAnswer(
          [{ story_id: 'story-2', published_at: null, fetched_at: '2026-11-28T09:00:00Z' }],
          null,
        )
      : newsAnswer(
          [
            {
              story_id: 'story-1',
              published_at: '2026-11-30T07:00:00Z',
              fetched_at: '2026-11-30T07:05:00Z',
            },
          ],
          'cursor-1',
        ),
  );
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('the sitemap (T-2004)', () => {
  it('reads a fortnight of results and a week ahead, through the API, in two ranges the API allows', async () => {
    await readSitemapSources(NOW);
    const queries = api.fetchScores.mock.calls.map((c) => c[0] as string);
    expect(queries).toEqual([
      'from=2026-11-17&to=2026-11-30&tz=UTC',
      'from=2026-12-01&to=2026-12-08&tz=UTC',
    ]);
    // `GET /scores` refuses a range over 14 days.
    expect(PAST_DAYS).toBeLessThanOrEqual(14);
    expect(AHEAD_DAYS + 1).toBeLessThanOrEqual(14);
  });

  it('pages through the latest news of the window and stops at the last page', async () => {
    const sources = await readSitemapSources(NOW);
    expect(sources.stories?.map((s) => s.story_id)).toEqual(['story-1', 'story-2']);
    const queries = api.fetchNewsSection.mock.calls.map((c) => c[0] as string);
    expect(queries[0]).toBe('?section=latest&from=2026-11-17&tz=UTC');
    expect(queries[1]).toBe('?section=latest&from=2026-11-17&tz=UTC&before=cursor-1');
  });

  it('never reads more than NEWS_PAGES pages of news', async () => {
    api.fetchNewsSection.mockResolvedValue(newsAnswer([], 'again'));
    await readSitemapSources(NOW);
    expect(api.fetchNewsSection).toHaveBeenCalledTimes(NEWS_PAGES);
  });

  it('lists matches and stories in every indexable locale, with alternates and their real lastmod', async () => {
    const entries = sitemapEntries(await readSitemapSources(NOW), ORIGIN);
    const match = entries.filter((e) => e.url.endsWith('/match/past-1'));
    expect(match.map((e) => e.url)).toEqual([
      `${ORIGIN}/en/match/past-1`,
      `${ORIGIN}/fa/match/past-1`,
    ]);
    expect(match[0]?.lastModified).toBe('2026-11-30T22:00:00Z');
    expect(match[0]?.alternates?.languages).toEqual({
      en: `${ORIGIN}/en/match/past-1`,
      fa: `${ORIGIN}/fa/match/past-1`,
      'x-default': `${ORIGIN}/en/match/past-1`,
    });
    const story = entries.find((e) => e.url === `${ORIGIN}/fa/news/story/story-1`);
    expect(story?.lastModified).toBe('2026-11-30T07:05:00Z');
    const unpublished = entries.find((e) => e.url === `${ORIGIN}/en/news/story/story-2`);
    expect(unpublished?.lastModified).toBe('2026-11-28T09:00:00Z');
    // A team has no change time we could honestly name: no lastmod rather than an invented one.
    const team = entries.find((e) => e.url === `${ORIGIN}/en/team/team-1`);
    expect(team).toBeDefined();
    expect(team?.lastModified).toBeUndefined();
    expect(entries.some((e) => e.url.includes('/x-rtl/'))).toBe(false);
    expect(entries.some((e) => e.url.includes('/privacy'))).toBe(false);
  });

  it('lists a match once, even when the API answers it twice', () => {
    const entries = sitemapEntries(
      {
        competitions: [],
        teams: [],
        fixtures: [
          { id: 'm', last_updated_at: '2026-11-30T00:00:00Z' },
          { id: 'm', last_updated_at: '2026-11-30T00:00:00Z' },
        ],
        stories: [],
      },
      ORIGIN,
    );
    expect(entries.filter((e) => e.url === `${ORIGIN}/en/match/m`)).toHaveLength(1);
  });

  it('splits into files of at most the limit, and the index names each with its newest lastmod', () => {
    const entries = Array.from({ length: 5 }, (_, i) => ({
      url: `${ORIGIN}/en/match/${i}`,
      lastModified: `2026-11-2${i}T00:00:00.000Z`,
    }));
    const chunks = sitemapChunks(entries, 2);
    expect(chunks.map((c) => c.length)).toEqual([2, 2, 1]);
    const xml = sitemapIndexXml(chunks, ORIGIN);
    expect(xml).toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml).toContain(
      `<sitemap><loc>${ORIGIN}/sitemaps/sitemap/0.xml</loc><lastmod>2026-11-21T00:00:00.000Z</lastmod></sitemap>`,
    );
    expect(xml).toContain(`<loc>${ORIGIN}/sitemaps/sitemap/2.xml</loc><lastmod>2026-11-24T00:00:00.000Z`);
    expect(xml.match(/<sitemap>/g)).toHaveLength(3);
  });

  it('keeps one file when there is nothing, so the index is never empty', () => {
    expect(sitemapChunks([])).toEqual([[]]);
    expect(sitemapIndexXml([[]], ORIGIN)).toContain(`<loc>${ORIGIN}/sitemaps/sitemap/0.xml</loc></sitemap>`);
  });

  it('reads the API once an hour, however often it is asked', async () => {
    const t0 = NOW.getTime();
    await sitemapFiles(t0);
    await sitemapFiles(t0 + 1000);
    await sitemapFiles(t0 + HOLD_MS - 1);
    expect(api.fetchTeams).toHaveBeenCalledTimes(1);
    await sitemapFiles(t0 + HOLD_MS + 1);
    expect(api.fetchTeams).toHaveBeenCalledTimes(2);
  });

  it('reads again sooner when a source did not answer, and still lists what did', async () => {
    api.fetchTeams.mockResolvedValue(null);
    const t0 = NOW.getTime();
    const [file] = await sitemapFiles(t0);
    expect(file?.some((e) => e.url.endsWith('/match/past-1'))).toBe(true);
    await sitemapFiles(t0 + HOLD_PARTIAL_MS + 1);
    expect(api.fetchTeams).toHaveBeenCalledTimes(2);
  });
});
