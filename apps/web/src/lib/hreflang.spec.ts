import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCALE } from '@/i18n/locales';
import { INDEXABLE_LOCALES, languageAlternates, pageMetadata } from './seo';

/**
 * The language pairs (T-2017): every English page names its Persian twin and
 * the Persian one names it back, `x-default` is English, and a page that
 * exists in one language only announces no pair (T-2004, T-2010). The pages
 * build their `<head>` through `pageMetadata`, so the pairs are checked here
 * on it, and a scan of the page files holds the pages to it: each one that
 * calls it gives its own path, none writes alternates of its own, and a new
 * page cannot quietly inherit the layout's alternates for the locale root.
 */

const ORIGIN = 'https://stadiomind.example';
const PATHS = [
  '',
  '/scores',
  '/news',
  '/news?section=trending',
  '/leaderboard',
  '/model-accuracy',
  '/about',
  '/match/00000000-0000-4000-8000-000000000901',
  '/team/00000000-0000-4000-8000-000000000601',
  '/competition/00000000-0000-4000-8000-000000000201',
  '/player/00000000-0000-4000-8000-000000000701',
  '/news/story/00000000-0000-4000-8000-00000000a001',
];

function languages(locale: string, path: string, locales?: readonly string[]) {
  const meta = pageMetadata(
    { locale, path, title: 't', ...(locales !== undefined ? { locales } : {}) },
    ORIGIN,
    false,
  );
  return meta.alternates?.languages as Record<string, string> | undefined;
}

describe('every page in both languages names its twin and back (T-2017)', () => {
  it('ships English and Persian as the indexable pair', () => {
    expect(INDEXABLE_LOCALES).toEqual(['en', 'fa']);
  });

  for (const path of PATHS) {
    it(path === '' ? '(the locale root)' : path, () => {
      const en = languages('en', path);
      const fa = languages('fa', path);
      expect(en).toEqual({
        en: `${ORIGIN}/en${path}`,
        fa: `${ORIGIN}/fa${path}`,
        'x-default': `${ORIGIN}/${DEFAULT_LOCALE}${path}`,
      });
      // The same set from either side: each page's alternate is the other's canonical.
      expect(fa).toEqual(en);
      const enCanonical = pageMetadata({ locale: 'en', path, title: 't' }, ORIGIN, false).alternates
        ?.canonical;
      const faCanonical = pageMetadata({ locale: 'fa', path, title: 't' }, ORIGIN, false).alternates
        ?.canonical;
      expect(fa?.['en']).toBe(enCanonical);
      expect(en?.['fa']).toBe(faCanonical);
    });
  }

  it('gives a page shown in one language no alternate on either side', () => {
    const story = '/news/story/00000000-0000-4000-8000-00000000a001';
    // English-only story: no Persian alternate, and nothing on the Persian 404.
    expect(languages('en', story, ['en'])).toBeUndefined();
    expect(languages('fa', story, [])).toBeUndefined();
    // Persian-only story: no English page, so no English or x-default named.
    expect(languages('fa', story, ['fa'])).toBeUndefined();
    expect(languages('en', story, [])).toBeUndefined();
    // Never a locale that is not indexable, even when asked.
    expect(languageAlternates(story, ['en', 'fa'], ORIGIN)).not.toHaveProperty('de');
  });
});

const PAGES_DIR = join(__dirname, '..', 'app', '[locale]');

function pageFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pageFiles(path);
    return name === 'page.tsx' ? [path] : [];
  });
}

/** `news/story/[id]` for `.../[locale]/news/story/[id]/page.tsx`. */
function route(file: string): string {
  return relative(PAGES_DIR, file).split(sep).slice(0, -1).join('/');
}

/**
 * Pages that do not call `pageMetadata` and so name no alternates or
 * canonical of their own: they inherit the layout's, which name the locale
 * root. Most have a `generateMetadata` or `metadata` of their own (a title,
 * `noindex`) without alternates. None is content a search engine should
 * pair, and each says why below; a new page joins this list only on purpose.
 */
const INHERITING: Record<string, 'noindex' | 'robots.txt' | 'redirect' | 'not-found'> = {
  '[...missing]': 'not-found',
  'account-deleted': 'noindex',
  admin: 'noindex',
  'called-it/[token]': 'noindex',
  // T-2034: permanent redirects to Help and FAQ.
  contact: 'redirect',
  faq: 'redirect',
  'founder/[fixtureId]': 'noindex',
  'group-invite/[token]': 'noindex',
  login: 'robots.txt',
  offline: 'noindex',
  // A permanent redirect to the scores page: no HTML, so no `<head>`.
  predictions: 'redirect',
  'predictions/[id]/share': 'noindex',
  register: 'robots.txt',
  settings: 'noindex',
  welcome: 'noindex',
};

/** Every `path:` a page gives `pageMetadata`, including each arm of a conditional. */
function paths(source: string): string[] {
  const found: string[] = [];
  for (const [, value] of source.matchAll(/\bpath:\s*([^,\n]+)/g)) {
    for (const [, literal] of (value ?? '').matchAll(/['`]([^'`]*)['`]/g)) {
      // A template's `${...}` holes are ids or a query, never the first segment.
      if (literal === undefined) continue;
      // String operands of a condition (`'latest'`) are not paths.
      if (literal === '' || literal.startsWith('/')) found.push(literal);
    }
  }
  return found;
}

describe('the pages build their alternates through pageMetadata (T-2017)', () => {
  const pages = pageFiles(PAGES_DIR).map((file) => ({
    route: route(file),
    source: readFileSync(file, 'utf8'),
  }));

  it('finds the pages', () => {
    expect(pages.length).toBeGreaterThan(40);
  });

  it('writes no alternates by hand, in generateMetadata or in a metadata object', () => {
    const own = pages.filter((p) => /\balternates\s*:/.test(p.source)).map((p) => p.route);
    expect(own).toEqual([]);
  });

  it('names its own route as the path, so its twin is the same page in the other language', () => {
    const wrong: string[] = [];
    for (const page of pages) {
      const first = page.route.split('/')[0] ?? '';
      for (const path of paths(page.source)) {
        // The page's own segments, or a query on them (the news sections).
        if (path.startsWith('?')) continue;
        const segment = path.split(/[/?]/)[1] ?? '';
        if (page.route === '' ? path !== '' : segment !== first) {
          wrong.push(`${page.route || '(root)'}: ${path}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('reads both arms of a conditional path (the news sections)', () => {
    const news = pages.find((p) => p.route === 'news');
    const found = news === undefined ? [] : paths(news.source);
    expect(found).toHaveLength(2);
    expect(found[0]).toBe('/news');
    expect(found[1]).toMatch(/^\/news\?section=/);
  });

  it('lets only the listed pages go without pageMetadata, each for its reason', () => {
    const without = pages.filter((p) => !p.source.includes('pageMetadata('));
    expect(without.map((p) => p.route).sort()).toEqual(Object.keys(INHERITING).sort());
    for (const page of without) {
      const reason = INHERITING[page.route];
      if (reason === 'noindex') {
        expect(page.source, page.route).toMatch(/robots:\s*\{\s*index:\s*false/);
      } else if (reason === 'redirect') {
        expect(page.source, page.route).toMatch(/\b(?:permanentRedirect|redirect)\(/);
      } else if (reason === 'not-found') {
        expect(page.source, page.route).toMatch(/\bnotFound\(\)/);
      }
    }
  });

  it('keeps the robots.txt pages disallowed there', () => {
    const robots = readFileSync(join(__dirname, '..', 'app', 'robots.ts'), 'utf8');
    for (const [page, reason] of Object.entries(INHERITING)) {
      if (reason === 'robots.txt') expect(robots, page).toContain(`/\${l}/${page}\``);
    }
  });

  it('never indexes the account forms, each under its own canonical', () => {
    for (const route of ['forgot-password', 'reset-password', 'verify-email']) {
      const page = pages.find((p) => p.route === route);
      expect(page?.source, route).toContain('pageMetadata(');
      expect(page?.source, route).toContain(`path: '/${route}'`);
      expect(page?.source, route).toContain('index: false');
    }
  });
});
