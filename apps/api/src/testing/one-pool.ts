import type { Pool, PoolClient } from 'pg';

/** A pool that is one connection, whose own transactions are steps inside ours. */
export function onePool(client: PoolClient): Pool {
  const query = (text: unknown, ...rest: unknown[]): unknown => {
    const sql = typeof text === 'string' ? text : ((text as { text?: string }).text ?? '');
    const run = client.query.bind(client) as (...args: unknown[]) => unknown;
    if (/^\s*(BEGIN|START\s+TRANSACTION)\b/i.test(sql)) return run('SAVEPOINT held');
    if (/^\s*COMMIT\b/i.test(sql)) return run('RELEASE SAVEPOINT held');
    if (/^\s*ROLLBACK\s*;?\s*$/i.test(sql)) return run('ROLLBACK TO SAVEPOINT held');
    return run(text, ...rest);
  };
  const held = new Proxy(client, {
    get: (target, name) => {
      if (name === 'query') return query;
      if (name === 'release') return () => undefined;
      const value = Reflect.get(target, name) as unknown;
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
  return {
    query,
    connect: () => Promise.resolve(held),
    end: () => Promise.resolve(),
    on: () => undefined,
    options: { max: 1 },
    totalCount: 1,
    idleCount: 0,
    waitingCount: 0,
  } as unknown as Pool;
}
