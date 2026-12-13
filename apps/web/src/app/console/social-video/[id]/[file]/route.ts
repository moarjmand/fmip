import { consoleRaw } from '@/lib/console-api';

/** The two files a clip has; anything else is not an address here. */
const FILES = ['video.mp4', 'poster.png'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the API says about the bytes that the player needs too. */
const PASSED = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'x-content-type-options',
] as const;

const PRIVATE = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' } as const;

/**
 * A social post's clip for the console's «شبکه‌های اجتماعی» tab (T-1940,
 * D-454 point 9): asked of the API's `GET /console/social/videos/:id/...`
 * with the console's cookie and streamed through with the `Range` the player
 * sent. Without a console session the API answers 401 and so does this; a
 * clip has no public address until its post is approved (T-1942). Nothing is
 * kept: `private, no-store`.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; file: string }> },
): Promise<Response> {
  const { id, file } = await params;
  if (!UUID.test(id) || !(FILES as readonly string[]).includes(file)) {
    return new Response(null, { status: 404, headers: PRIVATE });
  }
  const range = request.headers.get('range');
  const upstream = await consoleRaw(`social/videos/${id.toLowerCase()}/${file}`, {
    headers: range === null ? {} : { range },
    signal: request.signal,
  });
  if (upstream === null) return new Response(null, { status: 503, headers: PRIVATE });
  if (upstream.status !== 200 && upstream.status !== 206 && upstream.status !== 416) {
    return new Response(null, {
      status: upstream.status === 401 || upstream.status === 404 ? upstream.status : 502,
      headers: PRIVATE,
    });
  }
  const headers = new Headers(PRIVATE);
  for (const name of PASSED) {
    const value = upstream.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(upstream.status === 416 ? null : upstream.body, {
    status: upstream.status,
    headers,
  });
}
