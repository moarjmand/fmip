import type { MetadataRoute } from 'next';
import type { NewsStoryCard, ScoreCard, ScoresResponse } from '@fmip/contracts';
import { DEFAULT_LOCALE } from '@/i18n/locales';
import { fetchCompetitions, fetchNewsSection, fetchScores, fetchTeams } from './api';
import { isDemonstrationData } from './demonstration';
import { INDEXABLE_LOCALES, canonicalUrl, siteUrl } from './seo';

/**
 * The sitemap's contents (T-039, T-2004): the static pages, every competition
 * and team, the matches from the last fortnight to a week ahead, and the news
 * stories of the last fortnight, under each indexable locale with the same
 * language alternates the pages carry (`pageMetadata`). Split into files of
 * at most `SITEMAP_LIMIT` URLs behind an index at `/sitemap.xml`.
 *
 * Read only through our own API (rule 2) and held in this process for
 * `HOLD_MS`, so a crawler asking for the index and every file, or asking
 * again and again, costs the API one read per source an hour.
 */

export type Sitemap = MetadataRoute.Sitemap;

/** The protocol's ceiling per file (sitemaps.org); alternates are not counted. */
export const SITEMAP_LIMIT = 50_000;

/** Results this many days back (yesterday included) ... */
export const PAST_DAYS = 14;
/** ... and fixtures from today to this many days ahead. */
export const AHEAD_DAYS = 7;
/** News stories first published within this many days. */
export const NEWS_DAYS = 14;
/** Pages of `NEWS_PAGE_SIZE` stories read at most, newest first. */
export const NEWS_PAGES = 25;

/** How long one reading is kept; a reading with a source missing is kept less. */
export const HOLD_MS = 60 * 60 * 1000;
export const HOLD_PARTIAL_MS = 5 * 60 * 1000;

const STATIC_PATHS: { path: string; priority: number }[] = [
  { path: '', priority: 1 },
  { path: '/scores', priority: 0.9 },
  { path: '/competitions', priority: 0.8 },
  { path: '/news', priority: 0.8 },
  { path: '/about', priority: 0.6 },
  { path: '/leaderboard', priority: 0.5 },
  { path: '/search', priority: 0.3 },
];

/** The day `days` after `now`'s UTC day, as `YYYY-MM-DD`. */
export function utcDay(now: Date, days: number): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days));
  return d.toISOString().slice(0, 10);
}

/** What the sitemap is built from; each `null` is a source that did not answer. */
export interface SitemapSources {
  competitions: { id: string }[] | null;
  teams: { id: string }[] | null;
  fixtures: Pick<ScoreCard, 'id' | 'last_updated_at'>[] | null;
  stories: Pick<NewsStoryCard, 'story_id' | 'published_at' | 'fetched_at'>[] | null;
}

/** The later of two moments, either of which may be missing. */
function later(a: string | null, b: string | null): string | undefined {
  const at = [a, b].filter((x): x is string => x !== null && !Number.isNaN(Date.parse(x)));
  if (at.length === 0) return undefined;
  return at.reduce((x, y) => (Date.parse(y) > Date.parse(x) ? y : x));
}

/** Every entry, in order: static pages, competitions, teams, matches, stories. */
export function sitemapEntries(sources: SitemapSources, origin: string): Sitemap {
  const entries: Sitemap = [];
  const add = (
    path: string,
    priority: number,
    changeFrequency: Sitemap[number]['changeFrequency'],
    lastModified?: string,
  ): void => {
    const languages: Record<string, string> = {};
    for (const locale of INDEXABLE_LOCALES) languages[locale] = canonicalUrl(locale, path, origin);
    languages['x-default'] = canonicalUrl(DEFAULT_LOCALE, path, origin);
    for (const locale of INDEXABLE_LOCALES) {
      entries.push({
        url: canonicalUrl(locale, path, origin),
        ...(lastModified !== undefined ? { lastModified } : {}),
        changeFrequency,
        priority,
        alternates: { languages },
      });
    }
  };

  for (const { path, priority } of STATIC_PATHS) {
    add(path, priority, path === '/scores' ? 'hourly' : 'daily');
  }
  for (const c of sources.competitions ?? []) add(`/competition/${c.id}`, 0.8, 'daily');
  for (const t of sources.teams ?? []) add(`/team/${t.id}`, 0.7, 'daily');
  const seenFixtures = new Set<string>();
  for (const f of sources.fixtures ?? []) {
    if (seenFixtures.has(f.id)) continue;
    seenFixtures.add(f.id);
    add(`/match/${f.id}`, 0.6, 'hourly', later(f.last_updated_at, null));
  }
  const seenStories = new Set<string>();
  for (const s of sources.stories ?? []) {
    if (seenStories.has(s.story_id)) continue;
    seenStories.add(s.story_id);
    add(`/news/story/${s.story_id}`, 0.5, 'weekly', later(s.published_at, s.fetched_at));
  }
  return entries;
}

/** The entries in files of at most `limit`; always at least one file, so the index is never empty. */
export function sitemapChunks(entries: Sitemap, limit = SITEMAP_LIMIT): Sitemap[] {
  const chunks: Sitemap[] = [];
  for (let i = 0; i < entries.length; i += limit) chunks.push(entries.slice(i, i + limit));
  return chunks.length === 0 ? [[]] : chunks;
}

/** `/sitemap.xml`: one `<sitemap>` per file, `lastmod` the newest entry in it. */
export function sitemapIndexXml(chunks: Sitemap[], origin: string): string {
  const escape = (s: string): string =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rows = chunks.map((chunk, id) => {
    const newest = chunk
      .map((e) => (e.lastModified === undefined ? NaN : Date.parse(String(e.lastModified))))
      .filter((n) => !Number.isNaN(n))
      .reduce((a, b) => Math.max(a, b), -Infinity);
    const lastmod =
      newest === -Infinity ? '' : `<lastmod>${new Date(newest).toISOString()}</lastmod>`;
    return `<sitemap><loc>${escape(`${origin}/sitemaps/sitemap/${id}.xml`)}</loc>${lastmod}</sitemap>`;
  });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    rows.join('\n') +
    '\n</sitemapindex>\n'
  );
}

function scoreFixtures(r: { ok: true; data: ScoresResponse } | { ok: false }): ScoreCard[] | null {
  if (!r.ok) return null;
  return [...r.data.pinned, ...r.data.groups.flatMap((g) => g.fixtures)];
}

/** Read every source once, through the API. A source that fails is `null`, never a thrown page. */
export async function readSitemapSources(now = new Date()): Promise<SitemapSources> {
  const scores = (from: string, to: string) =>
    fetchScores(`from=${from}&to=${to}&tz=UTC`, undefined).then(scoreFixtures);
  const stories = async (): Promise<SitemapSources['stories']> => {
    const found: NonNullable<SitemapSources['stories']> = [];
    let before: string | null = null;
    for (let page = 0; page < NEWS_PAGES; page += 1) {
      const query =
        `?section=latest&from=${utcDay(now, -NEWS_DAYS)}&tz=UTC` +
        (before === null ? '' : `&before=${encodeURIComponent(before)}`);
      const r = await fetchNewsSection(query, undefined, undefined);
      if (!r.ok) return page === 0 ? null : found;
      found.push(...(r.data.stories.data ?? []));
      before = r.data.next_before;
      if (before === null) break;
    }
    return found;
  };
  const [competitions, teams, past, ahead, news] = await Promise.all([
    fetchCompetitions(),
    fetchTeams(),
    scores(utcDay(now, -PAST_DAYS), utcDay(now, -1)),
    scores(utcDay(now, 0), utcDay(now, AHEAD_DAYS)),
    stories(),
  ]);
  return {
    competitions,
    teams,
    fixtures: past === null && ahead === null ? null : [...(past ?? []), ...(ahead ?? [])],
    stories: news,
  };
}

function complete(s: SitemapSources): boolean {
  return s.competitions !== null && s.teams !== null && s.fixtures !== null && s.stories !== null;
}

let held: { until: number; chunks: Promise<Sitemap[]> } | null = null;

/**
 * The sitemap's files, read at most once per `HOLD_MS` in this process (a
 * reading with a source missing, `HOLD_PARTIAL_MS`). A demonstration
 * deployment lists nothing (T-087): one empty file, still an honest answer.
 */
export function sitemapFiles(now = Date.now()): Promise<Sitemap[]> {
  if (isDemonstrationData()) return Promise.resolve([[]]);
  if (held !== null && held.until > now) return held.chunks;
  const origin = siteUrl();
  const entry: { until: number; chunks: Promise<Sitemap[]> } = {
    until: now + HOLD_MS,
    chunks: readSitemapSources(new Date(now)).then((sources) => {
      if (!complete(sources)) entry.until = now + HOLD_PARTIAL_MS;
      return sitemapChunks(sitemapEntries(sources, origin));
    }),
  };
  // A reading that threw is not kept: the next request reads again.
  entry.chunks.catch(() => {
    entry.until = 0;
  });
  held = entry;
  return entry.chunks;
}

/** For tests: forget the held reading. */
export function forgetSitemap(): void {
  held = null;
}
