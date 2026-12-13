/**
 * Runs the tasks with at most `limit` in flight at once and resolves to their
 * results in the tasks' order, as `Promise.all` would (T-2118). A page whose
 * reads each take a pool connection then holds at most `limit` of the API's
 * few connections, so one page cannot make every other request wait. The
 * first failure rejects; tasks not yet started are not started.
 */
export async function bounded<T extends readonly unknown[]>(
  limit: number,
  tasks: { readonly [K in keyof T]: () => Promise<T[K]> },
): Promise<T> {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError(`limit ${String(limit)} < 1`);
  const all = tasks as readonly (() => Promise<unknown>)[];
  const results: unknown[] = new Array(all.length);
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < all.length) {
      const index = next;
      next += 1;
      const task = all[index] as () => Promise<unknown>;
      try {
        results[index] = await task();
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, all.length) }, worker));
  return results as unknown as T;
}
