import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';

/** Injection token for the shared `pg.Pool`. Modules ask for this, never for `Pool` by class. */
export const PG_POOL = Symbol('PG_POOL');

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
 * How many connections the pool may hold and how long a query waits for one
 * (T-2063, D-501). Before, the pool was `pg`'s default of 10 with no wait
 * limit: in the 2026-12-09 crawler burst over three thousand queries queued
 * behind those ten and every page hung until the proxy dropped it. Now a
 * query that cannot get a connection within the wait fails with `pg`'s
 * "timeout exceeded when trying to connect", which the HTTP layer answers as
 * a 503 with `Retry-After` (`AllExceptionsFilter`).
 */
export interface PoolSettings {
  /**
   * `DATABASE_POOL_MAX`: 10 unless set, 1 to `MAX_POOL_MAX`. Postgres's memory
   * limit is sized for thirty backends, two pools of ten during a rollout
   * plus the rest (`deploy-limits.spec.ts`, docs/09-deploy.md): a larger
   * pool needs `mem_limit` raised with them (rev-2026-12-09-01).
   */
  readonly max: number;
  /** `DATABASE_POOL_WAIT_MS`: pg's `connectionTimeoutMillis`, 5000 unless set, 100 to 60000. */
  readonly waitMs: number;
}

export const DEFAULT_POOL_MAX = 10;
/** The largest pool the Postgres memory budget holds for two at once (D-501). */
export const MAX_POOL_MAX = 10;
export const DEFAULT_POOL_WAIT_MS = 5000;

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

/** Reads the pool's size and wait, refusing a value it would have to guess at. */
export function poolSettingsFromEnv(env: NodeJS.ProcessEnv = process.env): PoolSettings {
  return {
    max: boundedInteger(
      'DATABASE_POOL_MAX',
      env.DATABASE_POOL_MAX,
      DEFAULT_POOL_MAX,
      1,
      MAX_POOL_MAX,
    ),
    waitMs: boundedInteger(
      'DATABASE_POOL_WAIT_MS',
      env.DATABASE_POOL_WAIT_MS,
      DEFAULT_POOL_WAIT_MS,
      100,
      60_000,
    ),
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
  });
  pool.on('error', (error: Error) => {
    log.warn('an idle database connection was closed; the pool will reconnect', {
      event: 'database.idle_client_error',
      error: error.message,
    });
  });
  return pool;
}

/**
 * One connection pool for the whole process (D-025: plain `pg`, hand-written
 * SQL, no ORM). Global so that every boundary module can inject `PG_POOL`
 * without importing this module itself. The pool is created lazily by `pg`:
 * nothing connects until the first query, so booting with an unreachable
 * database fails at the first request rather than at start-up, and `/health`
 * stays a liveness check.
 */
@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      useFactory: (): Pool =>
        createPool(databaseUrlFromEnv(), new Logger('Database'), poolSettingsFromEnv()),
    },
  ],
  exports: [PG_POOL],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  // Nest calls this on SIGTERM (enableShutdownHooks in main.ts). Draining the
  // pool lets in-flight queries finish instead of being cut off with the socket.
  // The last of Nest's shutdown hooks, not `onModuleDestroy`: a module's own
  // `beforeApplicationShutdown` may still write, as ingestion closes the runs
  // a stopping process leaves open (T-1468).
  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
