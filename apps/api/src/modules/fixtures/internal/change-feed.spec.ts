import { EventEmitter } from 'node:events';
import { Pool, type PoolClient } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoutingPool } from '../../../database/database.module';
import { inRequestScope } from '../../../database/request-scope';
import { CHANNEL, FixtureChangeFeed } from './change-feed';

/**
 * rev-2026-12-11-03 (T-2077, D-508): the LISTEN connection is opened by the
 * first subscriber, in production `ChatGateway.onApplicationBootstrap`,
 * outside any request, and a notification arrives in that context. What a
 * listener does with it -- an SSE stream's debounced snapshot read, the
 * chat's card refresh -- serves a reader on an open stream, so it must query
 * the request pool, never the jobs pool `live` and `lineups` run on.
 */

/** A LISTEN client that never touches a database; `notify` raises a notification. */
function fakeListenPool(): { pool: Pool; notify: (payload: object) => void } {
  const client = Object.assign(new EventEmitter(), {
    query: vi.fn(async () => ({ rows: [] })),
    release: vi.fn(),
  });
  const pool = { connect: vi.fn(async () => client) } as unknown as Pool;
  return {
    pool,
    notify: (payload) =>
      client.emit('notification', { channel: CHANNEL, payload: JSON.stringify(payload) }),
  };
}

/** The process's two pools, neither connecting: each `query` only records that it was asked. */
function routingPool(): { routing: RoutingPool; requests: Pool; jobs: Pool } {
  const requests = new Pool({ max: 6 });
  const jobs = new Pool({ max: 3 });
  vi.spyOn(requests, 'query').mockImplementation((async () => ({ rows: [] })) as never);
  vi.spyOn(jobs, 'query').mockImplementation((async () => ({ rows: [] })) as never);
  return { routing: new RoutingPool(requests, jobs), requests, jobs };
}

describe('the fixture change feed', () => {
  const feeds: FixtureChangeFeed[] = [];

  afterEach(async () => {
    for (const feed of feeds.splice(0)) await feed.onModuleDestroy();
    vi.restoreAllMocks();
  });

  it("runs a listener's queries on the request pool, though the connection was opened outside any request", async () => {
    const listen = fakeListenPool();
    const { routing, requests, jobs } = routingPool();
    const feed = new FixtureChangeFeed(listen.pool);
    feeds.push(feed);

    const scoped: boolean[] = [];
    // Subscribed outside the request scope, as the chat gateway does at bootstrap.
    expect(inRequestScope()).toBe(false);
    await feed.subscribe(() => {
      scoped.push(inRequestScope());
      void routing.query('SELECT 1');
    });

    listen.notify({ fixture_id: 'f-1', table: 'fixture', at: '2026-12-11T10:00:00Z' });

    expect(scoped).toEqual([true]);
    expect(requests.query).toHaveBeenCalledTimes(1);
    expect(jobs.query).not.toHaveBeenCalled();
  });

  it('keeps the request pool for a timer a listener sets, as an SSE stream debounces its refresh', async () => {
    const listen = fakeListenPool();
    const { routing, requests, jobs } = routingPool();
    const feed = new FixtureChangeFeed(listen.pool);
    feeds.push(feed);

    const refreshed = new Promise<void>((resolve) => {
      void feed.subscribe(() => {
        setTimeout(() => {
          void routing.query('SELECT snapshot');
          resolve();
        }, 1);
      });
    });
    await vi.waitFor(() => expect(listen.pool.connect).toHaveBeenCalled());
    // Let the LISTEN query settle before the notification arrives.
    await new Promise((resolve) => setImmediate(resolve));

    listen.notify({ fixture_id: 'f-2' });
    await refreshed;

    expect(requests.query).toHaveBeenCalledWith('SELECT snapshot');
    expect(jobs.query).not.toHaveBeenCalled();
  });
});
