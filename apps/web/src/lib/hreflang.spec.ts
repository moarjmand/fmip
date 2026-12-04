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
 * Pages that set no metadata of their own and inherit the layout's, which
 * names the locale root as canonical and alternates. Each is a member's own,
 * a form or a utility page rather than content a search engine should pair;
 * a new page joins this list only on purpose.
 */
const INHERITING = new Set([
  '[...missing]',
  'account-deleted',
  'called-it/[token]',
  'forgot-password',
  'founder/[fixtureId]',
  'group-invite/[token]',
  'login',
  'offline',
  'predictions',
  'predictions/[id]/share',
  'register',
  'reset-password',
  'settings',
  'verify-email',
  'welcome',
]);

describe('the pages build their alternates through pageMetadata (T-2017)', () => {
  const pages = pageFiles(PAGES_DIR).map((file) => ({
    route: route(file),
    source: readFileSync(file, 'utf8'),
  }));

  it('finds the pages', () => {
    expect(pages.length).toBeGreaterThan(40);
  });

  it('writes no alternates by hand', () => {
    const own = pages.filter((p) => /\balternates\s*:/.test(p.source)).map((p) => p.route);
    expect(own).toEqual([]);
  });

  it('names its own route as the path, so its twin is the same page in the other language', () => {
    const wrong: string[] = [];
    for (const page of pages) {
      const first = page.route.split('/')[0] ?? '';
      for (const [, path] of page.source.matchAll(/\bpath:\s*['`]([^'`]*)['`]/g)) {
        const segment = (path ?? '').split(/[/?]/)[1] ?? '';
        if (page.route === '' ? path !== '' : segment !== first) {
          wrong.push(`${page.route || '(root)'}: ${path}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('lets only the listed pages inherit the layout metadata', () => {
    const inheriting = pages
      .filter((p) => !p.source.includes('pageMetadata(') && !/\bmetadata\b/.test(p.source))
      .map((p) => p.route)
      .sort();
    expect(inheriting).toEqual([...INHERITING].sort());
  });
});
