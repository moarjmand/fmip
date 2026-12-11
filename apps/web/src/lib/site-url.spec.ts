import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The site's public origin is `SITE_URL` alone (T-1974, T-2075, readiness item
 * 421ee96d): moving the site to another domain is a change of that variable,
 * and every address a crawler or a chat app reads follows it -- the canonical,
 * the language alternates, the share card, the sitemap's index and files and
 * robots.txt. Each surface here is rendered with an origin that is neither the
 * default nor the current production host, and must name it and nothing else.
 */

vi.mock('@/lib/api', () => ({
  fetchCompetitions: async () => [{ id: 'c0000000-0000-4000-8000-000000000001' }],
  fetchTeams: async () => [{ id: 't0000000-0000-4000-8000-000000000001' }],
  fetchScores: async () => ({ ok: false }),
  fetchNewsSection: async () => ({ ok: false }),
  fetchHeldLocales: async () => ({ ok: true, data: { held: [] } }),
}));

const { default: robots } = await import('../app/robots');
const { GET: sitemapIndex } = await import('../app/sitemap.xml/route');
const { default: sitemap } = await import('../app/sitemaps/sitemap');
const { generateMetadata } = await import('../app/[locale]/layout');
const { brandCardUrl, pageMetadata, siteUrl, websiteJsonLd } = await import('./seo');
const { forgetSitemap } = await import('./sitemap');

const MOVED = 'https://moved.example.org';
/** Vocabularies a document names, not addresses on the site. */
const VOCABULARY = ['https://schema.org', 'http://www.sitemaps.org/'];

/** Each address must be on the moved origin: not the default, the old host or a stray one. */
function expectOnSite(all: string[]): void {
  for (const address of all) {
    if (VOCABULARY.some((v) => address.startsWith(v))) continue;
    expect(address === MOVED || address.startsWith(`${MOVED}/`), address).toBe(true);
  }
}

/** Every absolute address in a value, as written. */
function addresses(value: unknown): string[] {
  return (
    JSON.stringify(value, (_, v: unknown) => (v instanceof URL ? v.href : v)).match(
      /https?:\/\/[^"\\\s<]+/g,
    ) ?? []
  );
}

beforeEach(() => {
  vi.stubEnv('SITE_URL', `${MOVED}/`);
  vi.stubEnv('SITE_NOINDEX', '');
  vi.stubEnv('DEMONSTRATION_DATA', '');
  forgetSitemap();
});
afterEach(() => {
  vi.unstubAllEnvs();
  forgetSitemap();
});

describe('a different SITE_URL', () => {
  it('is the origin, without its trailing slash', () => {
    expect(siteUrl()).toBe(MOVED);
  });

  it('is the base, canonical, alternates and share card of the locale layout', async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ locale: 'en' }) });
    expect(String(meta.metadataBase)).toBe(`${MOVED}/`);
    expect(meta.alternates?.canonical).toBe(`${MOVED}/en`);
    const languages = meta.alternates?.languages as Record<string, string>;
    expect(languages['x-default']).toBe(`${MOVED}/en`);
    expect(languages['fa']).toBe(`${MOVED}/fa`);
    expect(meta.openGraph?.url).toBe(`${MOVED}/en`);
    const images = meta.openGraph?.images as { url: string }[];
    expect(images.map((i) => i.url)).toEqual([`${MOVED}/brand-card.png`]);
    const all = addresses(meta);
    expect(all.length).toBeGreaterThan(4);
    expectOnSite(all);
  });

  it('is the origin of a page’s own metadata and of its structured data', () => {
    const meta = pageMetadata({ locale: 'fa', path: '/scores', title: 'Scores' });
    expect(meta.alternates?.canonical).toBe(`${MOVED}/fa/scores`);
    expect(brandCardUrl()).toBe(`${MOVED}/brand-card.png`);
    // A page with a card of its own names no image: Next.js resolves its
    // `opengraph-image` against the layout's `metadataBase`, checked above.
    const own = pageMetadata({ locale: 'en', path: '/team/x', title: 'Team', card: 'own' });
    expect(own.openGraph).not.toHaveProperty('images');
    expectOnSite([...addresses(meta), ...addresses(websiteJsonLd('en'))]);
  });

  it('is the sitemap robots.txt names, its index, and every entry and alternate', async () => {
    expect(robots().sitemap).toBe(`${MOVED}/sitemap.xml`);

    const index = await (await sitemapIndex()).text();
    expect(index).toContain(`<loc>${MOVED}/sitemap-0.xml</loc>`);

    const entries = await sitemap({ id: Promise.resolve('0') });
    expect(entries.map((e) => e.url)).toContain(`${MOVED}/en`);
    expect(entries.map((e) => e.url)).toContain(
      `${MOVED}/fa/team/t0000000-0000-4000-8000-000000000001`,
    );
    const all = [index, ...addresses(entries)].flatMap(
      (s) => s.match(/https?:\/\/[^"<\s]+/g) ?? [],
    );
    expect(all.length).toBeGreaterThan(entries.length);
    expectOnSite(all);
  });
});
