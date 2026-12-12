import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

/**
 * The content security policy against our own pages (T-2105,
 * sec-2026-11-02-01). Production sends the policy from Caddy as report-only
 * (D-332) and nothing collects the reports, so the "clean week" D-332 asks for
 * before enforcing it could not be measured. Here every page is served with
 * exactly the Caddyfile's policy and the browser's own violation events are
 * gathered: one violation fails the run, so every CI run is a measured clean
 * pass, and a change that would break under the enforced policy is named
 * before it ships. Readers' browser extensions are not ours and not seen.
 */

const CADDYFILE = join(__dirname, '..', '..', '..', '..', 'deploy', 'Caddyfile');

function caddyPolicy(): string {
  const match = /Content-Security-Policy(?:-Report-Only)?\s+"([^"]+)"/.exec(
    readFileSync(CADDYFILE, 'utf8'),
  );
  if (match?.[1] === undefined)
    throw new Error('no Content-Security-Policy line in deploy/Caddyfile');
  return match[1];
}

const POLICY = caddyPolicy();

const PAGES = [
  '/en',
  '/fa',
  '/en/scores',
  '/fa/scores',
  '/en/leaderboard',
  '/en/model-accuracy',
  '/en/search?q=real',
  '/en/login',
  '/en/register',
  '/en/rules',
  '/en/about',
  '/en/news',
  '/en/highlights',
  '/en/match/00000000-0000-4000-8000-000000000901',
  '/en/competition/00000000-0000-4000-8000-000000000201',
  '/en/team/00000000-0000-4000-8000-000000000601',
  '/en/player/00000000-0000-4000-8000-000000000701',
  '/en/welcome',
];

test.describe('the content security policy (T-2105)', () => {
  test('is read from the Caddyfile and names a default source', () => {
    expect(POLICY).toContain("default-src 'self'");
    expect(POLICY).toContain("object-src 'none'");
  });

  for (const path of PAGES) {
    test(`${path} raises no violation under it`, async ({ page }) => {
      // The document only: every response the page asks for keeps its own headers.
      await page.route('**/*', async (route) => {
        if (route.request().resourceType() !== 'document') return route.continue();
        const response = await route.fetch();
        return route.fulfill({
          response,
          headers: { ...response.headers(), 'content-security-policy': POLICY },
        });
      });
      await page.addInitScript(() => {
        const seen: string[] = [];
        (window as unknown as { __cspViolations: string[] }).__cspViolations = seen;
        document.addEventListener('securitypolicyviolation', (event) => {
          seen.push(`${event.effectiveDirective} ${event.blockedURI || '(inline)'}`);
        });
      });
      await page.goto(path, { waitUntil: 'networkidle' });
      const violations = await page.evaluate(
        () => (window as unknown as { __cspViolations: string[] }).__cspViolations,
      );
      expect(violations).toEqual([]);
    });
  }
});
