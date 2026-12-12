// Each import is the URL Next serves the file at: the same file the
// @font-face rules point at (`@fontsource-variable/newsreader`,
// `site-fonts.css`), so the preload and the face's own request are one
// download.
import newsreaderLatin from '@fontsource-variable/newsreader/files/newsreader-latin-wght-normal.woff2' with {
  turbopackModuleType: 'asset',
};
import newsreaderItalicLatin from '@fontsource-variable/newsreader/files/newsreader-latin-wght-italic.woff2' with {
  turbopackModuleType: 'asset',
};
import markaziArabic from '@fontsource-variable/markazi-text/files/markazi-text-arabic-wght-normal.woff2' with {
  turbopackModuleType: 'asset',
};

type FounderFacesOptions = {
  locale: string;
  /** Whether the section shows any of his analyses (their words, in his face). */
  analyses: boolean;
  /** Lite mode (D-205), which asks for no web font at all. */
  lite: boolean;
};

/**
 * The web fonts the founder's section under the matches list draws, and
 * nothing above it does (T-2112): its label in `font-serif` (Newsreader on a
 * Latin-script page, Markazi Text on an Arabic-script one) and, when there
 * are analyses, his words in `font-founder` (Newsreader's italic; on an
 * Arabic-script page Vazirmatn, already loaded).
 *
 * A browser asks for a web font only when it lays out text that uses it, so
 * on a busy day these were asked for once the whole list had been laid out,
 * and their arrival -- like any web font's -- made the browser lay the whole
 * page out again: about 9,900 layout objects, 0.5-1.2 s of layout at 4x CPU.
 * Preloaded, they arrive with the interface's own faces, while the page is
 * still small. The glyphs drawn are the same.
 *
 * Only the Latin and Arabic subsets, where the label's and his words' letters
 * fall in the shipped locales; a rarer accented letter's subset still loads on
 * use. None in lite mode.
 */
export function founderFaces({ locale, analyses, lite }: FounderFacesOptions): string[] {
  if (lite) return [];
  if (locale === 'fa' || locale === 'ar') return [markaziArabic];
  return analyses ? [newsreaderLatin, newsreaderItalicLatin] : [newsreaderLatin];
}

/**
 * A `<link rel="preload" as="font">` for each of `founderFaces`. React puts
 * the links in the head, or ahead of the list when the head has gone; markup
 * only, so the page's script does not grow (a client component calling
 * `ReactDOM.preload` cost the page 1.2 kB, and the server-side call reached
 * neither the head nor the HTML). Draws nothing.
 */
export function FounderFacesPreload(props: FounderFacesOptions) {
  return founderFaces(props).map((href) => (
    <link
      key={href}
      rel="preload"
      href={href}
      as="font"
      type="font/woff2"
      crossOrigin="anonymous"
    />
  ));
}
