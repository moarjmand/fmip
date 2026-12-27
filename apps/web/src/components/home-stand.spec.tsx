import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SLOGAN, drawings } from '../../scripts/make-stand.mjs';
import { BRAND_SLOGAN } from '@/lib/brand';
import { BrandLogo, BrandLogoAgain } from './brand-logo';
import { HomeStand } from './home-stand';

/**
 * The home page's stand (T-2400, D-630): on the home page alone, the logo and
 * the slogan as text a screen reader hears, nothing of the model's (rule 6),
 * and the drawings beside brand.css the ones their script makes.
 */

let pathname = '/en';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

const APP = join(__dirname, '..', 'app');
const CSS = readFileSync(join(APP, 'brand', 'brand.css'), 'utf8');
const HOME_PAGE = readFileSync(join(APP, '[locale]', 'page.tsx'), 'utf8');

const stand = (path: string): string => {
  pathname = path;
  return renderToStaticMarkup(<HomeStand />);
};

beforeEach(() => {
  pathname = '/en';
});

describe('the stand', () => {
  it('is over the header on the home page, in every language, and nowhere else', () => {
    for (const path of ['/en', '/fa', '/en/']) expect(stand(path), path).toContain('home-stand');
    for (const path of ['/en/scores', '/fa/news/a-story', '/en/match/abc', '/']) {
      expect(stand(path), path).toBe('');
    }
    const header = readFileSync(join(__dirname, 'site-header.tsx'), 'utf8');
    expect(header.indexOf('<HomeStand />')).toBeLessThan(header.indexOf('<header '));
  });

  it('says the slogan once, as English text, whatever the page’s language', () => {
    for (const path of ['/en', '/fa']) {
      const html = stand(path);
      expect(html.match(/Where football thinks together/g)).toHaveLength(1);
      expect(html).toMatch(/<p[^>]*lang="en"[^>]*><span class="sr-only">Where football/);
    }
  });

  it('no longer says "a forecast model that shows its record in public", in either language', () => {
    for (const path of ['/en', '/fa']) {
      expect(stand(path)).not.toMatch(/shows its record|کارنامه/);
    }
    expect(HOME_PAGE).not.toMatch(/brand\.line|BrandLine/);
  });

  it('has no link of its own: the header’s home link lies over its logo', () => {
    expect(stand('/en')).not.toMatch(/<a |<button/);
    expect(CSS).toMatch(/:has\(\.home-stand\) \.site-header:not\(\[data-stuck\]\) \.site-home \{/);
  });
});

describe('the logo', () => {
  it('is drawn in the theme’s colours, as a picture with no name of its own', () => {
    for (const detail of ['full', 'small'] as const) {
      const html = renderToStaticMarkup(<BrandLogo detail={detail} />);
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain('fill="var(--token-mark)"');
      expect(html).toContain('fill="currentColor"');
      expect(html).not.toMatch(/#[0-9a-f]{3,8}\b|<title|<text/i);
    }
  });
});

describe('the footer’s logo', () => {
  it('points at the header’s, which every page has', () => {
    const again = renderToStaticMarkup(<BrandLogoAgain />);
    const id = /href="#([^"]+)"/.exec(again)?.[1];
    expect(again).toContain('aria-hidden="true"');
    expect(renderToStaticMarkup(<BrandLogo detail="small" />)).toContain(`<g id="${id}">`);
    // The stand's drawing is another one: the id is on the page once.
    expect(renderToStaticMarkup(<BrandLogo detail="full" />)).not.toContain(' id=');
  });
});

describe('without the drawings', () => {
  it('a lite page names no file: the masks are off, not only undrawn (D-205)', () => {
    const lite = CSS.slice(CSS.indexOf('---- Without the drawings ----'));
    expect(lite).toMatch(/--ball: radial-gradient/);
    expect(lite).toMatch(/\.home-stand::after \{\s*content: none;\s*mask-image: none;/);
    expect(lite).toMatch(/\.home-stand-slogan \{[^}]*\bmask: none;/);
    expect(lite).not.toContain('url(');
  });
});

describe('the drawings', () => {
  it('are the ones scripts/make-stand.mjs makes', () => {
    const made = drawings();
    const kept = readdirSync(join(APP, 'brand')).filter((name) => name.endsWith('.svg'));
    expect(kept.sort()).toEqual(Object.keys(made).sort());
    for (const [name, text] of Object.entries(made)) {
      expect(readFileSync(join(APP, 'brand', name), 'utf8'), name).toBe(text);
    }
  });

  it('draw the words the page says', () => {
    expect(SLOGAN.join(' ')).toBe(BRAND_SLOGAN.toUpperCase());
  });

  it('are all used by brand.css', () => {
    for (const name of Object.keys(drawings())) expect(CSS, name).toContain(`url('./${name}')`);
  });
});
