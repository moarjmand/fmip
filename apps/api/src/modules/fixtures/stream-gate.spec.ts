import { afterEach, describe, expect, it, vi } from 'vitest';
import { POLL_FRESH_MS, POLL_KEYS_KEPT, PollSnapshots } from './internal/poll-snapshots';
import {
  DEFAULT_SSE_MAX_CLIENTS,
  REFUSAL_LOG_EVERY_MS,
  type RefusalLine,
  StreamGate,
  streamCeilingFromEnv,
} from './internal/stream-gate';

describe('SSE_MAX_CLIENTS (T-2045, D-494)', () => {
  it('defaults to 1500, reads a whole number, and 0 is no ceiling', () => {
    expect(DEFAULT_SSE_MAX_CLIENTS).toBe(1500);
    expect(streamCeilingFromEnv(undefined)).toBe(1500);
    expect(streamCeilingFromEnv('  ')).toBe(1500);
    expect(streamCeilingFromEnv('40')).toBe(40);
    expect(streamCeilingFromEnv('0')).toBeNull();
  });

  it('refuses anything else at boot', () => {
    for (const bad of ['-1', '1.5', 'lots', '1e3']) {
      expect(() => streamCeilingFromEnv(bad)).toThrow(/SSE_MAX_CLIENTS/);
    }
  });
});

describe('StreamGate', () => {
  const gate = (ceiling: number | null, clock = { at: 0 }) => {
    const lines: RefusalLine[] = [];
    const g = new StreamGate(
      ceiling,
      (line) => lines.push(line),
      () => clock.at,
    );
    return { g, lines, clock };
  };

  it('admits up to the ceiling, refuses past it, and admits again once a slot is given back', () => {
    const { g } = gate(2);
    const a = g.enter();
    const b = g.enter();
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(g.clients).toBe(2);
    expect(g.enter()).toBeNull();
    expect(g.refused).toBe(1);
    a?.();
    a?.(); // giving the same slot back twice counts once
    expect(g.clients).toBe(1);
    expect(g.enter()).not.toBeNull();
    expect(g.clients).toBe(2);
  });

  it('without a ceiling admits every stream', () => {
    const { g } = gate(null);
    for (let i = 0; i < 5000; i += 1) expect(g.enter()).not.toBeNull();
    expect(g.refused).toBe(0);
  });

  it('logs one line a minute at most, counting the refusals in between', () => {
    const { g, lines, clock } = gate(1);
    g.enter();
    expect(g.enter()).toBeNull();
    expect(lines).toEqual([{ ceiling: 1, clients: 1, refused_since_last: 1, refused_total: 1 }]);
    for (let i = 0; i < 99; i += 1) {
      clock.at += 100;
      g.enter();
    }
    expect(lines).toHaveLength(1);
    clock.at = REFUSAL_LOG_EVERY_MS;
    g.enter();
    expect(lines).toHaveLength(2);
    expect(lines[1]).toEqual({
      ceiling: 1,
      clients: 1,
      refused_since_last: 100,
      refused_total: 101,
    });
  });
});

describe('PollSnapshots (rev-2026-12-07-08)', () => {
  it('reads a key once per POLL_FRESH_MS, keeps no failed read, and forgets the oldest key', async () => {
    const clock = { at: 0 };
    const polls = new PollSnapshots(() => clock.at);
    let reads = 0;
    const render = () => {
      reads += 1;
      return Promise.resolve(`read ${String(reads)}`);
    };
    expect(await polls.event('a', render)).toBe('read 1');
    clock.at = POLL_FRESH_MS - 1;
    expect(await polls.event('a', render)).toBe('read 1');
    clock.at = POLL_FRESH_MS;
    expect(await polls.event('a', render)).toBe('read 2');

    await expect(polls.event('b', () => Promise.reject(new Error('down')))).rejects.toThrow();
    expect(await polls.event('b', render)).toBe('read 3');

    for (let i = 0; i < POLL_KEYS_KEPT + 5; i += 1) await polls.event(`k${String(i)}`, render);
    expect(polls.size).toBe(POLL_KEYS_KEPT);
  });

  describe('no copy outlives its window (rev-2026-12-07-12)', () => {
    afterEach(() => vi.useRealTimers());

    it('sweeps the expired copies on the next call', async () => {
      const clock = { at: 0 };
      const polls = new PollSnapshots(() => clock.at);
      for (let i = 0; i < 50; i += 1)
        await polls.event(`k${String(i)}`, () => Promise.resolve('x'));
      clock.at = POLL_FRESH_MS - 1;
      await polls.event('late', () => Promise.resolve('x'));
      expect(polls.size).toBe(51);
      clock.at = POLL_FRESH_MS;
      await polls.event('fresh', () => Promise.resolve('x'));
      // The fifty from time 0 are gone; `late` (4.999 s) and `fresh` remain.
      expect(polls.size).toBe(2);
    });

    it('is empty once the window has passed with no call at all', async () => {
      vi.useFakeTimers();
      const polls = new PollSnapshots();
      for (let i = 0; i < 100; i += 1)
        await polls.event(`k${String(i)}`, () => Promise.resolve('x'));
      vi.advanceTimersByTime(POLL_FRESH_MS / 2);
      await polls.event('later', () => Promise.resolve('x'));
      // The timer, not a call, empties it: read through the private map.
      const kept = (polls as unknown as { kept: Map<string, unknown> }).kept;
      expect(kept.size).toBe(101);
      vi.advanceTimersByTime(POLL_FRESH_MS / 2);
      expect(kept.size).toBe(1);
      vi.advanceTimersByTime(POLL_FRESH_MS / 2);
      expect(kept.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
