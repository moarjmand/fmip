import type { MetadataRoute } from 'next';
import { DEFAULT_LOCALE, directionOf, isLocale } from '@/i18n/locales';
import { t } from '@/i18n/messages';
import { MARK_COLOURS } from './brand-colours';
import { INDEXABLE_LOCALES } from './seo';

/**
 * The web app manifest (T-082, D-042) in one language (T-2017): what a phone
 * needs to install the app to its home screen, with the description, `lang`,
 * `dir` and start page of the reader's locale. `/manifest.webmanifest` is the
 * English one; every other indexable locale has its own under
 * `/<locale>/manifest.webmanifest`, which the locale's pages link. The `id`
 * is the same in every language, so a phone sees one app whichever page it
 * was installed from. The icons live under `public/icons`
 * (`scripts/make-icons.mjs`); the maskable one is full-bleed so Android can
 * crop it to any shape.
 */
export function webManifest(locale: string): MetadataRoute.Manifest {
  const lang = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return {
    // The product name is Latin in every language (D-421).
    name: 'Stadiomind',
    short_name: 'Stadiomind',
    description: t(lang, 'shell.manifest.description'),
    id: `/${DEFAULT_LOCALE}`,
    start_url: `/${lang}/scores`,
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    // The ink of the icons' tile (T-1492): the splash screen around the icon
    // and the installed app's bar, which have one colour whatever the theme.
    background_color: MARK_COLOURS.tile,
    theme_color: MARK_COLOURS.tile,
    lang,
    dir: directionOf(lang),
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}

/** The locales with a manifest of their own besides the English one at the root. */
export const LOCALISED_MANIFEST_LOCALES: readonly string[] = INDEXABLE_LOCALES.filter(
  (locale) => locale !== DEFAULT_LOCALE,
);

/** The manifest a page in `locale` links. */
export function manifestHref(locale: string): string {
  return LOCALISED_MANIFEST_LOCALES.includes(locale)
    ? `/${locale}/manifest.webmanifest`
    : '/manifest.webmanifest';
}
