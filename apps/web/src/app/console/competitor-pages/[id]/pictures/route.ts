import { COMPETITOR_PICTURE_MAX_BYTES } from '@fmip/contracts/console';
import { consoleMe, consoleRaw } from '@/lib/console-api';
import { PICTURE_ID, isConsoleUpload } from '../../../request-images/picture-route';

/**
 * A picture somebody took of a competitor's page (T-2376, D-620), from the
 * console's own page to the API's `POST /console/competitor-pages/:id/pictures`,
 * as a request's picture goes (`request-images/[requestId]/route.ts`): the
 * page's own header and origin are checked, the size, and who is signed in,
 * all before the body is read; the API checks everything again.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  if (!PICTURE_ID.test(id)) return answer(404, 'No such thing here.');
  if (!isConsoleUpload(request.headers)) return answer(403, 'This upload is not from the console.');
  const stated = Number(request.headers.get('content-length') ?? NaN);
  if (!Number.isFinite(stated) || stated > COMPETITOR_PICTURE_MAX_BYTES)
    return answer(413, 'A picture is at most 8 MB.');
  const me = await consoleMe();
  if (!me.ok) return answer(me.status === 401 ? 401 : 503, '');
  const body = await request.arrayBuffer();
  if (body.byteLength > COMPETITOR_PICTURE_MAX_BYTES)
    return answer(413, 'A picture is at most 8 MB.');
  const sent = new URL(request.url).searchParams;
  const query = new URLSearchParams();
  for (const name of ['device', 'seen_on', 'note']) query.set(name, sent.get(name) ?? '');
  const upstream = await consoleRaw(`competitor-pages/${id}/pictures?${query.toString()}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', accept: 'application/json' },
    body,
    signal: request.signal,
  });
  if (upstream === null) return answer(503, '');
  return new Response(await upstream.text(), {
    status: upstream.status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

function answer(status: number, message: string): Response {
  return Response.json(
    { error: status === 404 ? 'not_found' : 'validation', message },
    { status, headers: { 'cache-control': 'no-store' } },
  );
}
