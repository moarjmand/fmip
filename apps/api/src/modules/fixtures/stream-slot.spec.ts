import { EventEmitter } from 'node:events';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IdentityService } from '../identity/identity.service';
import type { LocalisedNamesService } from '../localised-names/localised-names.service';
import type { FixturesService } from './fixtures.service';
import type { FixtureChangeFeed } from './internal/change-feed';
import { StreamController } from './stream.controller';

/**
 * The ceiling's count against failures after the stream is served
 * (rev-2026-12-07-07, T-2045): a stream that stays open after its first read
 * fails must keep its slot; one that ends gives it back. Fakes only: the
 * failure is the point, and Postgres cannot be made to fail on cue.
 */

class FakeRaw extends EventEmitter {
  destroyed = false;
  ended = false;
  readonly chunks: string[] = [];
  writeHead(): void {}
  write(chunk: string): boolean {
    this.chunks.push(chunk);
    return true;
  }
  end(): void {
    this.ended = true;
  }
}

function fakeReply() {
  const raw = new FakeRaw();
  const reply = {
    raw,
    status: 0 as number,
    headers: {} as Record<string, string>,
    body: undefined as unknown,
    hijack() {
      this.status = 200;
    },
    code(n: number) {
      this.status = n;
      return this;
    },
    header(name: string, value: string) {
      this.headers[name] = value;
      return this;
    },
    send(body: unknown) {
      this.body = body;
      return this;
    },
  };
  return reply;
}

const QUERY = { from: '2086-06-01', to: '2086-06-01', tz: 'UTC' };
const REQUEST = { headers: {} } as unknown as FastifyRequest;

function controller(options: {
  scores?: () => Promise<unknown>;
  subscribe?: () => Promise<() => void>;
}) {
  let listeners = 0;
  const feed = {
    get subscribers() {
      return listeners;
    },
    subscribe:
      options.subscribe ??
      (() => {
        listeners += 1;
        return Promise.resolve(() => {
          listeners -= 1;
        });
      }),
  };
  const fixtures = {
    scores:
      options.scores ??
      (() => Promise.resolve({ kind: 'ok', response: { groups: [], pinned: [], total: 0 } })),
    matchCentre: () => Promise.resolve(null),
  };
  const identity = { authenticate: () => Promise.resolve(null) };
  const names = { localise: (value: unknown) => Promise.resolve(value) };
  return new StreamController(
    fixtures as unknown as FixturesService,
    identity as unknown as IdentityService,
    feed as unknown as FixtureChangeFeed,
    names as unknown as LocalisedNamesService,
    { debounceMs: 10, heartbeatMs: 60_000, maxClients: 1 },
  );
}

const open = (c: StreamController, query: Record<string, string> = QUERY) => {
  const reply = fakeReply();
  return c.scores(query, REQUEST, reply as unknown as FastifyReply).then(() => reply);
};

describe('the ceiling keeps counting a stream whose first read failed (rev-2026-12-07-07)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps the slot while the stream stays open, says the read failed, and frees it on close', async () => {
    const c = controller({ scores: () => Promise.reject(new Error('database restarting')) });
    const first = await open(c);
    expect(first.status).toBe(200);
    expect(first.raw.ended).toBe(false);
    expect(first.raw.chunks.join('')).toContain('"reason":"snapshot_failed"');
    expect(c.live().stream_clients).toBe(1);

    const second = await open(c);
    expect(second.status).toBe(503);
    expect(second.headers['retry-after']).toBe('60');

    first.raw.emit('close');
    expect(c.live().stream_clients).toBe(0);
    const third = await open(c);
    expect(third.status).toBe(200);
    third.raw.emit('close');
  });

  it('ends the stream and frees the slot when the change feed cannot be joined', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const c = controller({ subscribe: () => Promise.reject(new Error('listen failed')) });
    const first = await open(c);
    expect(first.raw.ended).toBe(true);
    expect(first.raw.chunks.join('')).toContain('"reason":"feed_lost"');
    expect(c.live().stream_clients).toBe(0);
  });

  it('gives the slot back when the handler refuses before serving', async () => {
    const c = controller({});
    const refused = fakeReply();
    await expect(
      c.scores({ ...QUERY, favourites: '1' }, REQUEST, refused as unknown as FastifyReply),
    ).rejects.toThrow();
    expect(c.live().stream_clients).toBe(0);
  });

  it('serves a poll from one read however often it is asked, and takes no slot', async () => {
    let reads = 0;
    const c = controller({
      scores: () => {
        reads += 1;
        return Promise.resolve({ kind: 'ok', response: { groups: [], pinned: [], total: 0 } });
      },
    });
    const held = await open(c);
    for (let i = 0; i < 5; i += 1) {
      const poll = await open(c, { ...QUERY, poll: '1' });
      expect(poll.status).toBe(200);
      expect(poll.raw.ended).toBe(true);
      expect(poll.raw.chunks.join('')).toContain('event: snapshot');
    }
    // The held stream's first read, then one for all five polls.
    expect(reads).toBe(2);
    expect(c.live().stream_clients).toBe(1);
    held.raw.emit('close');
  });
});
