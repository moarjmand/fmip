import { describe, expect, it } from 'vitest';
import { ReadCache, readCacheEnabled, takeReadCacheCounts } from './read-cache';

/** A clock the spec moves by hand. */
function clock(start = 0): { now: () => number; advance: (ms: number) => void } {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
}

/** A promise the spec settles by hand. */
function deferred<T>(): {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
} {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function cache<V>(
  overrides: Partial<ConstructorParameters<typeof ReadCache<V>>[0]> = {},
): ReadCache<V> {
  return new ReadCache<V>({
    name: `spec.${Math.random()}`,
    maxEntries: 100,
    maxBytes: 1_000_000,
    ttlMs: () => 1000,
    enabled: true,
    ...overrides,
  });
}

describe('the read cache (T-2065, D-503)', () => {
  it('computes once and serves the kept answer within the TTL', async () => {
    const c = clock();
    const kept = cache<string>({ now: c.now });
    let runs = 0;
    const compute = async () => `answer ${++runs}`;
    expect(await kept.get('k', compute)).toBe('answer 1');
    c.advance(999);
    expect(await kept.get('k', compute)).toBe('answer 1');
    c.advance(1);
    expect(await kept.get('k', compute)).toBe('answer 2');
    expect(kept.takeCounts()).toMatchObject({ hits: 1, misses: 2, shared: 0 });
  });

  it('chooses the TTL per answer, from when it was computed', async () => {
    const c = clock();
    const kept = cache<{ live: boolean }>({
      now: c.now,
      ttlMs: (v) => (v.live ? 30_000 : 300_000),
    });
    let live = true;
    let runs = 0;
    const compute = async () => {
      runs += 1;
      return { live };
    };
    await kept.get('live', compute);
    c.advance(29_999);
    await kept.get('live', compute);
    expect(runs).toBe(1);
    c.advance(1);
    live = false;
    await kept.get('live', compute);
    expect(runs).toBe(2);
    c.advance(299_999);
    await kept.get('live', compute);
    expect(runs).toBe(2);
    c.advance(1);
    await kept.get('live', compute);
    expect(runs).toBe(3);
  });

  it('keeps nothing for a TTL of zero', async () => {
    const kept = cache<string>({ ttlMs: () => 0 });
    let runs = 0;
    await kept.get('k', async () => `${++runs}`);
    await kept.get('k', async () => `${++runs}`);
    expect(runs).toBe(2);
    expect(kept.takeCounts().entries).toBe(0);
  });

  it('runs one computation for concurrent requests of a key (single flight)', async () => {
    const kept = cache<string>();
    const pending = deferred<string>();
    let runs = 0;
    const compute = () => {
      runs += 1;
      return pending.promise;
    };
    const answers = Promise.all([
      kept.get('k', compute),
      kept.get('k', compute),
      kept.get('k', compute),
    ]);
    // Another key is its own computation.
    const other = kept.get('other', async () => 'other');
    pending.resolve('one');
    expect(await answers).toEqual(['one', 'one', 'one']);
    expect(await other).toBe('other');
    expect(runs).toBe(1);
    expect(kept.takeCounts()).toMatchObject({ misses: 2, shared: 2, hits: 0 });
  });

  it('never keeps an error: every waiter gets it, and the next request computes again', async () => {
    const kept = cache<string>();
    const pending = deferred<string>();
    const busy = new Error('timeout exceeded when trying to connect');
    const first = kept.get('k', () => pending.promise);
    const second = kept.get('k', () => pending.promise);
    pending.reject(busy);
    await expect(first).rejects.toBe(busy);
    await expect(second).rejects.toBe(busy);
    expect(await kept.get('k', async () => 'recovered')).toBe('recovered');
    expect(kept.takeCounts()).toMatchObject({ errors: 1, misses: 2, shared: 1, entries: 1 });
  });

  it('drops the least recently used past the entry cap', async () => {
    const kept = cache<string>({ maxEntries: 2 });
    let runs = 0;
    const compute = (v: string) => async () => {
      runs += 1;
      return v;
    };
    await kept.get('a', compute('a'));
    await kept.get('b', compute('b'));
    await kept.get('a', compute('a')); // a is now the most recent
    await kept.get('c', compute('c')); // drops b
    expect(runs).toBe(3);
    await kept.get('a', compute('a'));
    await kept.get('c', compute('c'));
    expect(runs).toBe(3);
    await kept.get('b', compute('b'));
    expect(runs).toBe(4);
    expect(kept.takeCounts()).toMatchObject({ entries: 2, evicted: 2 });
  });

  it('drops the least recently used past the byte cap, and keeps no answer larger than it', async () => {
    const kept = cache<string>({ maxBytes: 10, sizeOf: (v) => v.length });
    await kept.get('a', async () => 'aaaa');
    await kept.get('b', async () => 'bbbb');
    await kept.get('c', async () => 'cccc'); // 12 bytes: drops a
    expect(kept.takeCounts()).toMatchObject({ entries: 2, bytes: 8, evicted: 1 });
    await kept.get('big', async () => 'x'.repeat(11));
    expect(kept.takeCounts()).toMatchObject({ entries: 2, bytes: 8, evicted: 0 });
  });

  it('computes every read when turned off', async () => {
    const kept = cache<string>({ enabled: false });
    let runs = 0;
    await kept.get('k', async () => `${++runs}`);
    await kept.get('k', async () => `${++runs}`);
    expect(runs).toBe(2);
  });

  it('reports every named cache once, then counts afresh', async () => {
    const kept = cache<string>({ name: 'spec.reported' });
    await kept.get('k', async () => 'v');
    await kept.get('k', async () => 'v');
    expect(takeReadCacheCounts()['spec.reported']).toMatchObject({ hits: 1, misses: 1 });
    expect(takeReadCacheCounts()['spec.reported']).toMatchObject({
      hits: 0,
      misses: 0,
      entries: 1,
    });
  });
});

describe('API_READ_CACHE', () => {
  it('is on unless set to off', () => {
    expect(readCacheEnabled({})).toBe(true);
    expect(readCacheEnabled({ API_READ_CACHE: ' ' })).toBe(true);
    expect(readCacheEnabled({ API_READ_CACHE: 'on' })).toBe(true);
    expect(readCacheEnabled({ API_READ_CACHE: 'off' })).toBe(false);
  });

  it('refuses anything else', () => {
    expect(() => readCacheEnabled({ API_READ_CACHE: 'yes' })).toThrow(
      /API_READ_CACHE must be "on" or "off"/,
    );
  });
});
