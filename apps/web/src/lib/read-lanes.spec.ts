import { describe, expect, it } from 'vitest';
import { PAGE_READ_LANES, readLanes } from './read-lanes';

/** A read a test ends by hand. */
function held<T>() {
  let end!: (value: T) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<T>((resolve, reject) => {
    end = resolve;
    fail = reject;
  });
  return { promise, end, fail };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('readLanes (T-2227)', () => {
  it('starts at most the limit, then the rest in the order asked', async () => {
    const run = readLanes(2);
    const reads = Array.from({ length: 5 }, () => held<number>());
    const started: number[] = [];
    const answers = reads.map((read, i) =>
      run(() => {
        started.push(i);
        return read.promise;
      }),
    );
    await settle();
    expect(started).toEqual([0, 1]);
    reads[1]!.end(1);
    await settle();
    expect(started).toEqual([0, 1, 2]);
    reads[0]!.end(0);
    reads[2]!.end(2);
    await settle();
    expect(started).toEqual([0, 1, 2, 3, 4]);
    reads[4]!.end(4);
    reads[3]!.end(3);
    expect(await Promise.all(answers)).toEqual([0, 1, 2, 3, 4]);
  });

  it('gives the place of a failed read to the next, and passes the failure on', async () => {
    const run = readLanes(1);
    const failing = run(() => Promise.reject(new Error('no')));
    const throwing = run(() => {
      throw new Error('at once');
    });
    const after = run(() => Promise.resolve('answered'));
    await expect(failing).rejects.toThrow('no');
    await expect(throwing).rejects.toThrow('at once');
    expect(await after).toBe('answered');
    expect(await run(() => Promise.resolve('later'))).toBe('later');
  });

  it('never exceeds the limit when a read is asked for as another ends', async () => {
    const run = readLanes();
    let open = 0;
    let most = 0;
    const read = async () => {
      open += 1;
      most = Math.max(most, open);
      await settle();
      open -= 1;
    };
    await Promise.all(Array.from({ length: 30 }, () => run(read).then(() => run(read))));
    expect(most).toBe(PAGE_READ_LANES);
    expect(open).toBe(0);
  });

  it('starts a read that has waited its time, and counts it (an API that hangs)', async () => {
    const run = readLanes(1, 20);
    const stuck = held<string>();
    const late = held<string>();
    const first = run(() => stuck.promise);
    let started = false;
    const second = run(() => {
      started = true;
      return late.promise;
    });
    await settle();
    expect(started).toBe(false);
    await expect.poll(() => started).toBe(true);
    // Two are open over a limit of one: the end of one gives no place away.
    let third = false;
    const last = run(async () => {
      third = true;
    });
    stuck.end('first');
    expect(await first).toBe('first');
    expect(third).toBe(false);
    late.end('second');
    expect(await second).toBe('second');
    await last;
    expect(third).toBe(true);
  });

  it('refuses a limit that would hold every read for ever', () => {
    expect(() => readLanes(0)).toThrow(RangeError);
    expect(() => readLanes(1.5)).toThrow(RangeError);
  });
});
