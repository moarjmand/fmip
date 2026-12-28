import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONSOLE_BASE_HEADER } from './console-host';

/** The console's cookie in the browser: one only the console's own host can set (T-2418). */
const world = vi.hoisted(() => ({
  base: '',
  jar: {} as Record<string, string>,
  set: [] as Record<string, unknown>[],
}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(world.base === '' ? {} : { [CONSOLE_BASE_HEADER]: world.base }),
  cookies: async () => ({
    get: (name: string) => (name in world.jar ? { name, value: world.jar[name] } : undefined),
    set: (cookie: Record<string, unknown>) => world.set.push(cookie),
  }),
}));
const { applyConsoleCookie, consoleCall } = await import('./console-api');

const SIGNED_IN = 'fmip_console=abc%2Dd; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200; Secure';
const SIGNED_OUT = 'fmip_console=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Secure';
const sent = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({}));
const cookieSent = () => new Headers(sent.mock.lastCall?.[1]?.headers).get('cookie');

beforeEach(() => {
  Object.assign(world, { base: '', jar: {}, set: [] });
  vi.stubGlobal('fetch', sent);
  vi.stubEnv('NODE_ENV', 'production');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('on its own host', () => {
  it('keeps the session under a name the parent domain cannot set', async () => {
    await applyConsoleCookie(SIGNED_IN);
    expect(world.set).toEqual([
      {
        name: '__Host-fmip_console',
        value: 'abc-d',
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'strict',
        maxAge: 43200,
      },
    ]);
  });

  it('ends it with the same marks, or the browser would keep it', async () => {
    await applyConsoleCookie(SIGNED_OUT);
    expect(world.set).toEqual([
      expect.objectContaining({
        name: '__Host-fmip_console',
        value: '',
        path: '/',
        secure: true,
        maxAge: 0,
      }),
    ]);
  });

  it('sends the API its own, under the API’s name, and never a planted one', async () => {
    world.jar = { fmip_console: 'planted', '__Host-fmip_console': 'mine' };
    await consoleCall('me');
    expect(cookieSent()).toBe('fmip_console=mine');
    world.jar = { fmip_console: 'planted' };
    await consoleCall('me');
    expect(cookieSent()).toBeNull();
  });
});

describe('where that name cannot be', () => {
  it('is the plain one under a path of the site’s host', async () => {
    world.base = '/agents';
    await applyConsoleCookie(SIGNED_IN);
    expect(world.set[0]).toMatchObject({ name: 'fmip_console', path: '/agents', secure: true });
    world.jar = { fmip_console: 'mine' };
    await consoleCall('me');
    expect(cookieSent()).toBe('fmip_console=mine');
  });

  it('and over plain HTTP, on a developer’s computer', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    await applyConsoleCookie(SIGNED_IN);
    expect(world.set[0]).toMatchObject({ name: 'fmip_console', path: '/', secure: false });
  });
});
