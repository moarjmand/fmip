import { describe, expect, it, vi } from 'vitest';
import { FetchTransport, askedOnce } from './news-transport';

/** One more request after a cut connection, and after nothing else (T-2280). */

const FEED = 'https://publisher.example/rss';

/** A response whose body breaks part-way, as undici reports it. */
function cutBody(): Response {
  const response = new Response('<rss>');
  vi.spyOn(response, 'text').mockRejectedValue(new TypeError('terminated'));
  return response;
}

function transport(...answers: (Response | Error)[]) {
  const fetchImpl = vi.fn(async () => {
    const next = answers.shift();
    if (next === undefined) throw new Error('asked more often than expected');
    if (next instanceof Error) throw next;
    return next;
  });
  return { fetchImpl, transport: new FetchTransport(fetchImpl as unknown as typeof fetch, 0) };
}

describe('the news transport', () => {
  it('asks once more when the connection is cut part-way', async () => {
    const { fetchImpl, transport: t } = transport(cutBody(), new Response('<rss></rss>'));
    await expect(t.request(FEED)).resolves.toMatchObject({ status: 200, body: '<rss></rss>' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('asks once more when the connection never opened', async () => {
    const { fetchImpl, transport: t } = transport(
      new TypeError('fetch failed'),
      new Response('<rss></rss>'),
    );
    await expect(t.request(FEED)).resolves.toMatchObject({ status: 200 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('fails with the second cut: it never asks a third time', async () => {
    const { fetchImpl, transport: t } = transport(cutBody(), cutBody());
    await expect(t.request(FEED)).rejects.toThrow('terminated');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('asks a source that counts our requests once, cut or not (GNews)', async () => {
    const { fetchImpl, transport: t } = transport(cutBody(), new Response('[]'));
    await expect(askedOnce(t).request(FEED)).rejects.toThrow('terminated');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const scripted = { request: vi.fn() };
    expect(askedOnce(scripted)).toBe(scripted);
  });

  it('does not ask again after its time ran out, or after an answer of any status', async () => {
    const late = transport(new DOMException('The operation was aborted', 'TimeoutError'));
    await expect(late.transport.request(FEED)).rejects.toThrow('aborted');
    expect(late.fetchImpl).toHaveBeenCalledTimes(1);

    const busy = transport(new Response('busy', { status: 503 }));
    await expect(busy.transport.request(FEED)).resolves.toMatchObject({ status: 503 });
    expect(busy.fetchImpl).toHaveBeenCalledTimes(1);
  });
});
