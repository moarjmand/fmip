import { describe, expect, it } from 'vitest';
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
