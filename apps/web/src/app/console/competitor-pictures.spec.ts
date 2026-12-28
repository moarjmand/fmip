import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COMPETITOR_PICTURE_MAX_BYTES } from '@fmip/contracts/console';

/**
 * A competitor's picture on its way through the console (T-2376, D-620): only
 * the console's own page can send one, its size is known before it is read,
 * and what comes back is passed with the API's own headers and nothing else.
 */

const api = vi.hoisted(() => ({
  asked: [] as { path: string; init?: RequestInit }[],
  answer: null as Response | null,
  signedIn: true,
}));
vi.mock('@/lib/console-api', () => ({
  consoleMe: () => Promise.resolve(api.signedIn ? { ok: true } : { ok: false, status: 401 }),
  consoleRaw: (path: string, init?: RequestInit) => {
    api.asked.push({ path, ...(init === undefined ? {} : { init }) });
    return Promise.resolve(api.answer);
  },
}));

const ID = '00000000-0000-4000-8000-000000000020';
const HOST = 'agents.example.test';

async function send(
  headers: Record<string, string> = {},
  id = ID,
  body = new Uint8Array([1, 2, 3]),
): Promise<Response> {
  const { POST } = await import('./competitor-pages/[id]/pictures/route');
  const request = new Request(
    `https://${HOST}/competitor-pages/${id}/pictures?device=phone&seen_on=2026-12-27&note=%D8%A8&x=1`,
    {
      method: 'POST',
      body,
      headers: {
        host: HOST,
        origin: `https://${HOST}`,
        'content-type': 'application/octet-stream',
        'content-length': String(body.byteLength),
        ...headers,
      },
    },
  );
  return POST(request, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  api.asked = [];
  api.signedIn = true;
  api.answer = Response.json({ id: ID }, { status: 201 });
});

describe('sending a picture', () => {
  it('passes the bytes with the three words the API takes, and no other', async () => {
    const { UPLOAD_HEADER } = await import('./request-images/picture-route');
    const answer = await send({ [UPLOAD_HEADER]: '1' });
    expect(answer.status).toBe(201);
    expect(api.asked[0]!.path).toBe(
      `competitor-pages/${ID}/pictures?device=phone&seen_on=2026-12-27&note=%D8%A8`,
    );
    expect(answer.headers.get('cache-control')).toBe('no-store');
  });

  it('refuses another site, an odd id and a picture too large before asking the API', async () => {
    const { UPLOAD_HEADER } = await import('./request-images/picture-route');
    const ours = { [UPLOAD_HEADER]: '1' };
    expect((await send({ ...ours, origin: 'https://elsewhere.test' })).status).toBe(403);
    expect((await send({ ...ours, [UPLOAD_HEADER]: '' })).status).toBe(403);
    expect((await send(ours, 'not-an-id')).status).toBe(404);
    const heavy = { ...ours, 'content-length': String(COMPETITOR_PICTURE_MAX_BYTES + 1) };
    expect((await send(heavy)).status).toBe(413);
    api.signedIn = false;
    expect((await send(ours)).status).toBe(401);
    expect(api.asked).toEqual([]);
  });

  it('says the API did not answer', async () => {
    const { UPLOAD_HEADER } = await import('./request-images/picture-route');
    api.answer = null;
    expect((await send({ [UPLOAD_HEADER]: '1' })).status).toBe(503);
  });
});

describe('showing a picture', () => {
  async function show(query = '', id = ID): Promise<Response> {
    const { GET } = await import('./competitor-pictures/[id]/route');
    return GET(new Request(`https://${HOST}/competitor-pictures/${id}${query}`), {
      params: Promise.resolve({ id }),
    });
  }

  it('asks for the picture or its thumbnail, and passes the API’s privacy on', async () => {
    api.answer = new Response('x', {
      headers: {
        'content-type': 'image/webp',
        'cache-control': 'private, no-store',
        'content-security-policy': "default-src 'none'; sandbox",
        'set-cookie': 'a=b',
      },
    });
    const answer = await show('?size=thumb');
    expect(api.asked[0]!.path).toBe(`competitor-pictures/${ID}/thumb`);
    expect(answer.headers.get('cache-control')).toBe('private, no-store');
    expect(answer.headers.get('content-security-policy')).toContain('sandbox');
    expect(answer.headers.get('set-cookie')).toBeNull();
    await show();
    expect(api.asked[1]!.path).toBe(`competitor-pictures/${ID}/file`);
  });

  it('passes a refusal without its words, and never asks for an odd id', async () => {
    api.answer = Response.json({ message: 'inside' }, { status: 401 });
    const answer = await show();
    expect([answer.status, await answer.text()]).toEqual([401, '']);
    api.answer = new Response(null, { status: 500 });
    expect((await show()).status).toBe(502);
    api.asked = [];
    expect((await show('', '..')).status).toBe(404);
    expect(api.asked).toEqual([]);
  });
});
