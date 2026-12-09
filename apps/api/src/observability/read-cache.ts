/**
 * A short-lived, in-process cache for public reads (T-2065, D-503).
 *
 * The 2026-12-09 crawls sent every guest page to Postgres: the web reads
 * with `no-store` and the API kept nothing, so a hundred `?round=N` variants
 * of one competition each rebuilt the same answer against a pool of ten.
 * This keeps an answer for a short time and shares it with every reader
 * asking the same key:
 *
 * - Single flight: requests for a key that is being computed wait for that
 *   computation; they never start a second one.
 * - A time to live chosen per answer (`ttlMs`), measured on an injected
 *   clock. A TTL of 0 or less keeps nothing: an outcome a caller does not
 *   want shared (not found, for one) is answered and forgotten.
 * - A failed computation is never kept: every waiter gets the error, and the
 *   next request computes again. A 503 `busy` is not cached.
 * - Bounded memory: at most `maxEntries` answers and `maxBytes` of their
 *   serialised size; the least recently used go first. An answer larger
 *   than `maxBytes` on its own is answered and not kept.
 *
 * Only for reads that take no viewer input: the key must be every argument
 * of the read, and nothing personal may be an argument. Anything computed
 * from the request's clock (freshness, rule 4) is derived after the cache,
 * by the caller, on every read.
 *
 * The counts (hits, shared, misses) are logged once a minute as `read_cache`
 * beside `database.pool` (`HealthService`), so ops can read the hit share.
 */

export interface ReadCacheOptions<V> {
  /** The name in the `read_cache` log line, e.g. `catalog.player`. */
  readonly name: string;
  readonly maxEntries: number;
  /** A cap on the kept answers' serialised size (`sizeOf`), in bytes. */
  readonly maxBytes: number;
  /** How long this answer may be served, from the moment it was computed. */
  readonly ttlMs: (value: V, now: number) => number;
  /** The answer's size for `maxBytes`; its JSON length unless given. */
  readonly sizeOf?: (value: V) => number;
  /** The clock, in epoch milliseconds; `Date.now` unless given. */
  readonly now?: () => number;
  /** False computes every read (`API_READ_CACHE=off`); the environment's choice unless given. */
  readonly enabled?: boolean;
}

/** The counts of one cache since the last `takeCounts` (one minute in production). */
export interface ReadCacheCounts {
  /** Answered from a kept entry. */
  readonly hits: number;
  /** Joined a computation already running for the same key. */
  readonly shared: number;
  /** Computed (including the ones that failed). */
  readonly misses: number;
  /** Computations that failed; nothing was kept. */
  readonly errors: number;
  /** Entries dropped to stay under a cap. */
  readonly evicted: number;
  /** Entries and their serialised bytes held now. */
  readonly entries: number;
  readonly bytes: number;
}

interface Entry<V> {
  readonly value: V;
  readonly expiresAt: number;
  readonly bytes: number;
}

/**
 * `API_READ_CACHE`: `on` (the default, also when empty) or `off`. Anything
 * else stops the API at start-up with the variable named, as the pool's
 * settings do: a switch is never guessed at.
 */
export function readCacheEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.API_READ_CACHE?.trim() ?? '';
  if (raw === '' || raw === 'on') return true;
  if (raw === 'off') return false;
  throw new Error(`API_READ_CACHE must be "on" or "off"; got "${raw}". See .env.example.`);
}

const caches = new Map<string, ReadCache<unknown>>();

/** Every cache's counts since the last call, by name, and resets them. */
export function takeReadCacheCounts(): Record<string, ReadCacheCounts> {
  const out: Record<string, ReadCacheCounts> = {};
  for (const [name, cache] of caches) out[name] = cache.takeCounts();
  return out;
}

export class ReadCache<V> {
  private readonly entries = new Map<string, Entry<V>>();
  private readonly running = new Map<string, Promise<V>>();
  private bytes = 0;
  private hits = 0;
  private shared = 0;
  private misses = 0;
  private errors = 0;
  private evicted = 0;
  private readonly now: () => number;
  private readonly sizeOf: (value: V) => number;
  readonly enabled: boolean;

  constructor(private readonly options: ReadCacheOptions<V>) {
    this.now = options.now ?? Date.now;
    this.sizeOf = options.sizeOf ?? ((value) => JSON.stringify(value)?.length ?? 0);
    this.enabled = options.enabled ?? readCacheEnabled();
    // The newest cache of a name is the one logged: a test that builds the
    // app many times does not pile up the old ones.
    caches.set(options.name, this as ReadCache<unknown>);
  }

  /** The answer for `key`: kept, being computed, or computed now by `compute`. */
  get(key: string, compute: () => Promise<V>): Promise<V> {
    if (!this.enabled) return compute();
    const now = this.now();
    const kept = this.entries.get(key);
    if (kept !== undefined) {
      if (kept.expiresAt > now) {
        this.hits += 1;
        // Most recently used: to the end of the map's order.
        this.entries.delete(key);
        this.entries.set(key, kept);
        return Promise.resolve(kept.value);
      }
      this.drop(key, kept);
    }
    const running = this.running.get(key);
    if (running !== undefined) {
      this.shared += 1;
      return running;
    }
    this.misses += 1;
    const computing = (async () => {
      let value: V;
      try {
        value = await compute();
      } catch (error) {
        this.errors += 1;
        this.running.delete(key);
        throw error;
      }
      // Keeping is best effort: an answer computed is an answer served, even
      // when its TTL or size could not be worked out (rev-2026-12-09 review).
      try {
        this.keep(key, value);
      } catch {
        this.errors += 1;
      } finally {
        this.running.delete(key);
      }
      return value;
    })();
    this.running.set(key, computing);
    return computing;
  }

  /** The counts since the last call, then zero; `entries` and `bytes` are as held now. */
  takeCounts(): ReadCacheCounts {
    const counts = {
      hits: this.hits,
      shared: this.shared,
      misses: this.misses,
      errors: this.errors,
      evicted: this.evicted,
      entries: this.entries.size,
      bytes: this.bytes,
    };
    this.hits = this.shared = this.misses = this.errors = this.evicted = 0;
    return counts;
  }

  private keep(key: string, value: V): void {
    // The TTL runs from when the answer was computed, read now, after it.
    const now = this.now();
    const ttl = this.options.ttlMs(value, now);
    if (!(ttl > 0)) return;
    const bytes = this.sizeOf(value);
    if (bytes > this.options.maxBytes) return;
    const old = this.entries.get(key);
    if (old !== undefined) this.drop(key, old);
    this.entries.set(key, { value, expiresAt: now + ttl, bytes });
    this.bytes += bytes;
    // The map's first entries are the least recently used.
    for (const [oldest, entry] of this.entries) {
      if (this.entries.size <= this.options.maxEntries && this.bytes <= this.options.maxBytes) {
        break;
      }
      this.drop(oldest, entry);
      this.evicted += 1;
    }
  }

  private drop(key: string, entry: Entry<V>): void {
    this.entries.delete(key);
    this.bytes -= entry.bytes;
  }
}
