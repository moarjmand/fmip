import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONSOLE_HEADERS, consoleContentPolicy, consoleNonce } from '@/lib/console-headers';

vi.mock('@/lib/api', () => ({
  fetchHeldLocales: async () => ({ ok: true, data: { held: [] } }),
}));
const { config, proxy } = await import('./proxy');

/**
 * The proxy's console rules (T-1881): every console answer, under its own
 * host and under the site's path, carries the frame, cache, referrer and
 * index headers and the enforced content policy with a nonce; a site page
 * carries none of them; and no path under `/console`, with a file extension
 * or without, is served on the site's host.
 */

const SITE = 'traveltohormuz.ir';
const CONSOLE = 'agents.traveltohormuz.ir';

const ask = (host: string, path: string, headers: Record<string, string> = {}) =>
  proxy(new NextRequest(`https://${host}${path}`, { headers: { host, ...headers } }));

/** The nonce a policy names in `script-src`. */
const nonceOf = (policy: string | null): string =>
  /script-src [^;]*'nonce-([^']+)'/.exec(policy ?? '')?.[1] ?? '';

/** Whether Next hands a path to the proxy: any of the matcher's entries, whole. */
const matched = (path: string): boolean =>
  config.matcher.some((source) => new RegExp(`^${source}$`).test(path));

beforeEach(() => {
  vi.stubEnv('CONSOLE_HOST', CONSOLE);
  vi.stubEnv('CONSOLE_PATH', '/agents');
  vi.stubEnv('NODE_ENV', 'production');
});
afterEach(() => vi.unstubAllEnvs());

describe('the console content policy', () => {
  it('names only what the console loads, and no inline or evaluated script', () => {
    expect(consoleContentPolicy('N0nce')).toBe(
      "default-src 'self'; script-src 'self' 'nonce-N0nce' 'strict-dynamic'; " +
        "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; " +
        "connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-src 'none'; " +
        "form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
    );
    const scripts = /script-src ([^;]*)/.exec(consoleContentPolicy('N0nce'))![1]!;
    expect(scripts).not.toContain('unsafe-inline');
    expect(scripts).not.toContain('unsafe-eval');
    expect(consoleContentPolicy('N0nce')).not.toMatch(/https?:|\*/);
  });

  it('allows evaluation only under the development server', () => {
    const development = consoleContentPolicy('N0nce', true);
    expect(development).toContain(
      "script-src 'self' 'nonce-N0nce' 'strict-dynamic' 'unsafe-eval';",
    );
    expect(development.replace(" 'unsafe-eval'", '')).toBe(consoleContentPolicy('N0nce'));
  });

  it('makes a nonce of 128 random bits, new each time', () => {
    const seen = new Set(Array.from({ length: 200 }, consoleNonce));
    expect(seen.size).toBe(200);
    for (const nonce of seen) expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });
});

describe('a console answer', () => {
  const forms: Array<[string, string, string, string, string]> = [
    ['under the path on the site’s host', SITE, '/agents/login', '/console/login', '/agents'],
    ['under the path itself', SITE, '/agents', '/console', '/agents'],
    ['on the console’s own host', CONSOLE, '/login', '/console/login', ''],
    ['on the console’s host, a dotted path', CONSOLE, '/console/a.md', '/console/a.md', ''],
  ];

  it.each(forms)('%s is never framed, kept, indexed or a referrer', async (_n, host, path) => {
    const response = await ask(host, path);
    for (const [name, value] of Object.entries(CONSOLE_HEADERS))
      expect(response.headers.get(name), name).toBe(value);
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
  });

  it.each(forms)('%s carries the enforced policy, its nonce handed to Next', async (...form) => {
    const [, host, path, rewritten, base] = form;
    const response = await ask(host, path, {
      // What a browser sends under these names is never passed on.
      'content-security-policy': "script-src 'nonce-chosen-by-the-client'",
      'x-fmip-console-base': '/elsewhere',
    });
    const policy = response.headers.get('Content-Security-Policy');
    expect(policy).toBe(consoleContentPolicy(nonceOf(policy)));
    expect(nonceOf(policy)).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(response.headers.has('Content-Security-Policy-Report-Only')).toBe(false);
    // `NextResponse.rewrite` names the route and the request headers it overrides.
    expect(new URL(response.headers.get('x-middleware-rewrite')!).pathname).toBe(rewritten);
    expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(policy);
    expect(response.headers.get('x-middleware-request-x-fmip-console-base')).toBe(base);
  });

  it.each([
    [SITE, '/agents/request-images/1/2'],
    [CONSOLE, '/request-images/1'],
    [CONSOLE, '/competitor-pictures/1'],
    [SITE, '/agents/competitor-pages/1/pictures'],
  ])('keeps a picture’s own policy on %s%s: nothing loads or runs', async (host, path) => {
    const response = await ask(host, path);
    expect(response.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; sandbox; frame-ancestors 'none'",
    );
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('has a nonce of its own on every request', async () => {
    const first = nonceOf(
      (await ask(SITE, '/agents/board')).headers.get('Content-Security-Policy'),
    );
    const second = nonceOf(
      (await ask(SITE, '/agents/board')).headers.get('Content-Security-Policy'),
    );
    expect(first).not.toBe('');
    expect(second).not.toBe(first);
  });
});

describe('the console’s routes on the site’s host', () => {
  it.each([
    '/console',
    '/console/login',
    '/console/agents/security.md',
    '/console/request-images/a.png',
    '/console/reminders-worker.js',
    // Next's other addresses of the same routes: their payload, their segments.
    '/console.rsc',
    '/console/login.rsc',
    '/console.segments/_tree.segment.rsc',
    '/console.txt',
  ])('%s is a 404 that is never framed, kept or indexed', async (path) => {
    expect(matched(path)).toBe(true);
    const response = await ask(SITE, path, { 'x-fmip-console-base': '/agents' });
    expect(response.status).toBe(404);
    expect(response.headers.has('x-middleware-rewrite')).toBe(false);
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('Content-Security-Policy')).toBe("frame-ancestors 'none'");
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
  });

  it('is a 404 with no console configured at all', async () => {
    vi.stubEnv('CONSOLE_HOST', '');
    vi.stubEnv('CONSOLE_PATH', '');
    expect((await ask(SITE, '/console/agents/security.md')).status).toBe(404);
    expect((await ask(SITE, '/agents/login')).headers.has('Content-Security-Policy')).toBe(false);
  });
});

describe('a post’s clip (T-2205)', () => {
  const file = '/social-video/0b6f0a53-6a51-4a5e-9d0c-1d2f7f1f7a11/video.mp4';

  it.each([
    [CONSOLE, file],
    [CONSOLE, file.replace('video.mp4', 'poster.png')],
    [SITE, `/agents${file}`],
  ])('is the console’s file on %s%s', async (host, path) => {
    expect(matched(path)).toBe(true);
    const response = await ask(host, path);
    expect(new URL(response.headers.get('x-middleware-rewrite')!).pathname).toBe(
      `/console${path.replace(/^\/agents/, '')}`,
    );
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('is left to Next’s 404 on the site’s host, and never redirected', async () => {
    const response = await ask(SITE, file);
    expect(response.headers.has('x-middleware-rewrite')).toBe(false);
    expect(response.headers.has('location')).toBe(false);
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('leaves the public card and the approved clips’ route as they were', () => {
    expect(matched('/social-card/a/card.png')).toBe(false);
    expect(matched('/social-videos/a/video.mp4')).toBe(false);
  });
});

describe('the matcher', () => {
  it('hands the proxy every path under /console, with an extension or without', () => {
    for (const path of [
      '/console',
      '/console/',
      '/console/board',
      '/console/a/b.c/d.e',
      '/console.rsc',
      '/console.segments/_tree.segment.rsc',
    ])
      expect(matched(path), path).toBe(true);
  });

  it('still leaves the site’s files, assets, API routes and health to Next', () => {
    for (const path of ['/en/scores', '/', '/agents', '/agents/login', '/consoles'])
      expect(matched(path), path).toBe(true);
    for (const path of [
      '/_next/static/chunks/a.js',
      '/api/live/stream',
      '/health',
      '/favicon.ico',
      '/icons/icon-192.png',
      '/sw.js',
      '/consoles/a.md',
      '/en/console/a.md',
    ])
      expect(matched(path), path).toBe(false);
  });
});

describe('a site page', () => {
  it.each(['/en/scores', '/fa', '/en/console'])('%s gets none of the console’s', async (path) => {
    const response = await ask(SITE, path);
    expect(response.status).toBe(200);
    expect(response.headers.has('Content-Security-Policy')).toBe(false);
    expect(response.headers.has('x-middleware-request-content-security-policy')).toBe(false);
    expect(response.headers.has('X-Frame-Options')).toBe(false);
    expect(response.headers.has('Referrer-Policy')).toBe(false);
    expect(response.headers.has('Cache-Control')).toBe(false);
  });

  it('is redirected to its language without them either', async () => {
    const response = await ask(SITE, '/scores');
    expect(response.status).toBe(307);
    expect(response.headers.has('Content-Security-Policy')).toBe(false);
    expect(response.headers.has('X-Frame-Options')).toBe(false);
  });
});

describe('the edge (deploy/Caddyfile)', () => {
  const root = join(__dirname, '..', '..', '..');
  const caddyfile = readFileSync(join(root, 'deploy', 'Caddyfile'), 'utf8');
  const compose = readFileSync(join(root, 'deploy', 'docker-compose.prod.yml'), 'utf8');
  /** A `header` block's lines, from its opening line to its closing brace. */
  const block = (opening: string, from = 0): string => {
    const start = caddyfile.indexOf(opening, from);
    expect(start, opening).toBeGreaterThan(-1);
    return caddyfile.slice(start, caddyfile.indexOf('\n\t}', start) + 1);
  };
  const strict = [
    'X-Frame-Options "DENY"',
    'Referrer-Policy "no-referrer"',
    'X-Robots-Tag "noindex, nofollow"',
    // `no-transform` only here (T-2205): Next would stop compressing for it.
    'Cache-Control "private, no-store, no-transform"',
    `+Content-Security-Policy "frame-ancestors 'none'"`,
    'defer',
  ];

  it('gives the path the console may be served under the console’s headers', () => {
    // D-341 ended (T-2196): the compose default is empty, and `/agents` in
    // .env is the way back, still under the console's headers at the edge.
    expect(compose).toMatch(/^\s+CONSOLE_PATH: \$\{CONSOLE_PATH-\}$/m);
    expect(compose).toMatch(
      /^\s+CONSOLE_URL: \$\{CONSOLE_URL:-https:\/\/agents\.\$\{SITE_HOST\}\}$/m,
    );
    const path = '/agents';
    expect(caddyfile).toContain(
      `\t@console path ${path} ${path}/* /console /console/* /console.*\n`,
    );
    const headers = block('\theader @console {');
    for (const line of strict) expect(headers, line).toContain(`\t\t${line}\n`);
  });

  it('gives the console’s own host the same', () => {
    const site = caddyfile.indexOf('{$CONSOLE_HOST:console.invalid} {');
    expect(site).toBeGreaterThan(-1);
    const headers = block('\theader {', site);
    for (const line of strict) expect(headers, line).toContain(`\t\t${line}\n`);
  });

  it('answers 404 for the console’s routes on the site’s host, and leaves the site’s policy alone', () => {
    expect(caddyfile).toContain(
      '\t@console_routes path /console /console/* /console.*\n\thandle @console_routes {\n\t\trespond "Not found" 404\n\t}',
    );
    const general = block('\theader {');
    expect(general).toContain('X-Frame-Options "SAMEORIGIN"');
    expect(general).toContain("Content-Security-Policy-Report-Only \"default-src 'self';");
    expect(general).not.toContain('\t\tContent-Security-Policy "');
  });

  it('holds the heavy public pages to 24 open requests with a bounded wait, and only them (T-2066, T-2121, D-504)', () => {
    const heavy = caddyfile.indexOf(
      '@heavy_pages path_regexp heavy_pages ^/[a-z]{2}/(player|team|match|competition)/',
    );
    expect(heavy).toBeGreaterThan(-1);
    const handled = caddyfile.slice(
      caddyfile.indexOf('handle @heavy_pages {', heavy),
      caddyfile.indexOf('\n\t}\n', heavy),
    );
    // To the loopback hop, whose address no other block uses: Caddy counts open
    // requests per dial address across the whole config, so the catch-all's
    // streams to the web must not count against the 24.
    expect(handled).toContain('reverse_proxy 127.0.0.1:8081 {');
    expect(handled).toContain('unhealthy_request_count 24');
    expect(handled).toContain('lb_try_duration 4s');
    // Before the catch-all, so the pages take this block; the catch-all keeps no limit.
    const catchAll = caddyfile.indexOf('\thandle {\n\t\treverse_proxy {', heavy);
    expect(catchAll).toBeGreaterThan(heavy);
    const unlimited = caddyfile.slice(catchAll, caddyfile.indexOf('\n\t}\n', catchAll));
    expect(unlimited).not.toContain('unhealthy_request_count');
    expect(unlimited).not.toContain('max_conns_per_host');
    // The streams are under /api/*, which the pattern can never match.
    expect(/^\/[a-z]{2}\/(player|team|match|competition)\//.test('/api/live/scores')).toBe(false);
  });

  it('reaches the web from the heavy pages’ hop on loopback only, keeping the reader’s forwarded headers', () => {
    const hop = caddyfile.slice(caddyfile.indexOf('\nhttp://:8081 {'));
    expect(hop).toContain('\n\tbind 127.0.0.1\n');
    expect(hop).toContain('name web');
    expect(hop).toContain('lb_try_duration 10s');
    expect(caddyfile).toContain(
      '\tservers 127.0.0.1:8081 {\n\t\ttrusted_proxies static 127.0.0.1/32\n\t}',
    );
    // Only 80 and 443 are published; the hop is never an address outside the container.
    expect(compose).not.toContain('8081');
  });

  it('answers Caddy’s own 503 with a short bilingual busy page, never cached (T-2121)', () => {
    const start = caddyfile.indexOf('\thandle_errors 503 {');
    expect(start).toBeGreaterThan(-1);
    const errors = caddyfile.slice(start, caddyfile.indexOf('\n\t}\n', start));
    for (const line of [
      'Retry-After "10"',
      'Cache-Control "no-store"',
      'Content-Type "text/html; charset=utf-8"',
      'X-Content-Type-Options "nosniff"',
    ])
      expect(errors, line).toContain(`\t\t\t${line}\n`);
    expect(errors).toContain('` 503');
    expect(errors).toContain('<section lang="en" dir="ltr">');
    expect(errors).toContain('<section lang="fa" dir="rtl">');
    // Logical properties only (rule 7).
    expect(errors).not.toMatch(
      /(margin|padding|border)-(left|right)|text-align:\s*(left|right)|float:/,
    );
    // No placeholder Caddy would replace inside the page.
    expect(errors.slice(errors.indexOf('`'))).not.toMatch(/\{[a-z_.]+\}/);
  });
});
