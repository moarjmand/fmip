const API_BASE_URL = process.env.API_BASE_URL ?? 'http://127.0.0.1:3001';

/** The two files a clip has; anything else is not an address here. */
const FILES = ['video.mp4', 'poster.png'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the API says about the bytes that the fetcher needs too. */
const PASSED = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'x-content-type-options',
] as const;

const NOT_FOUND = (): Response =>
  new Response(null, {
    status: 404,
    headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });

/**
 * A social post's clip on the site's own origin (T-1942, D-454 point 10):
 * `/social-videos/<id>/video.mp4` and `/poster.png`. The publisher has no
 * upload: it fetches a public address, so this handler asks the API's route
 * of the same path over the internal network and passes the bytes through,
 * with the `Range` it was asked for. The API decides whether the clip is
 * public (from its post's approval until the file is deleted); here nothing
 * is decided and nothing is kept: `no-store`, so no clip is cached at the
 * edge, and never indexed.
 */
async function pass(
  request: Request,
  { params }: { params: Promise<{ id: string; file: string }> },
): Promise<Response> {
  const { id, file } = await params;
  if (!UUID.test(id) || !(FILES as readonly string[]).includes(file)) return NOT_FOUND();
  const headers: Record<string, string> = {};
  const range = request.headers.get('range');
  if (range !== null) headers['range'] = range;

  let upstream: Response;
  try {
    upstream = await fetch(`${API_BASE_URL}/social-videos/${id.toLowerCase()}/${file}`, {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
      cache: 'no-store',
      signal: request.signal,
    });
  } catch {
    return new Response(null, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
  if (upstream.status === 404) return NOT_FOUND();
  if (upstream.status !== 200 && upstream.status !== 206 && upstream.status !== 416) {
    return new Response(null, { status: 502, headers: { 'cache-control': 'no-store' } });
  }
  const out = new Headers({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
  for (const name of PASSED) {
    const value = upstream.headers.get(name);
    if (value !== null) out.set(name, value);
  }
  return new Response(request.method === 'HEAD' || upstream.status === 416 ? null : upstream.body, {
    status: upstream.status,
    headers: out,
  });
}

export const GET = pass;
export const HEAD = pass;
