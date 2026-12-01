import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type BrowserContext, type Page, expect, test } from '@playwright/test';
import { watchPolicy } from '../console-policy';
import { member, registerAndVerify } from './members';

/**
 * The site's own pages under the content policy production sends (T-2000,
 * D-332): the browser refuses nothing -- no `securitypolicyviolation` event
 * and no console error about the policy -- on the pages a guest and a member
 * walk. It is what has to hold before the policy's header in
 * `deploy/Caddyfile` changes from report-only to enforced; a violation
 * under a report-only header fires the same event, so this fails either way.
 *
 * The policy is Caddy's, not the web app's, so this build does not send it:
 * every document is answered here with the header and value the Caddyfile
 * holds, read from the file so the two can never differ. A document that
 * already carries a policy (a server behind Caddy) keeps its own.
 *
 * Runs only in the `journeys` project: the pages need the API and the seed,
 * and a member is made the way a member is made.
 */

const CADDYFILE = resolve(__dirname, '../../../../../deploy/Caddyfile');

const FINISHED_MATCH = '00000000-0000-4000-8000-000000000901';
const SCHEDULED_MATCH = '00000000-0000-4000-8000-000000000902';
const SALAH = '00000000-0000-4000-8000-000000000701';
const PREMIER_LEAGUE = '00000000-0000-4000-8000-000000000201';
const LIVERPOOL = '00000000-0000-4000-8000-000000000602';

/** The site's policy header, name and value, as the Caddyfile sends it on every response. */
function sitePolicy(): { name: string; value: string } {
  const caddyfile = readFileSync(CADDYFILE, 'utf8');
  // The site-wide header block's line; the console's own (`+Content-...`) adds to it.
  const found = /^\s*(Content-Security-Policy(?:-Report-Only)?)\s+"([^"]+)"/m.exec(caddyfile);
  if (found === null) throw new Error(`no content policy header in ${CADDYFILE}`);
  return { name: found[1]!.toLowerCase(), value: found[2]! };
}

/** Every document this context opens answers with the site's policy, unless it already has one. */
async function underSitePolicy(
  context: BrowserContext,
  policy: { name: string; value: string } = sitePolicy(),
): Promise<void> {
  await context.route('**/*', async (route) => {
    if (!route.request().isNavigationRequest()) return route.fallback();
    // A redirect goes back to the browser as a redirect: its next document is routed here too.
    const response = await route.fetch({ maxRedirects: 0 });
    const headers = response.headers();
    if (
      headers['content-security-policy'] === undefined &&
      headers['content-security-policy-report-only'] === undefined
    ) {
      headers[policy.name] = policy.value;
    }
    await route.fulfill({ response, headers });
  });
}

/** Each path in turn, answered and drawn. */
async function walk(page: Page, paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBeLessThan(400);
    await expect(page.locator('main').first(), path).toBeVisible();
    // Let the page hydrate, open its streams and load what it loads late.
    await page.waitForTimeout(750);
  }
}

// The routing above is per context, and a service worker would answer
// documents before it: none in this file.
test.use({ serviceWorkers: 'block' });

test.describe('the site under its content policy', () => {
  test('the Caddyfile holds a policy this spec can read', () => {
    const { name, value } = sitePolicy();
    expect(name).toMatch(/^content-security-policy(-report-only)?$/);
    expect(value).toContain("object-src 'none'");
    expect(value).toContain('frame-ancestors');
  });

  test('the watch hears a refusal: a policy without inline script refuses the page', async ({
    context,
    page,
  }) => {
    // Proof the header reaches the page and the watch reports what it refuses,
    // so the two walks below cannot pass by hearing nothing.
    const { name, value } = sitePolicy();
    const stricter = value.replace("script-src 'self' 'unsafe-inline'", "script-src 'self'");
    expect(stricter, 'the site policy allows inline script today').not.toBe(value);
    await underSitePolicy(context, { name, value: stricter });
    const refused = await watchPolicy(page);
    await walk(page, ['/en']);
    expect((await refused()).some((line) => /script-src/.test(line))).toBe(true);
  });

  test('a guest is refused nothing, in English and Persian', async ({ context, page }) => {
    test.setTimeout(120_000);
    await underSitePolicy(context);
    const refused = await watchPolicy(page);
    const paths = ['en', 'fa'].flatMap((locale) => [
      `/${locale}`,
      `/${locale}/scores`,
      `/${locale}/match/${FINISHED_MATCH}`,
      `/${locale}/match/${SCHEDULED_MATCH}`,
      `/${locale}/player/${SALAH}`,
      `/${locale}/competition/${PREMIER_LEAGUE}`,
      `/${locale}/team/${LIVERPOOL}`,
      `/${locale}/highlights`,
      `/${locale}/news`,
      `/${locale}/login`,
      `/${locale}/register`,
    ]);
    await walk(page, paths);
    expect(await refused()).toEqual([]);
  });

  test('a member is refused nothing on their own pages', async ({ context, page }) => {
    test.setTimeout(120_000);
    await underSitePolicy(context);
    const refused = await watchPolicy(page);
    // Registering, the first run and verifying are walked under the policy too.
    await registerAndVerify(page, member(Date.now().toString(36), 'csp', 'Policy Walker'));
    const paths = [
      '/en/settings',
      '/en/messages',
      '/en/following',
      `/en/match/${SCHEDULED_MATCH}`,
      `/en/match/${FINISHED_MATCH}`,
      '/fa/settings',
      '/fa/messages',
    ];
    await walk(page, paths);
    expect(await refused()).toEqual([]);
  });
});
