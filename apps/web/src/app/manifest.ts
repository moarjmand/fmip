import type { MetadataRoute } from 'next';
import { DEFAULT_LOCALE } from '@/i18n/locales';
import { webManifest } from '@/lib/web-manifest';

/**
 * `/manifest.webmanifest` (T-082, D-042): the English manifest, linked by
 * the English pages and the ones of a locale without its own. The other
 * languages' are `[locale]/manifest.webmanifest/route.ts` (T-2017).
 */
export default function manifest(): MetadataRoute.Manifest {
  return webManifest(DEFAULT_LOCALE);
}
