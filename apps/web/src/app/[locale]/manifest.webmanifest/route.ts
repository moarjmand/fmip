import { LOCALISED_MANIFEST_LOCALES, webManifest } from '@/lib/web-manifest';

/**
 * `/<locale>/manifest.webmanifest` (T-2017): the manifest in a language other
 * than English -- for Persian, `lang` `fa`, `dir` `rtl`, the Persian
 * description and `/fa/scores` to open on. Built at build time for each such
 * locale; any other locale is a 404 (the English one is
 * `/manifest.webmanifest`, `app/manifest.ts`).
 */
export const dynamic = 'force-static';
export const dynamicParams = false;

export function generateStaticParams(): { locale: string }[] {
  return LOCALISED_MANIFEST_LOCALES.map((locale) => ({ locale }));
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ locale: string }> },
): Promise<Response> {
  const { locale } = await params;
  if (!LOCALISED_MANIFEST_LOCALES.includes(locale)) {
    return new Response('Not found', { status: 404 });
  }
  return new Response(JSON.stringify(webManifest(locale)), {
    headers: { 'content-type': 'application/manifest+json' },
  });
}
