import { describe, expect, it } from 'vitest';
import { SOCIAL_READ_REFUSALS } from '@fmip/contracts/console';
import { type SocialPublication, SocialRefusal } from '../social-publisher.port';
import {
  BUFFER_ANSWER_MAX_BYTES,
  BUFFER_DEFAULT_PAUSE_MS,
  BUFFER_MAX_PAUSE_MS,
  BufferClient,
  type StoredCredential,
  pauseOf,
} from './buffer-client';
import { BufferInsights, INSIGHTS_PAGE, INSIGHTS_REQUESTS_MAX } from './buffer-insights';
import { BufferPublisher } from './buffer-publisher';
import { SecretBox, credentialAad } from './secret-box';

/**
 * The readings against a stubbed Buffer (T-2330): no real call, no real key,
 * no real figure. What matters most is the second half: whatever a reading
 * meets, publishing goes on.
 */

const KEY = 'bf-canary-key-0a1b2c3d4e5f';
const ROW = '00000000-0000-4000-8000-0000000000ab';
const box = new SecretBox('a-session-secret-of-at-least-32-characters');
const NOW = Date.parse('2026-12-20T09:00:00Z');
const SINCE = new Date('2026-11-05T09:00:00Z');
const AS_OF = '2026-12-20T03:10:00.000Z';

const stored = (): StoredCredential => ({
  id: ROW,
  ...box.seal(KEY, credentialAad('buffer', ROW)),
});

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

interface Seen {
  operation: string;
  variables: { after?: unknown; first?: unknown; input?: Record<string, unknown> };
  redirect: string | undefined;
}

type Reply = (signal: AbortSignal) => Response | Promise<Response>;

const page = (nodes: unknown[], next: string | null = null): Response =>
  json({
    data: {
      posts: {
        edges: nodes.map((node) => ({ node })),
        pageInfo: { hasNextPage: next !== null, endCursor: next },
      },
    },
  });

const count = (type: string, value: unknown) => ({ type, value, unit: 'count' });

const node = (id: string, metrics: unknown, metricsUpdatedAt: string | null = AS_OF) => ({
  id,
  metrics,
  metricsUpdatedAt,
});

/** A request nobody answers: it ends when the client gives up. */
const hangs: Reply = (signal) =>
  new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true }),
  );
/** An answer whose headers come and whose body does not. */
const stalls =
  (status: number): Reply =>
  (signal) =>
    new Response(
      new ReadableStream({
        start: (body) =>
          signal.addEventListener('abort', () => body.error(signal.reason), { once: true }),
      }),
      { status },
    );

/** Buffer, answering by operation: the readings' replies in turn, publishing well unless told. */
function buffer(replies: { metrics?: Reply[]; organizations?: Reply; create?: Reply } = {}) {
  const seen: Seen[] = [];
  const metrics = [...(replies.metrics ?? [])];
  let now = NOW;
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { query: string; variables: Seen['variables'] };
    const operation = /(?:query|mutation)\s+(\w+)/.exec(body.query)?.[1] ?? '?';
    seen.push({ operation, variables: body.variables, redirect: init?.redirect });
    const signal = init!.signal!;
    switch (operation) {
      case 'FmipOrganizations':
        return (
          replies.organizations?.(signal) ??
          json({ data: { account: { organizations: [{ id: 'org-1' }] } } })
        );
      case 'FmipPostMetrics':
        return (metrics.length > 1 ? metrics.shift() : metrics[0])?.(signal) ?? page([]);
      case 'FmipChannels':
        return json({ data: { channels: [{ id: 'ch-x', service: 'twitter' }] } });
      default:
        return (
          replies.create?.(signal) ??
          json({ data: { createPost: { __typename: 'PostActionSuccess', post: { id: 'new' } } } })
        );
    }
  }) as typeof fetch;
  const credentials = { credential: async () => stored() };
  const client = new BufferClient(credentials, box, fetchImpl, {
    timeoutMs: 40,
    clock: () => now,
    sleep: async (ms) => {
      now += ms;
    },
  });
  return {
    seen,
    client,
    advance: (ms: number) => {
      now += ms;
    },
    insights: new BufferInsights(client),
    publisher: new BufferPublisher(credentials, box, fetchImpl, {
      client,
      timeoutMs: 40,
      postTimeoutMs: 40,
    }),
  };
}

const read = (b: ReturnType<typeof buffer>, refs = ['p1']) =>
  b.insights.read({ refs, since: SINCE });

const POST: SocialPublication = {
  network: 'x',
  text: 'Arsenal v Chelsea',
  medium: { kind: 'image', url: 'https://stadiomind.test/social-card/abc/card.png' },
};

describe('the counts of our posts, from Buffer', () => {
  it("reads them in our words and units, with the time they are of, and leaves a stranger's post out", async () => {
    const b = buffer({
      metrics: [
        () =>
          page([
            node('p1', [
              count('reach', 120),
              count('views', 180),
              count('reactions', 7),
              count('saves', 0),
              count('averageTimeWatched', 4.25),
              count('totalTimeWatched', 12.5),
              { type: 'engagementRate', value: 5.8, unit: 'percentage' },
            ]),
            node('made-by-hand', [count('reach', 9)]),
          ]),
      ],
    });
    const answer = await read(b);
    expect(answer).toEqual({
      ok: true,
      complete: true,
      dropped: 0,
      requests: 2,
      posts: new Map([
        [
          'p1',
          {
            state: 'read',
            asOf: new Date(AS_OF),
            figures: {
              reach: 120,
              views: 180,
              likes: 7,
              saves: 0,
              watch_avg_ms: 4_250,
              watch_total_ms: 750_000,
            },
          },
        ],
      ]),
    });
    expect(b.seen[1]!.variables).toEqual({
      first: INSIGHTS_PAGE,
      after: null,
      input: {
        organizationId: 'org-1',
        filter: { status: ['sent'], createdAt: { start: SINCE.toISOString() } },
        sort: [{ field: 'createdAt', direction: 'desc' }],
      },
    });
    expect(b.seen.every((s) => s.redirect === 'error')).toBe(true);
  });

  it('a metric the network does not offer stays absent; one we do not know, or that cannot be, is counted out', async () => {
    const b = buffer({
      metrics: [
        () =>
          page([
            node('p1', [
              count('reach', 10),
              count('shares', -1),
              count('comments', 1.5),
              count('clicks', '3'),
              { type: 'saves', value: 4, unit: 'percentage' },
              count('constructor', 5),
              count('somethingNew', 6),
              null,
              // Named twice: which of the two is true cannot be told.
              count('views', 900),
              count('views', 0),
            ]),
          ]),
      ],
    });
    const answer = await read(b);
    expect(answer).toMatchObject({ ok: true, dropped: 8 });
    if (answer.ok) {
      expect(answer.posts.get('p1')).toEqual({
        state: 'read',
        asOf: new Date(AS_OF),
        figures: { reach: 10 },
      });
    }
  });

  it('says a post with no counts yet, and one whose counts have no time that can be', async () => {
    const refs = ['new', 'empty', 'timeless', 'future', 'ancient'];
    const b = buffer({
      metrics: [
        () =>
          page([
            node('new', null, null),
            node('empty', []),
            node('timeless', [count('reach', 1)], null),
            node('future', [count('reach', 1)], '2026-12-20T12:00:00Z'),
            node('ancient', [count('reach', 1)], '2025-12-20T12:00:00Z'),
          ]),
      ],
    });
    const answer = await read(b, refs);
    expect(answer.ok && refs.map((r) => answer.posts.get(r)?.state)).toEqual([
      'none_yet',
      'none_yet',
      'undated',
      'undated',
      'undated',
    ]);
  });

  it('turns the pages until every post asked for is found, and says when it gave up', async () => {
    const found = buffer({
      metrics: [
        () => page([node('p1', [count('reach', 1)])], 'cursor-1'),
        () => page([node('p2', [count('reach', 2)])], 'cursor-2'),
      ],
    });
    const answer = await read(found, ['p1', 'p2']);
    expect(answer).toMatchObject({ ok: true, complete: true, requests: 3 });
    expect(found.seen.map((s) => s.variables.after)).toEqual([undefined, null, 'cursor-1']);

    let turned = 0;
    const endless = buffer({
      metrics: [() => page([node('other', null)], `cursor-${(turned += 1)}`)],
    });
    expect(await read(endless)).toMatchObject({
      ok: true,
      complete: false,
      requests: INSIGHTS_REQUESTS_MAX,
    });
  });

  it('asks no more than its share however many organizations Buffer lists, and each once', async () => {
    const list = (ids: string[]) => () =>
      json({ data: { account: { organizations: ids.map((id) => ({ id })) } } });
    const many = buffer({ organizations: list(Array.from({ length: 2000 }, (_, i) => `o${i}`)) });
    expect(await read(many)).toMatchObject({ complete: false, requests: INSIGHTS_REQUESTS_MAX });
    const same = buffer({ organizations: list(['o1', 'o1', 'o1']) });
    expect(await read(same)).toMatchObject({ complete: true, requests: 2 });
  });
});

/** Each way a reading can fail, and the one word it comes back as. */
const FAILURES: [string, Parameters<typeof buffer>[0], (typeof SOCIAL_READ_REFUSALS)[number]][] = [
  [
    'a key Buffer does not know',
    { organizations: () => json({ errors: [{ extensions: { code: 'UNAUTHORIZED' } }] }) },
    'rejected',
  ],
  ['a 401', { organizations: () => json({}, 401) }, 'rejected'],
  [
    'a key without the scope',
    {
      metrics: [
        () =>
          json({
            data: { posts: { edges: [{ node: node('p1', null, null) }], pageInfo: {} } },
            errors: [{ message: `no scope for ${KEY}`, extensions: { code: 'FORBIDDEN' } }],
          }),
      ],
    },
    'no_permission',
  ],
  // Not Buffer's word that the key may not: something on the way may have said it.
  [
    'a 403 that names no reason',
    { metrics: [() => new Response('<html>', { status: 403 })] },
    'refused',
  ],
  [
    'counts refused as UNAUTHORIZED right after the key was good',
    { metrics: [() => json({ errors: [{ extensions: { code: 'UNAUTHORIZED' } }] })] },
    'no_permission',
  ],
  ['a 500', { metrics: [() => json({}, 500)] }, 'refused'],
  [
    'a question Buffer does not understand',
    { metrics: [() => json({ errors: [{ extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }] })] },
    'refused',
  ],
  ['a page of HTML', { metrics: [() => new Response('<html>')] }, 'unexpected'],
  ['another shape', { metrics: [() => json({ data: { posts: null } })] }, 'unexpected'],
  ['no list of organizations', { organizations: () => json({ data: {} }) }, 'unexpected'],
  [
    'an account with no organization we can ask about',
    { organizations: () => json({ data: { account: { organizations: [{ id: 7 }, null] } } }) },
    'unexpected',
  ],
  ['errors that are not a list', { metrics: [() => json({ errors: 'x' })] }, 'refused'],
  ['an error that is nothing', { metrics: [() => json({ data: {}, errors: [null] })] }, 'refused'],
  [
    'a page that does not say whether there is another',
    {
      metrics: [() => json({ data: { posts: { edges: [], pageInfo: { hasNextPage: 'true' } } } })],
    },
    'unexpected',
  ],
  [
    'the same page for ever',
    { metrics: [() => page([node('other', null)], 'again')] },
    'unexpected',
  ],
  [
    'counts that are not a list',
    { metrics: [() => page([node('p1', { reach: 5 })])] },
    'unexpected',
  ],
  [
    'an answer without an end',
    { metrics: [() => new Response('x'.repeat(BUFFER_ANSWER_MAX_BYTES + 1))] },
    'unexpected',
  ],
  ['a request that hangs', { metrics: [hangs] }, 'unreachable'],
  ['a body that never comes', { metrics: [stalls(200)] }, 'unreachable'],
  ['a refusal whose body never comes', { metrics: [stalls(502)] }, 'refused'],
  [
    'no answer',
    { metrics: [() => Promise.reject(new TypeError(`fetch failed ${KEY}`))] },
    'unreachable',
  ],
];

describe('whatever a reading meets, publishing goes on (D-600)', () => {
  it.each(FAILURES)('%s', async (_name, replies, reason) => {
    const b = buffer(replies);
    const answer = await read(b);
    expect(answer).toMatchObject({ ok: false, reason });
    expect(SOCIAL_READ_REFUSALS).toContain(reason);
    // Neither the key nor Buffer's words are in what comes back.
    expect(JSON.stringify(answer)).not.toContain(KEY);
    expect(Object.keys(answer).sort()).toEqual(['ok', 'reason', 'requests', 'status']);

    expect(await b.publisher.keyState()).toBe('set');
    expect(b.publisher.pausedUntil()).toBeNull();
    // An account that lists no organization has no channel to post to either.
    if (replies?.organizations === undefined) {
      await expect(b.publisher.publish(POST)).resolves.toEqual({ providerRef: 'new' });
    }
  });

  it('a reading stops at the next page when a post met the limit meanwhile', async () => {
    const b = buffer({
      metrics: [
        () => {
          b.client.pauseIfLimited({ status: 429, headers: new Headers(), body: null });
          return page([], 'cursor-1');
        },
      ],
    });
    expect(await read(b)).toMatchObject({ ok: false, reason: 'paused', requests: 2 });
  });

  it('a pause is never longer than a day, nor one that cannot be', () => {
    const now = NOW;
    const pause = (value: string) => pauseOf(new Headers({ 'retry-after': value }), now);
    expect(pause('86399')).toBe(86_399_000);
    expect(pause('1000000000')).toBe(BUFFER_MAX_PAUSE_MS);
    expect(pause('9'.repeat(400))).toBe(BUFFER_MAX_PAUSE_MS);
    expect(pause('Mon, 01 Jan 2063 00:00:00 GMT')).toBe(BUFFER_MAX_PAUSE_MS);
    expect(pause('soon')).toBe(BUFFER_DEFAULT_PAUSE_MS);
  });

  it('a post whose answer never comes is still unknown, and one whose refusal is a status still refused', async () => {
    const outcome = async (create: Reply) =>
      buffer({ create })
        .publisher.publish(POST)
        .then(
          () => 'published',
          (error: unknown) => (error instanceof SocialRefusal ? 'refused' : 'unknown'),
        );
    expect(await outcome(hangs)).toBe('unknown');
    expect(await outcome(stalls(200))).toBe('unknown');
    expect(await outcome(stalls(502))).toBe('unknown');
    expect(await outcome(stalls(429))).toBe('refused');
    expect(await outcome(() => json({ errors: [null] }))).toBe('unknown');
  });

  it("a 429 on a reading is the account's: publishing waits it out too, then goes on", async () => {
    const b = buffer({ metrics: [() => json({}, 429, { 'retry-after': '120' })] });
    expect(await read(b)).toMatchObject({ ok: false, reason: 'paused', status: 429 });
    expect(b.publisher.pausedUntil()).toEqual(expect.any(Date));
    const asked = b.seen.length;
    expect(await read(b)).toMatchObject({ ok: false, reason: 'paused', requests: 0 });
    expect(b.seen).toHaveLength(asked);
    b.advance(121_000);
    expect(b.publisher.pausedUntil()).toBeNull();
    await expect(b.publisher.publish(POST)).resolves.toEqual({ providerRef: 'new' });
  });

  it('a reading and a post asked for at once go one after the other, two seconds apart', async () => {
    let inFlight = 0;
    let most = 0;
    const slow = async (body: Response) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return body;
    };
    const b = buffer({ metrics: [() => slow(page([]))] });
    const [answer, published] = await Promise.all([read(b), b.publisher.publish(POST)]);
    expect(answer.ok).toBe(true);
    expect(published).toEqual({ providerRef: 'new' });
    expect(most).toBe(1);
  });
});

describe('without a key', () => {
  it('asks nothing', async () => {
    const never = (() => Promise.reject(new Error('asked'))) as unknown as typeof fetch;
    const none = new BufferClient({ credential: async () => null }, box, never);
    expect(await new BufferInsights(none).read({ refs: ['p1'], since: SINCE })).toEqual({
      ok: false,
      reason: 'not_set',
      status: null,
      requests: 0,
    });
    const other = new BufferClient({ credential: async () => stored() }, null, never);
    expect(await new BufferInsights(other).read({ refs: ['p1'], since: SINCE })).toMatchObject({
      reason: 'unreadable',
      requests: 0,
    });
  });
});
