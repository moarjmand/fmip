/**
 * Whether the whole site asks search engines to stay away (T-2048).
 *
 * `SITE_NOINDEX=on` is for the invite weeks: the site is real and open to the
 * people who were sent the link, but not yet offered to search engines. While
 * it is on, every page carries `noindex, nofollow` (the page's robots meta and
 * an `X-Robots-Tag` header from the proxy), and `/robots.txt` disallows
 * everything for every crawler and names no sitemap.
 *
 * Unlike `DEMONSTRATION_DATA` this says nothing about the data: the football is
 * real, so no banner and no title marker. Whether to switch it on is the
 * maintainer's choice (D-496); the default is off, which is today's behaviour.
 *
 * Read from the environment at request time, never inlined at build time.
 * `on`, and nothing else: absent or misspelled is a normal, indexable site.
 */
export function isSiteNoindex(env: Record<string, string | undefined> = process.env): boolean {
  return (env['SITE_NOINDEX'] ?? '').trim().toLowerCase() === 'on';
}

/** The header value a page carries while the switch is on. */
export const SITE_NOINDEX_HEADER = 'noindex, nofollow';
