import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';
import { measureWaits } from './pool-waits';
import { inRequestScope } from './request-scope';

/**
 * Injection token for the process's `pg.Pool`. Modules ask for this, never for
 * `Pool` by class. Since T-2077 (D-508) it is a `RoutingPool`: each query goes
 * to the request pool or the jobs pool by where it runs, so no store chooses.
 */
export const PG_POOL = Symbol('PG_POOL');
/** The request pool itself: for `/health`'s counts, and for code that must hold one of its connections. */
export const PG_REQUEST_POOL = Symbol('PG_REQUEST_POOL');
/** The jobs pool itself: for `/health`'s counts. */
export const PG_JOBS_POOL = Symbol('PG_JOBS_POOL');

/**
 * Reads the connection string, refusing to guess.
 *
 * `pg` falls back to the libpq `PG*` environment variables when it is given no
 * connection string, which means a missing `DATABASE_URL` would connect to
 * whatever happens to be configured on the host and look healthy while doing
 * it. Failing here names the actual cause, the same way `API_PORT` does.
 */
export function databaseUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.DATABASE_URL;

  if (url === undefined || url === '') {
    throw new Error(
      'DATABASE_URL is not set. The API needs a database; see .env.example and docs/03-project-map.md.',
    );
  }

  return url;
}

/**
 * How many connections a pool may hold and how long a query waits for one
 * (T-2063, D-501). Before, the pool was `pg`'s default of 10 with no wait
 * limit: in the 2026-12-09 crawler burst over three thousand queries queued
 * behind those ten and every page hung until the proxy dropped it. Now a
 * query that cannot get a connection within the wait fails with `pg`'s
 * "timeout exceeded when trying to connect", which the HTTP layer answers as
 * a 503 with `Retry-After` (`AllExceptionsFilter`).
 */
export interface PoolSettings {
  readonly max: number;
  /** pg's `connectionTimeoutMillis`. */
  readonly waitMs: number;
  /** Postgres's `statement_timeout` for this pool's connections (T-2269, D-562); none when absent. */
  readonly statementMs?: number;
  /** Postgres's `idle_in_transaction_session_timeout`, likewise. */
  readonly idleInTransactionMs?: number;
}

/**
 * The process's connections split in two (T-2077, D-508). On 2026-12-10 a page
 * burst held the one pool of ten and the `live` run failed 74 times waiting
 * for a connection; live scores are never shed, so background work now has
 * connections a request cannot take.
 *
 * - `DATABASE_POOL_MAX`: the process's total, 10 unless set, 3 to
 *   `MAX_POOL_MAX` (`MIN_POOL_MAX`: one jobs connection plus the request
 *   pool's floor of two). Postgres's memory limit is sized for thirty backends, two
 *   processes of ten during a rollout plus the rest (`deploy-limits.spec.ts`,
 *   docs/09-deploy.md): a larger total needs `mem_limit` raised with it
 *   (rev-2026-12-09-01).
 * - `DATABASE_JOBS_POOL_MAX`: how many of the total the jobs pool holds, 3
 *   unless set (at most total - 2), 1 to total - 2. The request pool holds
 *   the rest, never fewer than `MIN_REQUEST_POOL_MAX` = 2: the score stream's
 *   change feed holds one request connection for its LISTEN for as long as
 *   anyone watches (`FixtureChangeFeed`), so a request pool of one would
 *   leave every HTTP request waiting out its 503 (T-2115, rev-2026-12-11-06).
 * - `DATABASE_POOL_WAIT_MS`: the request pool's wait, 5000 unless set, 100 to
 *   60000; past it the request is answered 503 `busy`.
 * - `DATABASE_JOBS_POOL_WAIT_MS`: the jobs pool's wait, 30000 unless set, 100
 *   to 120000. Jobs are not users: they wait longer rather than fail.
 *
 * How long one statement may run (T-2269, D-562), enforced by Postgres itself.
 * Before, nothing ended a statement that had gone wrong: one news-linking
 * statement held a jobs connection for 20 minutes.
 *
 * - `DATABASE_STATEMENT_TIMEOUT_MS`: a request's, 30000 unless set, 1000 to
 *   120000; past it the request is answered 503 `busy` and logged as an error.
 * - `DATABASE_JOBS_STATEMENT_TIMEOUT_MS`: a job's or a CLI's, 600000 unless
 *   set, 10000 to 3600000; past it that run fails and the next repeat runs
 *   as usual (a new news item whose linking was cut is linked and placed by
 *   the next hourly reading, T-2396; a changed headline's waits for
 *   `relink-news`, rev-2026-12-25-01).
 *
 * A transaction left open with nothing running is ended after
 * `IDLE_IN_TRANSACTION_MS` / `JOBS_IDLE_IN_TRANSACTION_MS`: it holds its locks
 * and keeps vacuum from cleaning. The migrations, the scripts of
 * `packages/db` and the backups connect by themselves and have no limit.
 */
export interface PoolSplit {
  readonly requests: PoolSettings;
  readonly jobs: PoolSettings;
}

export const DEFAULT_POOL_MAX = 10;
/** The largest total the Postgres memory budget holds for two processes at once (D-501). */
export const MAX_POOL_MAX = 10;
/** The request pool's floor: one connection for the change feed's LISTEN, one for requests (T-2115). */
export const MIN_REQUEST_POOL_MAX = 2;
/** The smallest total: the request pool's floor plus one jobs connection. */
export const MIN_POOL_MAX = MIN_REQUEST_POOL_MAX + 1;
export const DEFAULT_POOL_WAIT_MS = 5000;
export const DEFAULT_JOBS_POOL_MAX = 3;
export const DEFAULT_JOBS_POOL_WAIT_MS = 30_000;
export const DEFAULT_STATEMENT_TIMEOUT_MS = 30_000;
export const DEFAULT_JOBS_STATEMENT_TIMEOUT_MS = 600_000;
export const IDLE_IN_TRANSACTION_MS = 60_000;
export const JOBS_IDLE_IN_TRANSACTION_MS = 300_000;

function boundedInteger(
  name: string,
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(
      `${name} must be a whole number from ${min} to ${max}; got "${raw}". See .env.example.`,
    );
  }
  return value;
}

/** Reads both pools' sizes and waits, refusing a value it would have to guess at. */
export function poolSettingsFromEnv(env: NodeJS.ProcessEnv = process.env): PoolSplit {
  const total = boundedInteger(
    'DATABASE_POOL_MAX',
    env.DATABASE_POOL_MAX,
    DEFAULT_POOL_MAX,
    MIN_POOL_MAX,
    MAX_POOL_MAX,
  );
  const jobsMax = boundedInteger(
    'DATABASE_JOBS_POOL_MAX',
    env.DATABASE_JOBS_POOL_MAX,
    // A total of 3 or 4 still leaves the request pool its floor of two.
    Math.min(DEFAULT_JOBS_POOL_MAX, total - MIN_REQUEST_POOL_MAX),
    1,
    total - MIN_REQUEST_POOL_MAX,
  );
  return {
    requests: {
      max: total - jobsMax,
      waitMs: boundedInteger(
        'DATABASE_POOL_WAIT_MS',
        env.DATABASE_POOL_WAIT_MS,
        DEFAULT_POOL_WAIT_MS,
        100,
        60_000,
      ),
      statementMs: boundedInteger(
        'DATABASE_STATEMENT_TIMEOUT_MS',
        env.DATABASE_STATEMENT_TIMEOUT_MS,
        DEFAULT_STATEMENT_TIMEOUT_MS,
        1000,
        120_000,
      ),
      idleInTransactionMs: IDLE_IN_TRANSACTION_MS,
    },
    jobs: {
      max: jobsMax,
      waitMs: boundedInteger(
        'DATABASE_JOBS_POOL_WAIT_MS',
        env.DATABASE_JOBS_POOL_WAIT_MS,
        DEFAULT_JOBS_POOL_WAIT_MS,
        100,
        120_000,
      ),
      statementMs: boundedInteger(
        'DATABASE_JOBS_STATEMENT_TIMEOUT_MS',
        env.DATABASE_JOBS_STATEMENT_TIMEOUT_MS,
        DEFAULT_JOBS_STATEMENT_TIMEOUT_MS,
        10_000,
        3_600_000,
      ),
      idleInTransactionMs: JOBS_IDLE_IN_TRANSACTION_MS,
    },
  };
}

/**
 * The process's pool, which outlives a database restart (T-1435). When
 * Postgres stops or restarts it ends every idle connection ("terminating
 * connection due to administrator command"), and `pg` reports that as an
 * `error` event on the pool. An event emitter with no `error` listener throws,
 * so the whole API used to exit and lose whatever run it was in the middle
 * of. With the listener the broken client is simply dropped from the pool and
 * the next query opens a fresh connection; a query that was running at that
 * moment still fails on its own promise, as it should.
 */
export function createPool(
  connectionString: string,
  log: Pick<Logger, 'warn'> = new Logger('Database'),
  settings: PoolSettings = { max: DEFAULT_POOL_MAX, waitMs: DEFAULT_POOL_WAIT_MS },
): Pool {
  // `max` is also what /health's db_pool reports as `size` (pool.options.max).
  const pool = new Pool({
    connectionString,
    max: settings.max,
    connectionTimeoutMillis: settings.waitMs,
    ...(settings.statementMs === undefined ? {} : { statement_timeout: settings.statementMs }),
    ...(settings.idleInTransactionMs === undefined
      ? {}
      : { idle_in_transaction_session_timeout: settings.idleInTransactionMs }),
  });
  pool.on('error', (error: Error) => {
    log.warn('an idle database connection was closed; the pool will reconnect', {
      event: 'database.idle_client_error',
      error: error.message,
    });
  });
  // `pg` takes its own listener off a connection while a caller holds it, so one
  // the server ends then (a transaction idle past its limit, T-2269, or a
  // restart) would throw here and stop the process. The holder still learns of
  // it: its next statement fails, and the pool drops the connection.
  // An idle connection is the pool's own `error` above, not logged twice.
  const held = new WeakSet<object>();
  pool.on('acquire', (client) => held.add(client));
  pool.on('release', (_error, client) => held.delete(client));
  pool.on('connect', (client) => {
    client.on('error', (error: Error) => {
      // Once: `pg` reports the server's message and then the closed socket.
      if (!held.delete(client)) return;
      log.warn('a database connection was closed', {
        event: 'database.client_error',
        error: error.message,
      });
    });
  });
  // How long a caller waits for a connection is read each minute by /health (T-2265).
  return measureWaits(pool);
}

/**
 * The `PG_POOL` every store injects (T-2077, D-508). A real `pg.Pool` in type
 * and `instanceof`, so the 100-odd stores and helpers that take a `Pool` are
 * unchanged, but it holds no connections of its own: `query` and `connect` go
 * to the request pool inside the request scope (`request-scope.ts`, an HTTP
 * request or a chat frame) and to the jobs pool everywhere else (workers,
 * ingestion, the schedulers' ticks, CLIs). Its counts are its own, always
 * zero; `/health` reads the two pools themselves.
 */
export class RoutingPool extends Pool {
  constructor(
    readonly requests: Pool,
    readonly jobs: Pool,
  ) {
    // The size it reports is the process's total. It never connects.
    super({ max: (requests.options.max ?? 0) + (jobs.options.max ?? 0) });
  }

  /** The pool this call belongs to. */
  route(): Pool {
    return inRequestScope() ? this.requests : this.jobs;
  }

  // `pg`'s overloads are passed through untouched; `any` matches all of them.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override query(...args: unknown[]): any {
    const target = this.route();
    return Reflect.apply(target.query, target, args);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override connect(...args: unknown[]): any {
    const target = this.route();
    return Reflect.apply(target.connect, target, args);
  }

  override async end(): Promise<void> {
    await Promise.all([this.requests.end(), this.jobs.end()]);
  }
}

/**
 * The process's two connection pools behind one `PG_POOL` (D-025: plain `pg`,
 * hand-written SQL, no ORM; T-2077, D-508: requests and jobs apart). Global so
 * that every boundary module can inject `PG_POOL` without importing this
 * module itself. The pools are created lazily by `pg`: nothing connects until
 * the first query, so booting with an unreachable database fails at the first
 * request rather than at start-up, and `/health` stays a liveness check.
 */
@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      useFactory: (): RoutingPool => {
        const url = databaseUrlFromEnv();
        const settings = poolSettingsFromEnv();
        const log = new Logger('Database');
        return new RoutingPool(
          createPool(url, log, settings.requests),
          createPool(url, log, settings.jobs),
        );
      },
    },
    // A spec that overrides `PG_POOL` with one plain pool gets that pool for both.
    {
      provide: PG_REQUEST_POOL,
      useFactory: (pool: Pool): Pool => (pool instanceof RoutingPool ? pool.requests : pool),
      inject: [PG_POOL],
    },
    {
      provide: PG_JOBS_POOL,
      useFactory: (pool: Pool): Pool => (pool instanceof RoutingPool ? pool.jobs : pool),
      inject: [PG_POOL],
    },
  ],
  exports: [PG_POOL, PG_REQUEST_POOL, PG_JOBS_POOL],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  // Nest calls this on SIGTERM (enableShutdownHooks in main.ts). Draining the
  // pools lets in-flight queries finish instead of being cut off with the socket.
  // The last of Nest's shutdown hooks, not `onModuleDestroy`: a module's own
  // `beforeApplicationShutdown` may still write, as ingestion closes the runs
  // a stopping process leaves open (T-1468).
  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
