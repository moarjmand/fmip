import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { ApiError, LiveHealth } from '@fmip/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { FixturesModule } from './fixtures.module';
import { STREAM_OPTIONS } from './stream.controller';

// The ceiling on held streams (T-2045, D-494) over a real port: a stream never
// ends, so `app.inject` cannot hold one open. Reads only (a day nothing
// populates), so it needs DATABASE_URL but writes nothing.
const DATABASE_URL = process.env.DATABASE_URL;
const DAY = 'from=2086-06-01&to=2086-06-01&tz=UTC';

/** Reads the body until `text` appears or the deadline passes. */
async function readUntil(body: ReadableStream<Uint8Array>, text: string): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let seen = '';
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline && !seen.includes(text)) {
    const chunk = await reader.read();
    if (chunk.done) break;
    seen += decoder.decode(chunk.value, { stream: true });
  }
  await reader.cancel().catch(() => undefined);
  return seen;
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('SSE ceiling', () => {
  let app: NestFastifyApplication;
  let base = '';
  const open: AbortController[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [DatabaseModule, FixturesModule] })
      .overrideProvider(IDENTITY_OPTIONS)
      .useValue({
        ...DEFAULT_IDENTITY_OPTIONS,
        sessionSecret: 'test-secret-'.repeat(4),
        webBaseUrl: 'http://web.test',
        cookieSecure: false,
      })
      .overrideProvider(STREAM_OPTIONS)
      .useValue({ debounceMs: 50, heartbeatMs: 300, maxClients: 1 })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    base =
      typeof address === 'object' && address !== null ? `http://127.0.0.1:${address.port}` : '';
  });

  afterAll(async () => {
    for (const controller of open) controller.abort();
    await app.close();
  }, 20_000);

  const health = async (): Promise<LiveHealth> =>
    (await (await fetch(`${base}/health/live`)).json()) as LiveHealth;

  it('holds one stream, refuses the next with 503 and Retry-After, serves a poll, and admits again after a close', async () => {
    expect(await health()).toMatchObject({ stream_ceiling: 1, stream_refused: 0 });

    const first = new AbortController();
    open.push(first);
    const held = await fetch(`${base}/scores/stream?${DAY}`, { signal: first.signal });
    expect(held.status).toBe(200);
    const reader = held.body!.getReader();
    // The first snapshot has been written, so the slot is held.
    let text = '';
    while (!text.includes('event: snapshot')) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += new TextDecoder().decode(chunk.value);
    }
    expect(await health()).toMatchObject({ stream_subscribers: 1, stream_clients: 1 });

    const refused = await fetch(`${base}/scores/stream?${DAY}`);
    expect(refused.status).toBe(503);
    expect(refused.headers.get('retry-after')).toBe('60');
    expect(((await refused.json()) as ApiError).error).toBe('stream_full');

    // The match centre's stream shares the ceiling, and is refused before any read.
    const refusedFixture = await fetch(`${base}/fixtures/${randomUUID()}/stream`);
    expect(refusedFixture.status).toBe(503);

    // A poll takes no slot: one snapshot, then the server ends the response.
    const poll = await fetch(`${base}/scores/stream?${DAY}&poll=1`);
    expect(poll.status).toBe(200);
    const polled = await poll.text();
    expect(polled).toContain('retry: 60000');
    expect(polled).toContain('event: snapshot');
    expect(polled).not.toContain('event: heartbeat');

    expect(await health()).toMatchObject({ stream_ceiling: 1, stream_refused: 2 });

    await reader.cancel().catch(() => undefined);
    first.abort();
    // The slot comes back with the close.
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline && (await health()).stream_subscribers > 0) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const again = new AbortController();
    open.push(again);
    const admitted = await fetch(`${base}/scores/stream?${DAY}`, { signal: again.signal });
    expect(admitted.status).toBe(200);
    expect(await readUntil(admitted.body!, 'event: snapshot')).toContain('event: snapshot');
    again.abort();
  }, 30_000);

  it('a handler that refuses after taking a slot gives it back', async () => {
    // The previous test's last stream gives its slot back first.
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline && (await health()).stream_subscribers > 0) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    // Favourites without a session is a 401 after the slot was taken.
    for (let i = 0; i < 3; i += 1) {
      const response = await fetch(`${base}/scores/stream?${DAY}&favourites=1`);
      expect(response.status).toBe(401);
    }
    const controller = new AbortController();
    open.push(controller);
    const admitted = await fetch(`${base}/scores/stream?${DAY}`, { signal: controller.signal });
    expect(admitted.status).toBe(200);
    controller.abort();
  }, 20_000);
});
