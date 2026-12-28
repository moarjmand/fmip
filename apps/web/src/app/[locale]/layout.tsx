import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { ClientMessagesProvider } from '@/components/client-messages';
import { DemonstrationBanner } from '@/components/demonstration-banner';
import { ERROR_PAGE_KEYS } from '@/components/error-page';
import { ServiceWorker } from '@/components/service-worker';
import { Translated } from '@/components/translated';
import { SiteHeader, SiteTabBar } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import { DEFAULT_LOCALE, LOCALES, directionOf, isLocale } from '@/i18n/locales';
import { resolveMessages, t } from '@/i18n/messages';
import {
  demonstrationTitle,
  demonstrationTitleTemplate,
  isDemonstrationData,
} from '@/lib/demonstration';
import { BRAND_COLOURS, MARK_COLOURS } from '@/lib/brand-colours';
import { notFoundMetadata, pageMetadata, siteUrl } from '@/lib/seo';
import { manifestHref } from '@/lib/web-manifest';
import { readAppearance, readLite, readTheme } from '@/lib/theme-cookie';
import { LITE_BANNER_KEYS } from '@/lib/lite';
import { LiteBanner, LiteFootnote } from '@/components/lite-banner';
import { LiteProvider } from '@/components/lite-mode';
// The site font (T-601, D-089): Vazirmatn, self-hosted. The package's
// @font-face rules point at woff2 files Next copies into its own static
// assets, one per script subset by `unicode-range`, so a page downloads only
// the scripts it shows and no request leaves the site for a font. Imported
// before globals.css, which names the family.
import '@fontsource-variable/vazirmatn';
// The Hybrid families (T-1380, D-198; Archivo since D-263), the same way: Archivo with its width
// axis (the interface on a Latin-script page, condensed 900 for data
// numerals), Newsreader upright and italic (English editorial; the italic is
// the founder's voice), Geist Mono (versions, timestamps) and Markazi Text
// (Persian editorial display). A face downloads only where a page uses it and
// only for the scripts on that page, by `unicode-range`. Archivo, the
// founder's italic and Markazi Text are declared in `site-fonts.css` (T-2074),
// which keeps only the subsets and faces a page can use.
import '@fontsource-variable/newsreader';
import '@fontsource-variable/geist-mono';
import '../site-fonts.css';
import '../globals.css';
import '../brand/brand.css';

/**
 * Every shipped locale is known at build time, so each one is rendered
 * statically rather than on demand.
 */
export function generateStaticParams(): { locale: string }[] {
  return LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  // Not a locale: the layout answers 404 below, and says so here (T-2019).
  if (!isLocale(locale)) return { metadataBase: new URL(siteUrl()), ...notFoundMetadata(locale) };

  // A pseudo-locale is a QA surface, not content: `pageMetadata` never
  // indexes it, so duplicate English text never sits under a second URL on an
  // SEO-dependent product. Pages below override title, path and description.
  return {
    metadataBase: new URL(siteUrl()),
    ...pageMetadata({
      locale,
      path: '',
      title: 'Stadiomind',
      description: t(isLocale(locale) ? locale : DEFAULT_LOCALE, 'shell.meta.description'),
    }),
    // On a deployment whose football is fixture data, every page title says so
    // (T-087). A template rather than a prefix in `pageMetadata`, because nine
    // pages export a plain `metadata` object and never call that function --
    // and a template applies to whatever a child segment sets, however it set
    // it. Next.js requires a `default` alongside a template.
    ...(isDemonstrationData()
      ? {
          title: {
            template: demonstrationTitleTemplate(locale),
            default: demonstrationTitle('Stadiomind', locale),
          },
        }
      : {}),
    // Installability (T-082): the manifest, the icons and the iOS home-screen title.
    // The manifest in the page's language (T-2017).
    manifest: manifestHref(locale),
    // The mark itself as the favicon where a browser draws SVG, the PNG drawn
    // from it where it does not (T-604).
    icons: {
      icon: [
        { url: '/icons/mark.svg', type: 'image/svg+xml' },
        { url: '/icons/icon-32.png', sizes: '32x32', type: 'image/png' },
        { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      ],
      apple: '/icons/apple-touch-icon.png',
    },
    appleWebApp: { capable: true, title: 'Stadiomind', statusBarStyle: 'default' },
  };
}

export const viewport: Viewport = {
  // The browser's tint follows the device's scheme (T-1492): the Day ground
  // on a light device, the Night one -- the icons' ink -- on a dark one.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: BRAND_COLOURS.canvas },
    { media: '(prefers-color-scheme: dark)', color: MARK_COLOURS.tile },
  ],
  width: 'device-width',
  initialScale: 1,
};

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;

  // An unshipped locale is a 404, not a silent fallback to English: a URL that
  // renders content in the wrong language looks like coverage we do not have.
  if (!isLocale(locale)) {
    notFound();
  }

  // The theme this browser chose (T-602), rendered here rather than applied by
  // a script after load, so the first paint is already light or dark as
  // chosen. `system` lets tokens.css follow the device.
  const theme = await readTheme();
  // Text size, contrast and motion (T-621), the same way: `data-text-size`
  // scales the root font size every rem follows, `data-contrast` and
  // `data-motion` switch tokens.css and globals.css.
  const appearance = await readAppearance();
  // Lite mode (T-1387, D-205), the same way: `data-lite="on"` switches the
  // font roles to the device's own stacks before any face is requested and
  // compacts the lists (globals.css); `LiteProvider` hands the mode to the
  // images (`Pictured`) and the live surfaces, and turns it on after load
  // when only a script can tell the connection is slow.
  const lite = await readLite();
  const liteWords = resolveMessages(locale, LITE_BANNER_KEYS);

  return (
    <html
      lang={locale}
      dir={directionOf(locale)}
      data-theme={theme}
      data-text-size={appearance.text_size}
      data-contrast={appearance.contrast}
      data-motion={appearance.motion}
      data-lite={lite.on ? 'on' : 'off'}
    >
      <body>
        <LiteProvider preference={lite.preference} slow={lite.slow} offer={lite.offer}>
          {/* First in the tab order (T-081): one key past the navigation to the content. */}
          <a
            href="#content"
            className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface-raised focus:px-3 focus:py-2"
            data-testid="skip-link"
          >
            {/* Through `Translated` like every other label: on `/es` this is
              English and says so, rather than being English and silent. It was
              the one string in the catalogue with nowhere calling it. */}
            <Translated locale={locale} message="nav.skipToContent" />
          </a>
          {/* Above the header, on every page, and never dismissible: when this
            deployment's football is fixture data, a reader meets that fact
            before they meet a score (T-087). */}
          <DemonstrationBanner locale={locale} />
          <SiteHeader locale={locale} theme={theme} banner={<LiteBanner words={liteWords} />} />
          <div id="content" tabIndex={-1} className="outline-none">
            {/* The error pages below this layout are client components, and the
              catalogues stay on the server (T-1040): their words are resolved
              here, for this locale only, and handed down. */}
            <ClientMessagesProvider messages={resolveMessages(locale, ERROR_PAGE_KEYS)}>
              {children}
            </ClientMessagesProvider>
          </div>
          {/* What a lite page leaves out, at its foot (T-1387). */}
          <LiteFootnote words={liteWords} />
          {/* The site footer (T-1610, D-281): every section, what Stadiomind
            is, its rules and the languages; before the tab bar's spacer, so
            it is never under the bar. */}
          <SiteFooter locale={locale} />
          {/* The phone's five main sections (T-1381, D-199); not drawn from 768px. */}
          <SiteTabBar locale={locale} />
          <ServiceWorker />
        </LiteProvider>
      </body>
    </html>
  );
}
