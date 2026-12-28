import type { Metadata } from 'next';
import { unstable_rethrow } from 'next/navigation';
import type {
  CompetitionPage,
  MatchHeader,
  PlayerPage,
  StoryPage,
  TeamPage,
} from '@fmip/contracts';
import {
  DEFAULT_LOCALE,
  LOCALES,
  isLocale,
  isPseudoLocale,
  isUnfinishedLocale,
} from '../i18n/locales';
import { t } from '../i18n/messages';
import { demonstrationTitle, isDemonstrationData } from './demonstration';
import { DESCRIPTION_LIMIT } from './match-meta';
import { resultLine } from './scores';
import { isSiteNoindex } from './site-noindex';
import { CARD_SIZE, cardAlt } from './share-card';

/**
 * The SEO surface (T-039, D-040): one canonical URL per page under its
 * locale, language alternates for the shipped locales with `x-default` on
 * the default one, no indexing of the pseudo-locale or of pages that are a
 * member's own, and schema.org structured data for the entities. Pure, so
 * every URL and every JSON-LD shape is unit-tested.
 */

const DEFAULT_SITE_URL = 'http://localhost:3000';

/** The public origin, from `SITE_URL`, without a trailing slash. */
export function siteUrl(env: Record<string, string | undefined> = process.env): string {
  const raw = env['SITE_URL']?.trim();
  return (raw === undefined || raw === '' ? DEFAULT_SITE_URL : raw).replace(/\/+$/, '');
}

/** The shipped locales that are languages, not QA surfaces. */
export const INDEXABLE_LOCALES: readonly string[] = LOCALES.filter(
  // An unfinished locale renders in English with every string marked as such.
  // Offering that to a search engine as an Arabic page would be a lie told at
  // scale (T-150).
  (l) => !isPseudoLocale(l) && !isUnfinishedLocale(l),
);

/** `https://site/en/scores`; `path` starts with `/` or is empty for the locale root. */
export function canonicalUrl(locale: string, path: string, origin = siteUrl()): string {
  return `${origin}/${locale}${path}`;
}

export interface PageMeta {
  locale: string;
  /** Path below the locale segment, e.g. `/scores`, `/match/<id>`; `` for the locale root. */
  path: string;
  title: string;
  description?: string;
  /** False for pages that are one member's own or a search result. Pseudo-locales are never indexed. */
  index?: boolean;
  /**
   * `own` for a page with a share card of its own -- an `opengraph-image`
   * beside it (match, competition, team, member) -- which Next.js adds only
   * when the page's metadata names no image. Every other page shows the
   * brand card (T-1825, D-419).
   */
  card?: 'brand' | 'own';
  /**
   * The locales the page is shown in (T-2010), every indexable one unless
   * said: a news story exists only for the readers shown its sources (D-207,
   * D-348), so its alternates name only those.
   */
  locales?: readonly string[];
  /**
   * A news story (T-2024): shared as an `article`, with the publisher's own
   * times when the feed gave them; every other page is a `website`.
   */
  article?: { publishedTime?: string; modifiedTime?: string };
}

/**
 * The language alternates of a page shown in `locales` (T-2004, T-2010), the
 * one rule the sitemap and the pages' `<head>` share: each of those locales,
 * and `x-default` only when the default locale is among them. `undefined`
 * when there are fewer than two -- a page in one language has no pair to
 * announce, and a locale it 404s in is never named.
 */
export function languageAlternates(
  path: string,
  locales: readonly string[] = INDEXABLE_LOCALES,
  origin = siteUrl(),
): Record<string, string> | undefined {
  if (locales.length < 2) return undefined;
  const languages: Record<string, string> = {};
  for (const locale of locales) languages[locale] = canonicalUrl(locale, path, origin);
  if (locales.includes(DEFAULT_LOCALE)) {
    languages['x-default'] = canonicalUrl(DEFAULT_LOCALE, path, origin);
  }
  return languages;
}

/**
 * The indexable locales a page is shown in (T-2010): `current` when its own
 * read answers (`currentShown`, awaited alongside the probes so they run in
 * parallel with it), and each other one whose `shown` probe says so. A
 * locale that is not indexable (an unfinished one such as `de`, or the
 * pseudo-locale) is never indexed, so it probes nothing and gets none. A
 * probe that fails counts as not shown -- an alternate missing for a while
 * costs less than one announcing a 404 -- but Next.js's own signals
 * (`notFound`, `redirect`, dynamic usage) are passed on, never swallowed.
 */
export async function shownLocales(
  current: string,
  currentShown: boolean | Promise<boolean>,
  shown: (locale: string) => Promise<boolean>,
): Promise<string[]> {
  if (!INDEXABLE_LOCALES.includes(current)) return [];
  const found = await Promise.all(
    INDEXABLE_LOCALES.map(async (locale) => {
      if (locale === current) return currentShown;
      try {
        return await shown(locale);
      } catch (error) {
        unstable_rethrow(error);
        return false;
      }
    }),
  );
  return INDEXABLE_LOCALES.filter((_, i) => found[i]);
}

/**
 * A description fitted to `limit` characters (T-2081): left as it is when it
 * fits, else cut at the last word boundary that leaves room for an ellipsis,
 * so a publisher's long summary never ends mid-word in a search snippet.
 * Counted in code points, so a Persian or emoji character is one. A text
 * with no space before the limit is cut at the limit.
 */
export function clampDescription(text: string, limit = DESCRIPTION_LIMIT): string {
  const chars = [...text.trim()];
  if (chars.length <= limit) return chars.join('');
  const room = chars.slice(0, limit - 1).join('');
  const space = room.search(/\s\S*$/u);
  const head = (space > 0 ? room.slice(0, space) : room).replace(/[\s.,;:!?،؛\-–—]+$/u, '');
  return `${head}…`;
}

/**
 * The brand card's address (T-1825, D-419): `app/brand-card.png/route.tsx`.
 * One for every locale (the picture is the same), ending in `.png` so
 * Cloudflare's edge keeps it.
 */
export function brandCardUrl(origin = siteUrl()): string {
  return `${origin}/brand-card.png`;
}

/**
 * A page that answers 404 (T-2019, qa-2026-12-04-07): never indexed, and
 * titled as the page the reader sees ("Page not found"), not as the page that
 * was asked for. Next adds its own `noindex` on a 404 too, but beside the
 * layout's `index, follow` the document said both.
 */
export function notFoundMetadata(locale: string): Metadata {
  const l = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return {
    title: `${t(l, 'error.notFound.title')} · Stadiomind`,
    robots: { index: false, follow: false },
    // No canonical or language alternates from the layout (D-505's rule, review rev-2026-12-21).
    alternates: null,
  };
}

/**
 * Whether a page's primary read failed for any reason but a missing thing
 * (T-2067, D-505): the API busy (503), failing (500, 502) or not answering in
 * time (status 0). The page then shows its honest "cannot be shown right
 * now" state; a 404 is answered by `notFound()`.
 */
export function readUnavailable(result: { ok: boolean; status?: number }): boolean {
  return !result.ok && result.status !== 404;
}

/**
 * The metadata of a page whose primary read was unavailable (T-2067, D-505):
 * never indexed, and no canonical or language alternates, so a search engine
 * never files the "cannot be shown right now" state under the page's URL.
 * `alternates: null` also drops the layout's canonical (the locale's home).
 */
export function unavailableMetadata(title: string): Metadata {
  return { title, robots: { index: false, follow: false }, alternates: null };
}

/**
 * Title, description, canonical, alternates, robots and Open Graph for one page.
 *
 * **A deployment holding demonstration data is never indexable** (T-087),
 * whatever the page asked for. An invented score in a search result is rule 3
 * told at scale, and it outlives the preview: the page can be taken down and
 * the snippet stays in the index.
 *
 * The Open Graph title carries the marker too — that is the one a chat app
 * renders when somebody pastes the link, and it is an explicit field that
 * inherits nothing. The `<title>` is deliberately *not* prefixed here: it comes
 * from `title.template` on the layout instead, because nine pages set their
 * metadata without ever calling this function and a prefix added here would
 * miss every one of them.
 *
 * **Nor is a deployment with `SITE_NOINDEX=on`** (T-2048, D-496): the invite
 * weeks' switch, which closes the site to search engines without marking it.
 */
export function pageMetadata(
  meta: PageMeta,
  origin = siteUrl(),
  demonstration = isDemonstrationData(),
  noindex = isSiteNoindex(),
): Metadata {
  const canonical = canonicalUrl(meta.locale, meta.path, origin);
  const languages = languageAlternates(meta.path, meta.locales ?? INDEXABLE_LOCALES, origin);
  const index =
    !demonstration &&
    !noindex &&
    meta.index !== false &&
    !isPseudoLocale(meta.locale) &&
    !isUnfinishedLocale(meta.locale);
  const shared = demonstration ? demonstrationTitle(meta.title, meta.locale) : meta.title;
  return {
    title: meta.title,
    ...(meta.description !== undefined ? { description: meta.description } : {}),
    alternates: languages === undefined ? { canonical } : { canonical, languages },
    robots: index ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: {
      title: shared,
      ...(meta.description !== undefined ? { description: meta.description } : {}),
      url: canonical,
      siteName: 'Stadiomind',
      locale: meta.locale,
      ...(meta.article !== undefined
        ? {
            type: 'article' as const,
            ...(meta.article.publishedTime !== undefined
              ? { publishedTime: meta.article.publishedTime }
              : {}),
            ...(meta.article.modifiedTime !== undefined
              ? { modifiedTime: meta.article.modifiedTime }
              : {}),
          }
        : { type: 'website' as const }),
      ...(meta.card === 'own'
        ? {}
        : {
            images: [
              {
                url: brandCardUrl(origin),
                ...CARD_SIZE,
                alt: cardAlt('brand', meta.locale),
                type: 'image/png',
              },
            ],
          }),
    },
    // Every page has a 1200 x 630 card now, so X shows it large rather than
    // as a small square (finding des-2026-11-13-01); its image is filled from
    // `openGraph` by Next.js.
    twitter: { card: 'summary_large_image' },
  };
}

// ---------------------------------------------------------------------------
// Structured data (schema.org). Each builder returns a plain object; the
// page serialises it into one `<script type="application/ld+json">`.
// ---------------------------------------------------------------------------

export type JsonLd = Record<string, unknown>;

const CONTEXT = 'https://schema.org';

/** The site itself, with the search action that lets engines offer a search box. */
export function websiteJsonLd(locale: string, origin = siteUrl()): JsonLd {
  return {
    '@context': CONTEXT,
    '@type': 'WebSite',
    name: 'Stadiomind',
    url: canonicalUrl(locale, '', origin),
    inLanguage: locale,
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${canonicalUrl(locale, '/search', origin)}?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

const EVENT_STATUS: Record<string, string> = {
  scheduled: 'https://schema.org/EventScheduled',
  live: 'https://schema.org/EventScheduled',
  finished: 'https://schema.org/EventScheduled',
  postponed: 'https://schema.org/EventPostponed',
  suspended: 'https://schema.org/EventPostponed',
  cancelled: 'https://schema.org/EventCancelled',
  abandoned: 'https://schema.org/EventCancelled',
  awarded: 'https://schema.org/EventScheduled',
};

function team(locale: string, t: { id: string; name: string }, origin: string): JsonLd {
  return {
    '@type': 'SportsTeam',
    name: t.name,
    url: canonicalUrl(locale, `/team/${t.id}`, origin),
  };
}

/** A match as a schema.org SportsEvent: teams, kick-off, venue, status, the full-time score once there is one. */
export function matchJsonLd(locale: string, f: MatchHeader, origin = siteUrl()): JsonLd {
  const home = team(locale, f.home, origin);
  const away = team(locale, f.away, origin);
  // A result the recorded goals disagree with is not stated (T-1717, D-347).
  const fullTime = f.status === 'finished' && f.score_dispute == null ? resultLine(f.scores) : null;
  return {
    '@context': CONTEXT,
    '@type': 'SportsEvent',
    name: `${f.home.name} v ${f.away.name}`,
    url: canonicalUrl(locale, `/match/${f.id}`, origin),
    startDate: f.kickoff_at,
    eventStatus: EVENT_STATUS[f.status] ?? EVENT_STATUS.scheduled,
    sport: 'Football',
    homeTeam: home,
    awayTeam: away,
    competitor: [home, away],
    organizer: {
      '@type': 'SportsOrganization',
      name: f.competition.name,
      url: canonicalUrl(locale, `/competition/${f.competition.id}?season=${f.season.id}`, origin),
    },
    ...(f.venue !== null
      ? {
          location: {
            '@type': 'Place',
            name: f.venue.name,
            ...(f.venue.city !== null ? { address: f.venue.city } : {}),
          },
        }
      : {}),
    ...(fullTime !== null
      ? { description: `Full time ${f.home.name} ${fullTime.home}–${fullTime.away} ${f.away.name}` }
      : {}),
  };
}

export function teamJsonLd(locale: string, t: TeamPage['team'], origin = siteUrl()): JsonLd {
  return {
    '@context': CONTEXT,
    '@type': 'SportsTeam',
    name: t.name,
    ...(t.short_name !== null ? { alternateName: t.short_name } : {}),
    url: canonicalUrl(locale, `/team/${t.id}`, origin),
    sport: 'Football',
    ...(t.founded_year !== null ? { foundingDate: String(t.founded_year) } : {}),
    ...(t.country !== null ? { location: { '@type': 'Country', name: t.country.name } } : {}),
    ...(t.venue !== null
      ? {
          homeLocation: {
            '@type': 'StadiumOrArena',
            name: t.venue.name,
            ...(t.venue.city !== null ? { address: t.venue.city } : {}),
          },
        }
      : {}),
  };
}

export function competitionJsonLd(
  locale: string,
  page: Pick<CompetitionPage, 'competition' | 'season'>,
  origin = siteUrl(),
): JsonLd {
  const c = page.competition;
  return {
    '@context': CONTEXT,
    '@type': 'SportsOrganization',
    name: c.name,
    ...(c.short_name !== null ? { alternateName: c.short_name } : {}),
    url: canonicalUrl(locale, `/competition/${c.id}?season=${page.season.id}`, origin),
    sport: 'Football',
    ...(c.country !== null ? { areaServed: { '@type': 'Country', name: c.country.name } } : {}),
    subjectOf: { '@type': 'Season', name: page.season.label },
  };
}

/**
 * The club the page's own header names with certainty (T-2403): a spell, a
 * squad list or a recorded move. One known only from a line-up is left out:
 * the header says so beside it, and structured data has no place to.
 */
function clubOf(page: Pick<PlayerPage, 'club' | 'current_spell'>) {
  if (page.club === undefined) return page.current_spell?.team ?? null;
  return page.club.coverage === 'available' ? (page.club.data?.team ?? null) : null;
}

export function playerJsonLd(
  locale: string,
  page: Pick<PlayerPage, 'person' | 'club' | 'current_spell'>,
  origin = siteUrl(),
): JsonLd {
  const p = page.person;
  const club = clubOf(page);
  return {
    '@context': CONTEXT,
    '@type': 'Person',
    name: p.known_as ?? p.full_name,
    ...(p.known_as !== null ? { alternateName: p.full_name } : {}),
    url: canonicalUrl(locale, `/player/${p.id}`, origin),
    ...(p.date_of_birth !== null ? { birthDate: p.date_of_birth } : {}),
    ...(p.nationality !== null
      ? { nationality: { '@type': 'Country', name: p.nationality.name } }
      : {}),
    ...(p.height_cm !== null
      ? { height: { '@type': 'QuantitativeValue', value: p.height_cm, unitCode: 'CMT' } }
      : {}),
    ...(club !== null ? { memberOf: team(locale, club, origin) } : {}),
  };
}

export function breadcrumbJsonLd(items: readonly { name: string; url: string }[]): JsonLd {
  return {
    '@context': CONTEXT,
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/** The trail from the locale's home: Stadiomind, then each item given. */
function trail(
  locale: string,
  items: readonly { name: string; path: string }[],
  origin: string,
): JsonLd {
  return breadcrumbJsonLd([
    { name: 'Stadiomind', url: canonicalUrl(locale, '', origin) },
    ...items.map((item) => ({ name: item.name, url: canonicalUrl(locale, item.path, origin) })),
  ]);
}

/** Home, the competition's season, the match (T-2024). */
export function matchBreadcrumbJsonLd(locale: string, f: MatchHeader, origin = siteUrl()): JsonLd {
  return trail(
    locale,
    [
      {
        name: f.competition.name,
        path: `/competition/${f.competition.id}?season=${f.season.id}`,
      },
      { name: `${f.home.name} v ${f.away.name}`, path: `/match/${f.id}` },
    ],
    origin,
  );
}

/**
 * Home, the competition (T-2024): the competition at the page's canonical
 * address -- no season for the current one, `?season=` for an older one, the
 * rule the page's metadata follows (review rev-2026-12-06-06).
 */
export function competitionBreadcrumbJsonLd(
  locale: string,
  page: Pick<CompetitionPage, 'competition' | 'season'>,
  origin = siteUrl(),
): JsonLd {
  const c = page.competition;
  const path = page.season.is_current
    ? `/competition/${c.id}`
    : `/competition/${c.id}?season=${page.season.id}`;
  return trail(locale, [{ name: c.name, path }], origin);
}

/** Home, the team (T-2403). It plays in several competitions, so none of them is said to hold it. */
export function teamBreadcrumbJsonLd(
  locale: string,
  t: Pick<TeamPage['team'], 'id' | 'name' | 'localised_name'>,
  origin = siteUrl(),
): JsonLd {
  return trail(locale, [{ name: t.localised_name ?? t.name, path: `/team/${t.id}` }], origin);
}

/** Home, the player's club when the page is sure of it, the player (T-2403). */
export function playerBreadcrumbJsonLd(
  locale: string,
  page: Pick<PlayerPage, 'person' | 'club' | 'current_spell'>,
  origin = siteUrl(),
): JsonLd {
  const p = page.person;
  const club = clubOf(page);
  return trail(
    locale,
    [
      ...(club !== null ? [{ name: club.name, path: `/team/${club.id}` }] : []),
      { name: p.localised_name ?? p.known_as ?? p.full_name, path: `/player/${p.id}` },
    ],
    origin,
  );
}

/**
 * A news story as a schema.org NewsArticle (T-2024). The words and the
 * credit are the publisher's (D-061): the publisher is the source, the author
 * its byline when the feed gave one, and the article `isBasedOn` the
 * original. Nothing the feed did not give is filled in (rule 3): no
 * `datePublished` without the publisher's time, no image, since a free feed's
 * photo is not ours to describe.
 */
export function newsArticleJsonLd(
  locale: string,
  page: Pick<StoryPage, 'story' | 'updated_at'>,
  origin = siteUrl(),
): JsonLd {
  const s = page.story;
  const url = canonicalUrl(locale, `/news/story/${s.story_id}`, origin);
  const publisher = { '@type': 'Organization', name: s.source.name, url: s.source.homepage_url };
  return {
    '@context': CONTEXT,
    '@type': 'NewsArticle',
    headline: s.headline.length > 110 ? `${s.headline.slice(0, 109)}…` : s.headline,
    url,
    mainEntityOfPage: url,
    inLanguage: s.language,
    ...(s.published_at !== null ? { datePublished: s.published_at } : {}),
    dateModified: page.updated_at,
    ...(s.summary !== null ? { description: s.summary } : {}),
    author: s.byline !== null ? { '@type': 'Person', name: s.byline } : publisher,
    publisher,
    isBasedOn: s.url,
  };
}
