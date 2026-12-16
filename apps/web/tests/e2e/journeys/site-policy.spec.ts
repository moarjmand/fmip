import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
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
 *
 * T-2177 (sec-2026-11-02-01) adds what the two walks did not reach: a match
 * in play with its stream open, a finished match's embedded highlight player
 * (stored here for one territory, then removed), and a match thread in a
 * group with its chat socket live. The journeys' API is on another port and
 * the chat socket goes to it directly (`NEXT_PUBLIC_CHAT_SOCKET_URL`); in
 * production the edge routes that one path on the site's own origin (T-234),
 * so here that socket's origin is added to `connect-src`, and nothing else.
 */

const CADDYFILE = resolve(__dirname, '../../../../../deploy/Caddyfile');

const FINISHED_MATCH = '00000000-0000-4000-8000-000000000901';
const SCHEDULED_MATCH = '00000000-0000-4000-8000-000000000902';
const SALAH = '00000000-0000-4000-8000-000000000701';
const PREMIER_LEAGUE = '00000000-0000-4000-8000-000000000201';
const LIVERPOOL = '00000000-0000-4000-8000-000000000602';
const MANCHESTER_UNITED = '00000000-0000-4000-8000-000000000601';
const SEASON_2024 = '00000000-0000-4000-8000-000000000301';
const SEASON_2025 = '00000000-0000-4000-8000-000000000302';
const STAGE = '00000000-0000-4000-8000-000000000401';
const VENUE = '00000000-0000-4000-8000-000000000502';

/** This file's own rows (T-2177), removed after it. */
const LIVE_MATCH = '00000000-0000-4000-8000-0000000009f1';
const LIVE_HOME = '00000000-0000-4000-8000-000000000af1';
const LIVE_AWAY = '00000000-0000-4000-8000-000000000af2';
const EMBED_SOURCE = '00000000-0000-4000-8000-0000000010f1';
/** A territory no other journey chooses, so its coverage row and highlight are this file's alone. */
const EMBED_TERRITORY = 'AQ';

const API = process.env.E2E_API_URL ?? '';
const DATABASE_URL = process.env.DATABASE_URL ?? '';
const CHAT_SOCKET = process.env.NEXT_PUBLIC_CHAT_SOCKET_URL ?? '';

interface Db {
  query(text: string, values?: unknown[]): Promise<unknown>;
  end(): Promise<void>;
}

/** `pg` from the database package: the web app has no driver of its own. */
function connect(): Db {
  const fromDb = createRequire(resolve(__dirname, '../../../../../packages/db/package.json'));
  const { Pool } = fromDb('pg') as { Pool: new (options: { connectionString: string }) => Db };
  return new Pool({ connectionString: DATABASE_URL });
}

/** The site's policy, its `connect-src` also allowing the journeys' chat socket (see above). */
function withChatSocket(policy: { name: string; value: string }): { name: string; value: string } {
  if (CHAT_SOCKET === '') return policy;
  const origin = new URL(CHAT_SOCKET).origin.replace(/^http/, 'ws');
  return {
    ...policy,
    value: policy.value.replace(/connect-src ([^;]*)/, `connect-src $1 ${origin}`),
  };
}

/** The site's policy header, name and value, as the Caddyfile sends it on every response. */
function sitePolicy(): { name: string; value: string } {
  const caddyfile = readFileSync(CADDYFILE, 'utf8');
  // The site-wide header block's line; the console's own (`+Content-...`) adds to it.
  const found = /^\s*(Content-Security-Policy(?:-Report-Only)?)\s+"([^"]+)"/m.exec(caddyfile);
  if (found === null) throw new Error(`no content policy header in ${CADDYFILE}`);
  return { name: found[1]!.toLowerCase(), value: found[2]! };
}

/** Every top-level document this context opens answers with the site's policy, unless it already has one. */
async function underSitePolicy(
  context: BrowserContext,
  policy: { name: string; value: string } = sitePolicy(),
): Promise<void> {
  await context.route('**/*', async (route) => {
    if (!route.request().isNavigationRequest()) return route.fallback();
    // A framed document (the embedded highlight player, T-2177) is another site's
    // page under that site's own headers: Caddy never answers it.
    if (route.request().frame().parentFrame() !== null) return route.fallback();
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

  test.describe('where the walks above do not reach (T-2177)', () => {
    test.skip(DATABASE_URL === '' || API === '', 'needs the API and the database');
    test.describe.configure({ mode: 'serial' });

    let db: Db;

    test.beforeAll(async () => {
      db = connect();
      // A match in play, half an hour in, 1-0.
      await db.query(
        `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status, minute, venue_id)
         VALUES ($1, $2, $3, 'Matchweek 97', now() - interval '30 minutes', 'live', 30, $4)
         ON CONFLICT (id) DO UPDATE SET kickoff_at = EXCLUDED.kickoff_at, status = 'live', minute = 30`,
        [LIVE_MATCH, SEASON_2025, STAGE, VENUE],
      );
      await db.query(
        `INSERT INTO fixture_participant (id, fixture_id, team_id, side) VALUES
           ($1, $3, $4, 'home'), ($2, $3, $5, 'away')
         ON CONFLICT (id) DO NOTHING`,
        [LIVE_HOME, LIVE_AWAY, LIVE_MATCH, LIVERPOOL, MANCHESTER_UNITED],
      );
      await db.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'current', 1, 0)
         ON CONFLICT (fixture_id, kind) DO NOTHING`,
        [LIVE_MATCH],
      );
      // The finished match's highlight as an embedded player, in one territory.
      await db.query(
        `INSERT INTO viewing_source (id, name, homepage_url, kind, rights)
         VALUES ($1, 'E2E embed source', 'https://example.com/', 'manual', 'embed')
         ON CONFLICT (id) DO NOTHING`,
        [EMBED_SOURCE],
      );
      await db.query(
        `INSERT INTO viewing_coverage (season_id, territory, module, state, source_id)
         VALUES ($1, $2, 'highlights', 'available', $3)
         ON CONFLICT (season_id, territory, module) DO NOTHING`,
        [SEASON_2024, EMBED_TERRITORY, EMBED_SOURCE],
      );
      await db.query(
        `INSERT INTO highlight (fixture_id, territory, source_id, kind, url, embed_url)
         VALUES ($1, $2, $3, 'embed', 'https://example.com/highlights/e2e-embed',
                 'https://example.com/embed/e2e-0901')
         ON CONFLICT (fixture_id, territory) DO NOTHING`,
        [FINISHED_MATCH, EMBED_TERRITORY, EMBED_SOURCE],
      );
    });

    test.afterAll(async () => {
      try {
        await db.query(`DELETE FROM highlight WHERE source_id = $1`, [EMBED_SOURCE]);
        await db.query(`DELETE FROM viewing_coverage WHERE source_id = $1`, [EMBED_SOURCE]);
        await db.query(`DELETE FROM viewing_source WHERE id = $1`, [EMBED_SOURCE]);
        await db.query(`DELETE FROM fixture_score WHERE fixture_id = $1`, [LIVE_MATCH]);
        await db.query(`DELETE FROM fixture_participant WHERE fixture_id = $1`, [LIVE_MATCH]);
        await db.query(`DELETE FROM fixture WHERE id = $1`, [LIVE_MATCH]);
      } finally {
        await db.end();
      }
    });

    test('a match in play with its stream open, and an embedded highlight', async ({
      context,
      page,
    }) => {
      test.setTimeout(120_000);
      await underSitePolicy(context);
      const refused = await watchPolicy(page);
      for (const locale of ['en', 'fa']) {
        await walk(page, [`/${locale}/match/${LIVE_MATCH}`]);
        // The match centre's stream (SSE) is open under the policy.
        await expect(page.getByTestId('live-announcements').first()).toHaveAttribute(
          'data-stream',
          'live',
          { timeout: 15_000 },
        );
        await walk(page, [`/${locale}/match/${FINISHED_MATCH}?territory=${EMBED_TERRITORY}`]);
        const player = page.getByTestId('viewing-embed');
        await expect(player).toHaveAttribute('src', 'https://example.com/embed/e2e-0901');
        // Lazy: brought into view so the frame is really requested.
        await player.scrollIntoViewIfNeeded();
        await page.waitForTimeout(750);
      }
      expect(await refused()).toEqual([]);
    });

    test('a member in a match thread, its chat socket live', async ({ context, page }) => {
      test.setTimeout(120_000);
      await underSitePolicy(context, withChatSocket(sitePolicy()));
      // A document this spec fulfils loses its loopback address space, so Chromium's
      // local network access check refuses the socket to the API's port
      // (net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS); a page Playwright does not
      // fulfil, and production's same-origin socket, never meet it.
      await context.grantPermissions(['local-network-access']);
      const refused = await watchPolicy(page);
      const run = Date.now().toString(36);
      await registerAndVerify(page, member(run, 'cspt', 'Thread Walker'));
      const session = (await context.cookies()).find((c) => c.name === 'fmip_session');
      expect(session, 'the member session cookie').toBeDefined();
      const slug = `e2e-csp-${run.slice(-6)}`;
      const made = await page.request.post(`${API}/groups`, {
        headers: { cookie: `fmip_session=${session!.value}` },
        data: { slug, name: `Policy ${run.slice(-6)}`, visibility: 'public' },
      });
      expect(made.status()).toBe(201);

      // What the chat socket did, said if it does not go live.
      const socketLog: string[] = [];
      page.on('websocket', (socket) => {
        socketLog.push(`open ${socket.url()}`);
        socket.on('framereceived', (frame) =>
          socketLog.push(`in ${String(frame.payload).slice(0, 160)}`),
        );
        socket.on('socketerror', (error) => socketLog.push(`error ${error}`));
        socket.on('close', () => socketLog.push('close'));
      });
      await walk(page, [`/en/match/${SCHEDULED_MATCH}`]);
      await page.getByTestId(`open-thread-${slug}`).click();
      await expect(page).toHaveURL(/\/en\/messages\/[0-9a-f-]{36}$/);
      const live = page.getByTestId('conversation-live');
      await live.waitFor();
      await page
        .waitForFunction(
          () =>
            document
              .querySelector('[data-testid="conversation-live"]')
              ?.getAttribute('data-state') === 'live',
          undefined,
          { timeout: 15_000 },
        )
        .catch(async () => {
          throw new Error(
            `the chat socket is ${await live.getAttribute('data-state')}: ${JSON.stringify(socketLog)}; refused: ${JSON.stringify(await refused())}`,
          );
        });
      await page.getByTestId('composer').getByLabel('Your message').fill('Under the policy.');
      await page.getByTestId('composer-send').click();
      await expect(
        page.getByTestId('message').filter({ hasText: 'Under the policy.' }),
      ).toBeVisible();
      await walk(page, ['/en/messages', '/fa/messages']);
      expect(await refused()).toEqual([]);
    });
  });
});
