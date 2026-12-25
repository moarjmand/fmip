import type { Pool, PoolClient } from 'pg';

/**
 * How long callers waited for a database connection, and what held the
 * connections meanwhile (T-2265, finding ops-2026-12-12-01). The pool's counts
 * read once a second (T-2042) say that something waited, not for how long, and
 * a wait inside one second is mostly missed. Here every checkout that finds its
 * pool full is timed from the call to the connection (or to the refusal), and
 * one that has waited `LONG_WAIT_MS` has the holders written down: for how long
 * each has held its connection and the statement it runs. Statements are ours,
 * with `$1` for values, so a value never reaches the log.
 *
 * Nothing about the pool changes: its size, its wait limit and its order.
 */
export const LONG_WAIT_MS = 250;
/** Characters of a holder's statement that are kept. */
const STATEMENT_HEAD = 160;

export interface PoolHolder {
  readonly held_ms: number;
  /** The head of the statement running, `null` between two statements. */
  readonly statement: string | null;
}

/** The waits that ended since the last `take`. */
export interface PoolWaitFigures {
  readonly waits: number;
  readonly wait_total_ms: number;
  /** `null` when nothing waited. */
  readonly wait_longest_ms: number | null;
}

export interface PoolWaitWindow extends PoolWaitFigures {
  /** Who held the pool `LONG_WAIT_MS` into the longest wait; empty when none was that long. */
  readonly holders: readonly PoolHolder[];
}

type Clock = () => number;

export class PoolWaits {
  private readonly held = new Map<PoolClient, number>();
  private waits = 0;
  private total = 0;
  private longest = 0;
  private holders: readonly PoolHolder[] = [];
  /** One list for all who wait at one moment: a burst can queue thousands. */
  private seen: { at: number; holders: readonly PoolHolder[] } | null = null;

  constructor(private readonly clock: Clock = () => performance.now()) {}

  acquired(client: PoolClient): void {
    this.held.set(client, this.clock());
  }

  released(client: PoolClient): void {
    this.held.delete(client);
  }

  /** A wait begins; call what it returns when the wait is over, however it ends. */
  begin(): () => void {
    const from = this.clock();
    let holders: readonly PoolHolder[] = [];
    const timer = setTimeout(() => {
      holders = this.holding();
    }, LONG_WAIT_MS);
    timer.unref();
    return () => {
      clearTimeout(timer);
      const waited = this.clock() - from;
      this.waits += 1;
      this.total += waited;
      if (waited > this.longest) {
        this.longest = waited;
        this.holders = holders;
      }
    };
  }

  private holding(): readonly PoolHolder[] {
    const now = this.clock();
    if (this.seen === null || now - this.seen.at >= LONG_WAIT_MS) {
      const holders = [...this.held]
        .map(([client, since]) => ({
          held_ms: Math.round(now - since),
          statement: statementOf(client),
        }))
        .sort((a, b) => b.held_ms - a.held_ms);
      this.seen = { at: now, holders };
    }
    return this.seen.holders;
  }

  /** The window's figures, and a fresh window begun. A wait counts where it ends. */
  take(): PoolWaitWindow {
    const window: PoolWaitWindow = {
      waits: this.waits,
      wait_total_ms: Math.round(this.total),
      wait_longest_ms: this.waits === 0 ? null : Math.round(this.longest),
      holders: this.holders,
    };
    this.waits = 0;
    this.total = 0;
    this.longest = 0;
    this.holders = [];
    this.seen = null;
    return window;
  }
}

/** `pg` keeps the running query in a method of its own; a version without it reads as `null`. */
function statementOf(client: PoolClient): string | null {
  const active = (
    client as unknown as { _getActiveQuery?: () => { text?: unknown } | null }
  )._getActiveQuery?.();
  if (typeof active?.text !== 'string') return null;
  return active.text.replace(/\s+/g, ' ').trim().slice(0, STATEMENT_HEAD);
}

const meters = new WeakMap<object, PoolWaits>();

/** The meter of a pool `measureWaits` was called on, `undefined` for any other. */
export function waitsOf(pool: object): PoolWaits | undefined {
  return meters.get(pool);
}

/** Times this pool's waits from now on. `pool.query` checks out through `connect`, so both are seen. */
export function measureWaits<P extends Pool>(pool: P, waits = new PoolWaits()): P {
  meters.set(pool, waits);
  pool.on('acquire', (client: PoolClient) => waits.acquired(client));
  pool.on('release', (_error: Error, client: PoolClient) => waits.released(client));
  pool.on('remove', (client: PoolClient) => waits.released(client));

  type Callback = (error: Error | undefined, client: PoolClient | undefined, done: never) => void;
  const connect = pool.connect.bind(pool) as (callback?: Callback) => Promise<PoolClient> | void;
  const measured = (callback?: Callback): Promise<PoolClient> | void => {
    const full =
      pool.totalCount >= (pool.options.max ?? Infinity) && pool.idleCount <= pool.waitingCount;
    if (!full) return connect(callback);
    const over = waits.begin();
    if (callback !== undefined) {
      return connect((error, client, done) => {
        over();
        callback(error, client, done);
      });
    }
    const checkout = connect() as Promise<PoolClient>;
    checkout.then(over, over);
    return checkout;
  };
  pool.connect = measured as P['connect'];
  return pool;
}
