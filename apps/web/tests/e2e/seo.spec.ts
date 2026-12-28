import { expect, test } from '@playwright/test';

/**
 * The SEO surface (T-039) with JavaScript switched off: what a crawler gets
 * is the rendered HTML, so the content, the canonical link, the language
 * alternates, the robots rule and the structured data all have to be in it.
 * CI runs the web app without an API, so these pages show their honest
 * "unreachable" state — still rendered, still indexable, still complete.
 */
test.use({ javaScriptEnabled: false });

test.describe('SEO surface without JavaScript', () => {
  test('a page carries its content, canonical URL and language alternates', async ({ page }) => {
    await page.goto('/en/scores');

    await expect(page.getByTestId('title')).toHaveText('Matches');
    await expect(page.getByTestId('nav-matches')).toBeVisible();
    await expect(page.getByTestId('nav-model')).toBeVisible();
    await expect(page.getByTestId('nav-search-form')).toBeVisible();
    // The honest state is rendered server-side, not filled in by a script.
    await expect(page.getByRole('alert')).toBeVisible();

    const canonical = page.locator('link[rel="canonical"]');
    await expect(canonical).toHaveAttribute('href', /\/en\/scores$/);
    await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute(
      'href',
      /\/en\/scores$/,
    );
    await expect(page.locator('link[rel="alternate"][hreflang="x-rtl"]')).toHaveCount(0);
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      'content',
      /\/en\/scores$/,
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /index/);
    await expect(page.locator('meta[name="robots"]')).not.toHaveAttribute('content', /noindex/);
  });

  test('the description of the home page says what the site is, and it shows the brand card (T-1825, T-2402)', async ({
    page,
  }) => {
    await page.goto('/en');
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      /^Live football scores, match centres/,
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      /\/brand-card\.png$/,
    );
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
      'content',
      'summary_large_image',
    );
    // The page itself says the slogan instead (T-2400, D-630).
    await expect(page.getByTestId('home-slogan')).toHaveText('Where football thinks together');
    await expect(page.locator('main')).not.toContainText('shows its record in public');

    // The older line is gone from About too, in both languages (T-2402).
    await page.goto('/en/about');
    await expect(page.getByTestId('about-lead')).toContainText('Live scores and match centres');
    await expect(page.locator('main')).not.toContainText('record in public');
    await page.goto('/fa/about');
    await expect(page.getByTestId('about-lead')).toContainText('نتایج زنده و مرکز مسابقه');
    await expect(page.locator('main')).not.toContainText('کارنامه‌اش را علنی');
  });

  test('the pseudo-locale and a member page are not indexed', async ({ page }) => {
    await page.goto('/x-rtl/scores');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);

    await page.goto('/en/search?q=real');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await page.goto('/en/search');
    await expect(page.locator('meta[name="robots"]')).not.toHaveAttribute('content', /noindex/);
  });

  test('the home page carries the site structured data', async ({ page }) => {
    await page.goto('/en');
    const scripts = page.locator('script[type="application/ld+json"]');
    await expect(scripts).toHaveCount(1);
    const data = JSON.parse((await scripts.first().textContent()) ?? '{}') as {
      '@type': string;
      potentialAction: { target: { urlTemplate: string } };
    };
    expect(data['@type']).toBe('WebSite');
    expect(data.potentialAction.target.urlTemplate).toMatch(
      /\/en\/search\?q=\{search_term_string\}$/,
    );
  });

  // T-2017: in the rendered HTML, each English page names its Persian twin and
  // is named back by it, with English as x-default; a story the API could not
  // give (CI runs without one) announces no pair at all. The match page left
  // this list with T-2067: without an API its read fails, and it is then
  // neither indexed nor given a canonical (D-505, tested below).
  for (const path of ['', '/scores', '/news', '/leaderboard', '/model-accuracy', '/about']) {
    test(`the English and Persian ${path || '/'} name each other`, async ({ page }) => {
      const alternates = async (locale: string) => {
        await page.goto(`/${locale}${path}`);
        const href = (lang: string) =>
          page.locator(`link[rel="alternate"][hreflang="${lang}"]`).getAttribute('href');
        return {
          canonical: await page.locator('link[rel="canonical"]').getAttribute('href'),
          en: await href('en'),
          fa: await href('fa'),
          xDefault: await href('x-default'),
        };
      };
      const en = await alternates('en');
      const fa = await alternates('fa');
      expect(en.canonical).toMatch(new RegExp(`/en${path.replace(/[?]/g, '\\?')}$`));
      expect(fa.canonical).toMatch(new RegExp(`/fa${path.replace(/[?]/g, '\\?')}$`));
      expect(en.fa).toBe(fa.canonical);
      expect(fa.en).toBe(en.canonical);
      expect(en.en).toBe(en.canonical);
      expect(fa.fa).toBe(fa.canonical);
      expect(en.xDefault).toBe(en.canonical);
      expect(fa.xDefault).toBe(en.canonical);
    });
  }

  test('a match, player, team or competition that could not be read is not indexed and names no canonical (T-2067)', async ({
    page,
  }) => {
    for (const path of [
      '/en/match/00000000-0000-4000-8000-000000000901',
      '/fa/player/00000000-0000-4000-8000-000000000901',
      '/en/team/00000000-0000-4000-8000-000000000901',
      '/en/competition/00000000-0000-4000-8000-000000000901',
    ]) {
      await page.goto(path);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
      await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
      await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0);
    }
  });

  test('a story that could not be read names no alternate', async ({ page }) => {
    await page.goto('/en/news/story/00000000-0000-4000-8000-00000000a001');
    await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0);
  });

  test('the news page says whose words its stories are, in English and Persian (T-2017)', async ({
    page,
  }) => {
    await page.goto('/en/news');
    await expect(page.getByTestId('news-attribution')).toContainText(
      'short summaries that link to their source',
    );
    await page.goto('/fa/news');
    await expect(page.getByTestId('news-attribution')).toContainText('سخن ناشر است');
  });

  test('robots.txt and the sitemap are served', async ({ request }) => {
    const robots = await request.get('/robots.txt');
    expect(robots.status()).toBe(200);
    const robotsText = await robots.text();
    expect(robotsText).toContain('Disallow: /x-rtl/');
    expect(robotsText).toContain('Disallow: /api/');
    // T-1451: the heavy crawlers wait ten seconds between pages.
    expect(robotsText).toMatch(/User-Agent: ClaudeBot[\s\S]*Crawl-delay: 10/);
    expect(robotsText).toMatch(/Sitemap: .*\/sitemap\.xml/);

    const sitemap = await request.get('/sitemap.xml');
    expect(sitemap.status()).toBe(200);
    expect(sitemap.headers()['content-type']).toContain('xml');
    // An index of files since T-2004; the first holds the static pages.
    const index = await sitemap.text();
    expect(index).toContain('<sitemapindex');
    // At the site root: a sitemap counts only for URLs under its own directory.
    expect(index).toMatch(/<loc>https?:\/\/[^/<]+\/sitemap-0\.xml<\/loc>/);
    const file = await request.get('/sitemap-0.xml');
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toContain('xml');
    const xml = await file.text();
    expect(xml).toContain('/en/scores</loc>');
    expect(xml).toContain('/en/leaderboard</loc>');
    expect(xml).not.toContain('/x-rtl/');
  });
});

/**
 * T-1465: nothing in a page's HTML reads as an e-mail address. Cloudflare's
 * Email Obfuscation rewrites anything that does into a link of its own and
 * adds a decoding script to the page; a model version such as
 * `dixon-coles-elo@0.6.0` did, five times on the homepage. Scripts are left
 * out: the obfuscator does not rewrite them, and the page's data travels in them.
 */
test.describe('no text reads as an e-mail address', () => {
  const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/;
  // T-1580: the competition page's receipt and the model page's versions too.
  for (const path of [
    '/en',
    '/en/match/00000000-0000-4000-8000-000000000901',
    '/en/competition/00000000-0000-4000-8000-000000000201?tab=model',
    '/en/model-accuracy',
    // T-1606: the leaderboard's formula and board rules versions.
    '/en/leaderboard',
  ]) {
    test(path, async ({ request }) => {
      const response = await request.get(path);
      expect(response.status()).toBe(200);
      const html = (await response.text()).replace(/<script\b[\s\S]*?<\/script>/g, '');
      expect(EMAIL.exec(html)?.[0] ?? null).toBeNull();
    });
  }
});
