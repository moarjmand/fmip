import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import robots, { CRAWL_DELAY_SECONDS, THROTTLED_CRAWLERS } from '../app/robots';
import { pageMetadata } from './seo';
import { isSiteNoindex } from './site-noindex';
import { sitemapFiles } from './sitemap';

vi.mock('@/lib/api', () => ({
  fetchHeldLocales: async () => ({ ok: true, data: { held: [] } }),
}));
const { proxy } = await import('../proxy');
const { generateMetadata } = await import('../app/[locale]/layout');

/**
 * The invite weeks' switch (T-2048, D-496): `SITE_NOINDEX=on` closes the
 * whole site to search engines; off, robots.txt and the pages are exactly as
 * before.
 */

const ORIGIN = 'https://stadiomind.example';
const page = { locale: 'en', path: '/scores', title: 'Scores' };

beforeEach(() => {
  vi.stubEnv('SITE_URL', ORIGIN);
  vi.stubEnv('DEMONSTRATION_DATA', '');
  vi.stubEnv('CONSOLE_HOST', '');
  vi.stubEnv('CONSOLE_PATH', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('what turns the switch on', () => {
  it('is `on`, in any case, with whitespace forgiven', () => {
    for (const value of ['on', 'ON', ' On ']) {
      expect(isSiteNoindex({ SITE_NOINDEX: value }), value).toBe(true);
    }
  });

  it('is nothing else, and absent is off', () => {
    for (const value of ['off', 'true', '1', 'yes', '', 'onn']) {
      expect(isSiteNoindex({ SITE_NOINDEX: value }), value).toBe(false);
    }
    expect(isSiteNoindex({})).toBe(false);
  });
});

describe('robots.txt', () => {
  it('lets crawlers fetch pages, so they read noindex, and names no sitemap when on', () => {
    // A page a crawler may not fetch keeps its place in an index as a bare
    // URL; only its noindex takes it out (review rev-2026-12-07-04).
    vi.stubEnv('SITE_NOINDEX', 'on');
    const on = robots();
    vi.stubEnv('SITE_NOINDEX', 'off');
    const off = robots();
    expect(on.rules).toEqual(off.rules);
    expect(on.sitemap).toBeUndefined();
  });

  it('lists no page in the sitemap when on (rev-2026-12-07-05)', async () => {
    vi.stubEnv('SITE_NOINDEX', 'on');
    await expect(sitemapFiles()).resolves.toEqual([[]]);
  });

  it('is unchanged when off, the throttled crawlers and the sitemap included', () => {
    vi.stubEnv('SITE_NOINDEX', 'off');
    const result = robots();
    const rules = result.rules as {
      userAgent: string | string[];
      allow?: string;
      crawlDelay?: number;
      disallow?: string[];
    }[];
    expect(rules).toHaveLength(2);
    expect(rules[0]).toMatchObject({ userAgent: '*', allow: '/' });
    expect(rules[0]!.disallow).toContain('/api/');
    expect(rules[1]).toMatchObject({
      userAgent: [...THROTTLED_CRAWLERS],
      allow: '/',
      crawlDelay: CRAWL_DELAY_SECONDS,
      disallow: rules[0]!.disallow,
    });
    expect(result.sitemap).toBe(`${ORIGIN}/sitemap.xml`);
  });
});

describe('page metadata', () => {
  it('is noindex, nofollow when on, whatever the page asked for', () => {
    expect(pageMetadata(page, ORIGIN, false, true).robots).toEqual({
      index: false,
      follow: false,
    });
  });

  it('reads the environment by default', () => {
    vi.stubEnv('SITE_NOINDEX', 'on');
    expect(pageMetadata(page, ORIGIN, false).robots).toEqual({ index: false, follow: false });
  });

  it('is index, follow when off, with no marker on the shared title', () => {
    const meta = pageMetadata(page, ORIGIN, false, false);
    expect(meta.robots).toEqual({ index: true, follow: true });
    expect(meta.openGraph?.title).toBe('Scores');
  });
});

describe('the proxy header', () => {
  const ask = (path: string) =>
    proxy(new NextRequest(`${ORIGIN}${path}`, { headers: { host: 'stadiomind.example' } }));

  it('puts noindex, nofollow on every locale page when on', async () => {
    vi.stubEnv('SITE_NOINDEX', 'on');
    for (const path of ['/en', '/en/scores', '/fa/matches/x']) {
      const response = await ask(path);
      expect(response.headers.get('X-Robots-Tag'), path).toBe('noindex, nofollow');
    }
  });

  it('puts nothing on a page when off', async () => {
    vi.stubEnv('SITE_NOINDEX', 'off');
    const response = await ask('/en/scores');
    expect(response.headers.get('X-Robots-Tag')).toBeNull();
  });
});

describe('end to end, one switch (T-2075, readiness item ca22bcf7)', () => {
  const head = (locale: string) => generateMetadata({ params: Promise.resolve({ locale }) });

  it('closes every surface at once when on: the layout’s head, robots.txt, the sitemap and the header', async () => {
    vi.stubEnv('SITE_NOINDEX', 'on');
    for (const locale of ['en', 'fa']) {
      expect((await head(locale)).robots, locale).toEqual({ index: false, follow: false });
    }
    expect(robots().sitemap).toBeUndefined();
    await expect(sitemapFiles()).resolves.toEqual([[]]);
    const response = await proxy(
      new NextRequest(`${ORIGIN}/fa`, { headers: { host: 'stadiomind.example' } }),
    );
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('leaves the layout’s head indexable when off, and reads the switch on every request', async () => {
    vi.stubEnv('SITE_NOINDEX', 'off');
    expect((await head('en')).robots).toEqual({ index: true, follow: true });
    vi.stubEnv('SITE_NOINDEX', 'on');
    expect((await head('en')).robots).toEqual({ index: false, follow: false });
    vi.stubEnv('SITE_NOINDEX', '');
    expect((await head('en')).robots).toEqual({ index: true, follow: true });
  });
});
