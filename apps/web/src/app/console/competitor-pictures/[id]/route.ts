import { consoleRaw } from '@/lib/console-api';
import { PASSED_HEADERS, PICTURE_ID } from '../../request-images/picture-route';

/**
 * A picture of a competitor's page (T-2376, D-620), or with `?size=thumb` its
 * thumbnail, for the console's page: asked of the API with the console's
 * cookie and streamed through with its headers (`private, no-store`, the
 * sandbox policy). It has no public address, and no copy of it is kept.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  const none = (status: number): Response =>
    new Response(null, { status, headers: { 'cache-control': 'no-store' } });
  if (!PICTURE_ID.test(id)) return none(404);
  const thumb = new URL(request.url).searchParams.get('size') === 'thumb';
  const upstream = await consoleRaw(`competitor-pictures/${id}/${thumb ? 'thumb' : 'file'}`, {
    signal: request.signal,
  });
  if (upstream === null) return none(503);
  if (upstream.status !== 200)
    return none(upstream.status === 401 || upstream.status === 404 ? upstream.status : 502);
  const headers = new Headers();
  for (const name of PASSED_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(upstream.body, { status: 200, headers });
}
