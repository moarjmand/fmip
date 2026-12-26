import { Logger } from '@nestjs/common';
import type { Transport, TransportInit, TransportResponse } from '@fmip/ingestion';
import { NEWS_USER_AGENT } from './robots';

/** The injection token for the transport the news job reads feeds through. */
export const NEWS_TRANSPORT = Symbol('NEWS_TRANSPORT');

/** How long one feed may take before it is a `transport` failure rather than a wait. */
export const FEED_TIMEOUT_MS = 15_000;

/** How long to wait before asking once more after a cut connection (T-2280). */
export const RETRY_AFTER_MS = 1_000;

/**
 * The one place the news module reaches the network (T-142).
 *
 * The same `Transport` shape every adapter uses, so the reader in
 * `@fmip/ingestion` is tested with a scripted transport and run with this one.
 * It identifies itself by name in the user agent, because a publisher who
 * wants to refuse us must be able to say so in their robots.txt -- and because
 * a fetcher that hides behind a browser's string is the kind of fetcher D-061
 * exists to rule out. A body is always returned as text: a feed is XML, and
 * turning it into JSON on the way in would be the transport deciding what a
 * feed is.
 *
 * A connection that is cut is asked once more, a second later (T-2280): one
 * publisher's network drops the first request of an hour part-way ("terminated")
 * and answers the next. Only that: an HTTP answer of any status is an answer,
 * and a request that ran out its time is not worth the same wait again.
 */
export class FetchTransport implements Transport {
  private readonly log = new Logger('News');

  /** The same requests, none of them sent twice (`askedOnce`). */
  readonly single: Transport = { request: (url, init = {}) => this.once(url, init) };

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly retryAfterMs = RETRY_AFTER_MS,
  ) {}

  async request(url: string, init: TransportInit = {}): Promise<TransportResponse> {
    try {
      return await this.once(url, init);
    } catch (error: unknown) {
      if (!isCut(error) || (init.method ?? 'GET') !== 'GET') throw error;
      // The host alone: an address may carry a key.
      this.log.warn(`asked again after a cut connection: ${new URL(url).host}`, {
        event: 'news.asked_again',
        host: new URL(url).host,
        error: error instanceof Error ? error.message : String(error),
      });
      await new Promise((resolve) => setTimeout(resolve, this.retryAfterMs));
      return this.once(url, init);
    }
  }

  private async once(url: string, init: TransportInit): Promise<TransportResponse> {
    const response = await this.fetchImpl(url, {
      method: init.method ?? 'GET',
      headers: { 'user-agent': `${NEWS_USER_AGENT}/1.0`, ...init.headers },
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
      redirect: 'follow',
    });
    return {
      status: response.status,
      body: await response.text(),
      receivedAt: new Date().toISOString(),
    };
  }
}

/**
 * `fetch` throws a `TypeError` for a connection that failed ("fetch failed")
 * or was cut while the body came ("terminated"); its own time limit is a
 * `TimeoutError`. A redirect loop or a refused address is a `TypeError` too
 * and is asked twice for nothing; the hourly run can bear that.
 */
function isCut(error: unknown): boolean {
  return error instanceof TypeError;
}

/**
 * The transport for a source that counts our requests: GNews' daily budget is
 * counted from the stored runs, one request each, so a second request inside
 * a run would go uncounted. A test's own transport is returned as it is.
 */
export function askedOnce(transport: Transport): Transport {
  return transport instanceof FetchTransport ? transport.single : transport;
}
