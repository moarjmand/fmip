/**
 * The stream proxies' answer when the API did not open a stream (T-2045,
 * D-494): its status and body as they are, and its `Retry-After` when it gave
 * one -- a 503 `stream_full` at the ceiling says when to ask again. The page's
 * EventSource gives up on any such answer and falls back to the minute poll
 * (`openLiveSource`).
 */
export async function refusal(upstream: Response): Promise<Response> {
  const headers: Record<string, string> = {
    'content-type': upstream.headers.get('content-type') ?? 'application/json',
    'cache-control': 'no-store',
  };
  const retryAfter = upstream.headers.get('retry-after');
  if (retryAfter !== null) headers['retry-after'] = retryAfter;
  return new Response(await upstream.text(), { status: upstream.status, headers });
}

/** Whether the browser asked for one snapshot rather than a held stream (`poll=1`). */
export function asksPoll(requestUrl: string): boolean {
  return new URL(requestUrl).searchParams.get('poll') === '1';
}
