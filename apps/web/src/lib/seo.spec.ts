import type { MatchHeader } from '@fmip/contracts';
import { notFound } from 'next/navigation';
import { describe, expect, it } from 'vitest';
import {
  brandCardUrl,
  breadcrumbJsonLd,
  canonicalUrl,
  clampDescription,
  competitionBreadcrumbJsonLd,
  languageAlternates,
  matchBreadcrumbJsonLd,
  matchJsonLd,
  newsArticleJsonLd,
  notFoundMetadata,
  pageMetadata,
  playerBreadcrumbJsonLd,
  playerJsonLd,
  shownLocales,
  siteUrl,
  teamBreadcrumbJsonLd,
  teamJsonLd,
  websiteJsonLd,
} from './seo';

const ORIGIN = 'https://fmip.example';

const header = (over: Partial<MatchHeader> = {}): MatchHeader => ({
  id: 'f1',
  kickoff_at: '2025-09-01T15:00:00.000Z',
  status: 'scheduled',
  minute: null,
  competition: { id: 'c1', name: 'Test League', short_name: 'TL', country_id: null },
  season: { id: 's1', label: '2025/26' },
  stage: null,
  round: null,
  group_name: null,
  leg: null,
  home: {
    id: 'a',
    name: 'Test Alpha',
    short_name: 'ALP',
    code: null,
    red_cards: 0,
    formation: null,
    coach: null,
  } as MatchHeader['home'],
  away: {
    id: 'b',
    name: 'Test Beta',
    short_name: null,
    code: null,
    red_cards: 0,
    formation: null,
    coach: null,
  } as MatchHeader['away'],
  scores: {
    current: null,
    half_time: null,
    full_time: null,
    extra_time: null,
    penalties: null,
    aggregate: null,
  },
  venue: { id: 'v', name: 'Test Ground', city: 'Testville' },
  is_neutral_venue: false,
  referee: null,
  attendance: null,
  periods: [],
  last_updated_at: '2025-09-01T15:00:00.000Z',
  freshness: null,
  ...over,
});

describe('urls', () => {
  it('reads the site origin from SITE_URL, trailing slash dropped, with a local default', () => {
    expect(siteUrl({})).toBe('http://localhost:3000');
    expect(siteUrl({ SITE_URL: 'https://fmip.example/' })).toBe('https://fmip.example');
    expect(siteUrl({ SITE_URL: '  ' })).toBe('http://localhost:3000');
  });

  it('builds the canonical under the locale', () => {
    expect(canonicalUrl('en', '/scores', ORIGIN)).toBe('https://fmip.example/en/scores');
    expect(canonicalUrl('en', '', ORIGIN)).toBe('https://fmip.example/en');
  });
});

describe('pageMetadata', () => {
  it('sets canonical, language alternates with x-default, indexing and Open Graph', () => {
    const meta = pageMetadata(
      { locale: 'en', path: '/scores', title: 'Scores · Stadiomind', description: 'Today.' },
      ORIGIN,
    );
    expect(meta.title).toBe('Scores · Stadiomind');
    expect(meta.alternates).toEqual({
      canonical: 'https://fmip.example/en/scores',
      languages: {
        en: 'https://fmip.example/en/scores',
        fa: 'https://fmip.example/fa/scores',
        'x-default': 'https://fmip.example/en/scores',
      },
    });
    expect(meta.robots).toEqual({ index: true, follow: true });
    expect(meta.openGraph).toMatchObject({
      url: 'https://fmip.example/en/scores',
      siteName: 'Stadiomind',
      locale: 'en',
    });
  });

  it('shows the brand card, large on X, on a page with no card of its own (T-1825)', () => {
    const meta = pageMetadata({ locale: 'fa', path: '/news', title: 'x' }, ORIGIN);
    expect(meta.openGraph?.images).toEqual([
      {
        // One address for every locale, ending in .png for the edge's cache.
        url: 'https://fmip.example/brand-card.png',
        width: 1200,
        height: 630,
        alt: 'Stadiomind با شعار «Where football thinks together»',
        type: 'image/png',
      },
    ]);
    expect(brandCardUrl(ORIGIN)).toBe('https://fmip.example/brand-card.png');
    expect(meta.twitter).toEqual({ card: 'summary_large_image' });
  });

  it('names no image for a page with its own card, so Next.js adds that one (T-1825)', () => {
    const meta = pageMetadata({ locale: 'en', path: '/match/m', title: 'x', card: 'own' }, ORIGIN);
    expect(meta.openGraph).not.toHaveProperty('images');
    expect(meta.twitter).toEqual({ card: 'summary_large_image' });
  });

  it('never indexes the pseudo-locale or a page marked private', () => {
    expect(pageMetadata({ locale: 'x-rtl', path: '/scores', title: 'x' }, ORIGIN).robots).toEqual({
      index: false,
      follow: false,
    });
    expect(
      pageMetadata({ locale: 'en', path: '/settings', title: 'x', index: false }, ORIGIN).robots,
    ).toEqual({ index: false, follow: false });
    // The alternates never point at the pseudo-locale.
    const languages = pageMetadata({ locale: 'x-rtl', path: '', title: 'x' }, ORIGIN).alternates
      ?.languages as Record<string, string>;
    expect(Object.keys(languages)).toEqual(['en', 'fa', 'x-default']);
  });
});

describe('alternates for a page shown in some locales only (T-2010)', () => {
  it('names only the locales given, x-default only with English, none for one locale', () => {
    expect(languageAlternates('/news/story/s', ['en', 'fa'], ORIGIN)).toEqual({
      en: 'https://fmip.example/en/news/story/s',
      fa: 'https://fmip.example/fa/news/story/s',
      'x-default': 'https://fmip.example/en/news/story/s',
    });
    expect(languageAlternates('/news/story/s', ['en'], ORIGIN)).toBeUndefined();
    expect(languageAlternates('/news/story/s', ['fa'], ORIGIN)).toBeUndefined();
    expect(languageAlternates('/news/story/s', [], ORIGIN)).toBeUndefined();
  });

  it('gives a page in one locale its canonical and no alternates', () => {
    const meta = pageMetadata(
      { locale: 'fa', path: '/news/story/s', title: 'x', locales: ['fa'] },
      ORIGIN,
    );
    expect(meta.alternates).toEqual({ canonical: 'https://fmip.example/fa/news/story/s' });
  });

  it('counts the current read and each probe; a failed probe is not shown', async () => {
    const probed: string[] = [];
    expect(
      await shownLocales('en', true, async (l) => {
        probed.push(l);
        return true;
      }),
    ).toEqual(['en', 'fa']);
    expect(probed).toEqual(['fa']);
    expect(await shownLocales('en', Promise.resolve(true), async () => false)).toEqual(['en']);
    expect(
      await shownLocales('en', true, async () => {
        throw new Error('down');
      }),
    ).toEqual(['en']);
    expect(await shownLocales('fa', Promise.resolve(false), async () => true)).toEqual(['en']);
  });

  it('probes nothing for a locale that is not indexable', async () => {
    const probed: string[] = [];
    const probe = async (l: string) => {
      probed.push(l);
      return true;
    };
    expect(await shownLocales('de', true, probe)).toEqual([]);
    expect(await shownLocales('x-rtl', true, probe)).toEqual([]);
    expect(probed).toEqual([]);
  });

  it('passes on a Next.js signal a probe throws instead of swallowing it', async () => {
    await expect(
      shownLocales('en', true, async () => {
        notFound();
      }),
    ).rejects.toMatchObject({ digest: expect.stringContaining('NEXT_HTTP_ERROR_FALLBACK') });
  });
});

describe('structured data', () => {
  it('describes the site with a search action', () => {
    const site = websiteJsonLd('en', ORIGIN);
    expect(site).toMatchObject({ '@type': 'WebSite', url: 'https://fmip.example/en' });
    expect((site.potentialAction as { target: { urlTemplate: string } }).target.urlTemplate).toBe(
      'https://fmip.example/en/search?q={search_term_string}',
    );
  });

  it('describes a match as a SportsEvent with teams, venue, status and the score once played', () => {
    const scheduled = matchJsonLd('en', header(), ORIGIN);
    expect(scheduled).toMatchObject({
      '@type': 'SportsEvent',
      name: 'Test Alpha v Test Beta',
      url: 'https://fmip.example/en/match/f1',
      startDate: '2025-09-01T15:00:00.000Z',
      eventStatus: 'https://schema.org/EventScheduled',
      homeTeam: {
        '@type': 'SportsTeam',
        name: 'Test Alpha',
        url: 'https://fmip.example/en/team/a',
      },
      location: { '@type': 'Place', name: 'Test Ground', address: 'Testville' },
    });
    expect(scheduled.description).toBeUndefined();

    const finished = matchJsonLd(
      'en',
      header({
        status: 'finished',
        scores: {
          current: { home: 2, away: 1 },
          half_time: null,
          full_time: { home: 2, away: 1 },
          extra_time: null,
          penalties: null,
          aggregate: null,
        },
        venue: null,
      }),
      ORIGIN,
    );
    expect(finished.description).toBe('Full time Test Alpha 2–1 Test Beta');
    expect(finished.location).toBeUndefined();
    expect(matchJsonLd('en', header({ status: 'postponed' }), ORIGIN).eventStatus).toBe(
      'https://schema.org/EventPostponed',
    );
  });

  it('describes a team, a player and a breadcrumb trail', () => {
    expect(
      teamJsonLd(
        'en',
        {
          id: 'a',
          name: 'Test Alpha',
          localised_name: null,
          short_name: 'ALP',
          code: null,
          kind: 'club',
          gender: 'men',
          age_group: 'senior',
          founded_year: 1901,
          country: { id: 'c', name: 'England', code: 'ENG' },
          venue: { id: 'v', name: 'Test Ground', city: null, capacity: null },
        },
        ORIGIN,
      ),
    ).toMatchObject({
      '@type': 'SportsTeam',
      alternateName: 'ALP',
      foundingDate: '1901',
      location: { name: 'England' },
      homeLocation: { name: 'Test Ground' },
    });
    expect(
      playerJsonLd(
        'en',
        {
          person: {
            id: 'p',
            full_name: 'Test Player',
            known_as: 'Player',
            localised_name: null,
            date_of_birth: '2000-02-29',
            nationality: { id: 'c', name: 'England', code: 'ENG' },
            height_cm: 181,
            preferred_foot: 'left',
          },
          current_spell: {
            team: { id: 'a', name: 'Test Alpha', short_name: null },
            start_date: '2025-07-01',
            end_date: null,
            shirt_number: 8,
            position: 'midfielder',
            on_loan: false,
          },
        },
        ORIGIN,
      ),
    ).toMatchObject({
      '@type': 'Person',
      name: 'Player',
      alternateName: 'Test Player',
      birthDate: '2000-02-29',
      height: { value: 181, unitCode: 'CMT' },
      memberOf: { name: 'Test Alpha' },
    });
    expect(
      breadcrumbJsonLd([
        { name: 'FMIP', url: 'https://fmip.example/en' },
        { name: 'Scores', url: 'https://fmip.example/en/scores' },
      ]).itemListElement,
    ).toEqual([
      { '@type': 'ListItem', position: 1, name: 'FMIP', item: 'https://fmip.example/en' },
      { '@type': 'ListItem', position: 2, name: 'Scores', item: 'https://fmip.example/en/scores' },
    ]);
  });
});

describe('a 404 page (T-2019, qa-2026-12-04-07)', () => {
  it('is never indexed and is titled as the page the reader sees, in their language', () => {
    expect(notFoundMetadata('en')).toEqual({
      title: 'Page not found · Stadiomind',
      robots: { index: false, follow: false },
      alternates: null,
    });
    expect(notFoundMetadata('fa').title).toBe('صفحه پیدا نشد · Stadiomind');
    // Not a locale at all (`/xx/scores`): English, still never indexed.
    expect(notFoundMetadata('xx')).toEqual(notFoundMetadata('en'));
  });

  it('is what the catch-all page answers with', async () => {
    const { generateMetadata } = await import('@/app/[locale]/[...missing]/page');
    expect(await generateMetadata({ params: Promise.resolve({ locale: 'fa' }) })).toEqual(
      notFoundMetadata('fa'),
    );
  });
});

describe('news articles and breadcrumbs (T-2024)', () => {
  const story = (over: Record<string, unknown> = {}) =>
    ({
      story: {
        story_id: 'f26c40a8-2e8a-4bc6-ba88-3dff190c7cd7',
        headline: 'A headline',
        summary: 'The publisher summary',
        byline: null,
        language: 'en',
        published_at: '2026-12-06T10:00:00Z',
        url: 'https://publisher.example/a',
        source: {
          id: 's',
          name: 'Publisher',
          homepage_url: 'https://publisher.example',
          rights: 'link_only',
        },
        ...over,
      },
      updated_at: '2026-12-06T11:00:00Z',
    }) as unknown as Parameters<typeof newsArticleJsonLd>[1];

  it('credits the publisher and links the original, never ours', () => {
    const ld = newsArticleJsonLd('en', story(), ORIGIN);
    expect(ld).toMatchObject({
      '@type': 'NewsArticle',
      headline: 'A headline',
      url: `${ORIGIN}/en/news/story/f26c40a8-2e8a-4bc6-ba88-3dff190c7cd7`,
      mainEntityOfPage: `${ORIGIN}/en/news/story/f26c40a8-2e8a-4bc6-ba88-3dff190c7cd7`,
      datePublished: '2026-12-06T10:00:00Z',
      dateModified: '2026-12-06T11:00:00Z',
      inLanguage: 'en',
      publisher: { '@type': 'Organization', name: 'Publisher' },
      author: { '@type': 'Organization', name: 'Publisher' },
      isBasedOn: 'https://publisher.example/a',
    });
    expect(ld).not.toHaveProperty('image');
  });

  it('names the byline as the author, and invents no date or summary', () => {
    const ld = newsArticleJsonLd(
      'fa',
      story({ byline: 'A Writer', published_at: null, summary: null }),
      ORIGIN,
    );
    expect(ld.author).toEqual({ '@type': 'Person', name: 'A Writer' });
    expect(ld).not.toHaveProperty('datePublished');
    expect(ld).not.toHaveProperty('description');
  });

  it('keeps a long headline within 110 characters', () => {
    const ld = newsArticleJsonLd('en', story({ headline: 'x'.repeat(200) }), ORIGIN);
    expect(String(ld.headline)).toHaveLength(110);
  });

  it('shares a story as an article with its times, other pages as a website', () => {
    const article = pageMetadata(
      {
        locale: 'en',
        path: '/news/story/1',
        title: 'T',
        article: { publishedTime: '2026-12-06T10:00:00Z', modifiedTime: '2026-12-06T11:00:00Z' },
      },
      ORIGIN,
      false,
    );
    expect(article.openGraph).toMatchObject({
      type: 'article',
      publishedTime: '2026-12-06T10:00:00Z',
      modifiedTime: '2026-12-06T11:00:00Z',
    });
    const page = pageMetadata({ locale: 'en', path: '/scores', title: 'T' }, ORIGIN, false);
    expect(page.openGraph).toMatchObject({ type: 'website' });
  });

  it('walks home, competition season, match', () => {
    const f = header();
    const items = matchBreadcrumbJsonLd('en', f, ORIGIN).itemListElement as { item: string }[];
    expect(items.map((i) => i.item)).toEqual([
      `${ORIGIN}/en`,
      `${ORIGIN}/en/competition/${f.competition.id}?season=${f.season.id}`,
      `${ORIGIN}/en/match/${f.id}`,
    ]);
    const crumbs = (isCurrent: boolean) =>
      (
        competitionBreadcrumbJsonLd(
          'fa',
          {
            competition: f.competition,
            season: { ...f.season, is_current: isCurrent },
          } as unknown as Parameters<typeof competitionBreadcrumbJsonLd>[1],
          ORIGIN,
        ).itemListElement as { position: number; item: string }[]
      ).map((i) => i.item);
    // The current season's canonical page has no query; an older one keeps it.
    expect(crumbs(true)).toEqual([`${ORIGIN}/fa`, `${ORIGIN}/fa/competition/${f.competition.id}`]);
    expect(crumbs(false)[1]).toBe(
      `${ORIGIN}/fa/competition/${f.competition.id}?season=${f.season.id}`,
    );
  });
});

describe('the trails of a team and a player (T-2403)', () => {
  const items = (ld: Record<string, unknown>) =>
    (ld.itemListElement as { position: number; name: string; item: string }[]).map((i) => [
      i.position,
      i.name,
      i.item,
    ]);
  const player = (over: Record<string, unknown>) =>
    playerBreadcrumbJsonLd(
      'fa',
      {
        person: { id: 'p1', full_name: 'Full Name', known_as: 'Known', localised_name: null },
        current_spell: null,
        ...over,
      } as unknown as Parameters<typeof playerBreadcrumbJsonLd>[1],
      ORIGIN,
    );

  it('leads from the home page to the team', () => {
    const t = { id: 't1', name: 'Club', localised_name: null };
    expect(items(teamBreadcrumbJsonLd('en', t, ORIGIN))).toEqual([
      [1, 'Stadiomind', `${ORIGIN}/en`],
      [2, 'Club', `${ORIGIN}/en/team/t1`],
    ]);
    const fa = teamBreadcrumbJsonLd('fa', { ...t, localised_name: 'باشگاه' }, ORIGIN);
    expect(items(fa)[1]).toEqual([2, 'باشگاه', `${ORIGIN}/fa/team/t1`]);
  });

  it('leads through the club a player is at now, and names none when none is held', () => {
    const club = (coverage: string, basis: string) => ({
      club: { coverage, data: { team: { id: 't1', name: 'Club' }, basis } },
    });
    const through = [
      [1, 'Stadiomind', `${ORIGIN}/fa`],
      [2, 'Club', `${ORIGIN}/fa/team/t1`],
      [3, 'Known', `${ORIGIN}/fa/player/p1`],
    ];
    expect(items(player(club('available', 'squad')))).toEqual(through);
    // The header leads to a line-up's club too, and so does the trail.
    expect(items(player(club('limited', 'lineup')))).toEqual(through);
    const alone = [
      [1, 'Stadiomind', `${ORIGIN}/fa`],
      [2, 'Known', `${ORIGIN}/fa/player/p1`],
    ];
    expect(items(player({ club: { coverage: 'not_supplied', data: null } }))).toEqual(alone);
    expect(items(player({}))).toEqual(alone);
    // The person's own record states a membership, so a line-up is not enough.
    const described = (coverage: string, basis: string) =>
      playerJsonLd(
        'en',
        {
          person: { id: 'p1', known_as: null, date_of_birth: null, nationality: null },
          current_spell: null,
          ...club(coverage, basis),
        } as unknown as Parameters<typeof playerJsonLd>[1],
        ORIGIN,
      ).memberOf;
    expect(described('available', 'squad')).toMatchObject({ name: 'Club' });
    expect(described('limited', 'lineup')).toBeUndefined();
    // The Persian name stands in the Persian trail.
    const person = {
      id: 'p1',
      full_name: 'Full Name',
      known_as: 'Known',
      localised_name: 'بازیکن',
    };
    expect(items(player({ person }))[1]?.[1]).toBe('بازیکن');
  });
});

describe('clampDescription (T-2081)', () => {
  it('leaves a description that fits as it is', () => {
    expect(clampDescription('A late goal settled it.')).toBe('A late goal settled it.');
    const exact = 'x'.repeat(160);
    expect(clampDescription(exact)).toBe(exact);
  });

  it('cuts a long one at a word boundary within 160 characters, with an ellipsis', () => {
    const summary = `${'The visitors held on after a long spell of pressure '.repeat(4)}and won.`;
    expect(summary.length).toBeGreaterThan(200);
    const out = clampDescription(summary);
    expect([...out].length).toBeLessThanOrEqual(160);
    expect(out.endsWith('…')).toBe(true);
    expect(summary.startsWith(out.slice(0, -1))).toBe(true);
    // The cut falls between words, never inside one.
    expect(summary[out.length - 1]).toBe(' ');
  });

  it('drops trailing punctuation before the ellipsis and counts Persian by character', () => {
    const fa = 'بازی، '.repeat(40);
    const out = clampDescription(fa);
    expect([...out].length).toBeLessThanOrEqual(160);
    expect(out).toMatch(/ی…$/u);
  });

  it('cuts a text with no space at the limit', () => {
    const out = clampDescription('a'.repeat(300));
    expect([...out]).toHaveLength(160);
    expect(out.endsWith('…')).toBe(true);
  });
});
