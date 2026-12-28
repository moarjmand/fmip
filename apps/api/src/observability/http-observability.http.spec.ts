import { EventEmitter } from 'node:events';
import { Controller, Get, Module, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AllExceptionsFilter,
  isConnectionWaitTimeout,
  registerAccessLog,
  requestIdFrom,
} from './http-observability';
import { JsonLogger } from './json-logger';

// A stand-in for pg's Client that connects at once and never talks to a
// server: enough for pg-pool's own bookkeeping, so the pool below behaves as
// the real one does when every connection is checked out (T-2063).
class FakeClient extends EventEmitter {
  connect(callback: (error?: Error) => void): void {
    setImmediate(() => callback());
  }
  end(callback?: () => void): Promise<void> {
    callback?.();
    return Promise.resolve();
  }
  query(): Promise<{ rows: unknown[] }> {
    return Promise.resolve({ rows: [] });
  }
}

// One connection, waited for 50 ms: the API's pool at its limit.
const tinyPool = new Pool({ Client: FakeClient as never, max: 1, connectionTimeoutMillis: 50 });

// A throwaway controller: one route that works, one that throws an
// HttpException, one that throws a plain Error.
@Controller('probe')
class ProbeController {
  @Get('ok')
  ok(): { ok: true } {
    return { ok: true };
  }
  @Get('missing')
  missing(): never {
    throw new NotFoundException({ error: 'not_found', message: 'No such probe.' });
  }
  @Get('busy')
  async busy(): Promise<unknown> {
    return tinyPool.query('SELECT 1');
  }
  @Get('slow')
  slow(): never {
    const ended = new Error('canceling statement due to statement timeout');
    throw new Error('store failed', { cause: Object.assign(ended, { code: '57014' }) });
  }
  @Get('robot')
  robot(): never {
    const refused = new Error('a robot has no place in friend_request.addressee_id');
    throw new Error('store failed', { cause: Object.assign(refused, { code: 'PL026' }) });
  }
  @Get('boom')
  boom(): never {
    throw new Error('the database ate my homework');
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('HTTP observability', () => {
  let app: NestFastifyApplication;
  const lines: string[] = [];
  const logger = new JsonLogger('json', (line) => lines.push(line));
  const answers: number[] = [];
  const errors: number[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ProbeModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({
        genReqId: (request: { headers: Record<string, string | string[] | undefined> }) =>
          requestIdFrom(request.headers['x-request-id']),
      }),
      { logger: false },
    );
    registerAccessLog(
      app.getHttpAdapter().getInstance(),
      logger,
      (seen) => errors.push(seen.status),
      (status) => answers.push(status),
    );
    app.useGlobalFilters(new AllExceptionsFilter(logger));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  let held: PoolClient;

  afterAll(async () => {
    held?.release();
    await tinyPool.end();
    await app.close();
  });

  const records = () => lines.map((l) => JSON.parse(l) as Record<string, unknown>);

  it('echoes a sane caller request id and mints one otherwise', async () => {
    const given = await app.inject({
      method: 'GET',
      url: '/probe/ok',
      headers: { 'x-request-id': 'web-abc123456' },
    });
    expect(given.statusCode).toBe(200);
    expect(given.headers['x-request-id']).toBe('web-abc123456');

    const bad = await app.inject({
      method: 'GET',
      url: '/probe/ok',
      headers: { 'x-request-id': 'not ok; drop table' },
    });
    expect(bad.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);

    const none = await app.inject({ method: 'GET', url: '/probe/ok' });
    expect(none.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestIdFrom(['first-id-0001', 'second'])).toBe('first-id-0001');
  });

  it('tells onAnswer about every status and onServerError only about the 5xx (T-2070)', async () => {
    answers.length = 0;
    errors.length = 0;
    for (const url of ['/probe/ok', '/probe/missing', '/probe/boom']) {
      await app.inject({ method: 'GET', url });
    }
    expect(answers).toEqual([200, 404, 500]);
    expect(errors).toEqual([500]);
  });

  it('writes an access record per request with the id, status and duration', async () => {
    lines.length = 0;
    await app.inject({
      method: 'GET',
      url: '/probe/ok',
      headers: { 'x-request-id': 'trace-0001' },
    });
    const access = records().find((r) => r.event === 'http.request');
    expect(access).toMatchObject({
      level: 'log',
      context: 'Http',
      request_id: 'trace-0001',
      method: 'GET',
      url: '/probe/ok',
      status: 200,
    });
    expect(typeof access!.duration_ms).toBe('number');
  });

  it('lets an HttpException keep its body and turns an unhandled error into a 500 with the id', async () => {
    lines.length = 0;
    const missing = await app.inject({ method: 'GET', url: '/probe/missing' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: 'not_found', message: 'No such probe.' });
    expect(records().filter((r) => r.event === 'http.error')).toHaveLength(0);

    const boom = await app.inject({
      method: 'GET',
      url: '/probe/boom',
      headers: { 'x-request-id': 'trace-boom-01' },
    });
    expect(boom.statusCode).toBe(500);
    expect(boom.json()).toEqual({
      error: 'internal',
      message: 'Something went wrong on our side. Quote the request id when reporting it.',
      request_id: 'trace-boom-01',
    });
    const error = records().find((r) => r.event === 'http.error');
    expect(error).toMatchObject({ level: 'error', request_id: 'trace-boom-01', status: 500 });
    expect((error!.err as { message: string; stack: string }).message).toBe(
      'the database ate my homework',
    );
    expect((error!.err as { stack: string }).stack).toContain('ProbeController');
    // The stack never reaches the client.
    expect(boom.body).not.toContain('ProbeController');
  });

  it('answers a request that waited out the pool with a 503 busy and Retry-After (T-2063)', async () => {
    held = await tinyPool.connect();
    lines.length = 0;
    const busy = await app.inject({
      method: 'GET',
      url: '/probe/busy',
      headers: { 'x-request-id': 'trace-busy-01' },
    });
    expect(busy.statusCode).toBe(503);
    expect(busy.headers['retry-after']).toBe('5');
    expect(busy.headers['cache-control']).toBe('no-store');
    expect(busy.json()).toEqual({
      error: 'busy',
      message: 'The service is busy; try again in a few seconds.',
      request_id: 'trace-busy-01',
    });
    expect(records().find((r) => r.event === 'http.busy')).toMatchObject({
      level: 'warn',
      request_id: 'trace-busy-01',
      status: 503,
    });
    expect(records().filter((r) => r.event === 'http.error')).toHaveLength(0);
  });

  it('answers a statement that ran past its limit with the same 503, and logs it as an error (T-2269)', async () => {
    lines.length = 0;
    const slow = await app.inject({
      method: 'GET',
      url: '/probe/slow',
      headers: { 'x-request-id': 'trace-slow-01' },
    });
    expect(slow.statusCode).toBe(503);
    expect(slow.headers['retry-after']).toBe('5');
    expect(slow.json()).toMatchObject({ error: 'busy', request_id: 'trace-slow-01' });
    expect(records().find((r) => r.event === 'http.statement_timeout')).toMatchObject({
      level: 'error',
      request_id: 'trace-slow-01',
      status: 503,
    });
    expect(records().filter((r) => r.event === 'http.busy')).toHaveLength(0);
  });

  it('says in words that an account is a robot, without the table or a fault in the log (T-2357)', async () => {
    lines.length = 0;
    const refused = await app.inject({
      method: 'GET',
      url: '/probe/robot',
      headers: { 'x-request-id': 'trace-robot-01' },
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({
      error: 'conflict',
      message: 'That account is one of the site’s robots. A robot only predicts.',
      request_id: 'trace-robot-01',
    });
    expect(records().filter((r) => r.level === 'error')).toHaveLength(0);
    // The database's own words are kept for us: which table a robot was put in.
    expect(records().filter((r) => r.event === 'http.robot_refused')).toMatchObject([
      {
        level: 'warn',
        request_id: 'trace-robot-01',
        reason: 'a robot has no place in friend_request.addressee_id',
      },
    ]);
  });
});

describe('isConnectionWaitTimeout', () => {
  it("knows pg's two connection-wait errors, also wrapped, and nothing else", () => {
    // The client's own timer on a new connection (rev-2026-12-09-01, note 1).
    expect(isConnectionWaitTimeout(new Error('timeout expired'))).toBe(true);
    expect(isConnectionWaitTimeout(new Error('timeout exceeded when trying to connect'))).toBe(
      true,
    );
    expect(
      isConnectionWaitTimeout(new Error('Connection terminated due to connection timeout')),
    ).toBe(true);
    expect(
      isConnectionWaitTimeout(
        new Error('store failed', { cause: new Error('timeout exceeded when trying to connect') }),
      ),
    ).toBe(true);
    expect(isConnectionWaitTimeout(new Error('the database ate my homework'))).toBe(false);
    expect(isConnectionWaitTimeout('timeout exceeded when trying to connect')).toBe(false);
    expect(isConnectionWaitTimeout(undefined)).toBe(false);
  });
});
