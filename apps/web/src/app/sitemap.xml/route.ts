import { siteUrl } from '@/lib/seo';
import { sitemapFiles, sitemapIndexXml } from '@/lib/sitemap';

export const dynamic = 'force-dynamic';

/**
 * `/sitemap.xml` (T-2004): the index of the sitemap's files. Next.js writes
 * the files (`app/sitemaps/sitemap.ts`, `generateSitemaps`) but no index, and
 * `robots.txt` names this address, so it is written here from the same held
 * reading the files come from.
 */
export async function GET(): Promise<Response> {
  const xml = sitemapIndexXml(await sitemapFiles(), siteUrl());
  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml',
      'Cache-Control': 'public, max-age=0, must-revalidate',
    },
  });
}
