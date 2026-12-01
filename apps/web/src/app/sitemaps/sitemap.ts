import { type Sitemap, sitemapFiles } from '@/lib/sitemap';

export const dynamic = 'force-dynamic';

/**
 * The sitemap's files (T-039, T-2004): as many as the entries need at
 * 50,000 URLs each, listed by the index at `/sitemap.xml`
 * (`sitemap.xml/route.ts`) at the site root, `/sitemap-<id>.xml`. Next.js
 * writes them here, `/sitemaps/sitemap/<id>.xml` (a root `sitemap.ts` would
 * claim `/sitemap.xml`), and `next.config.ts` rewrites the root address to
 * them: a sitemap counts only for URLs under its own directory.
 * Built from our own API and held for an hour
 * (`lib/sitemap.ts`), so a new entity is listed without a deploy and a
 * crawler cannot turn the map into load on the database.
 */
export async function generateSitemaps(): Promise<{ id: number }[]> {
  const files = await sitemapFiles();
  return files.map((_, id) => ({ id }));
}

export default async function sitemap(props: { id: Promise<string> }): Promise<Sitemap> {
  const id = Number(await props.id);
  const files = await sitemapFiles();
  return Number.isInteger(id) ? (files[id] ?? []) : [];
}
