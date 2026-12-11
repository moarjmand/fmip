import { describe, expect, it } from 'vitest';
import {
  HTTP_5XX_CALM_TICKS,
  HTTP_5XX_MIN_ERRORS,
  HTTP_5XX_THRESHOLD,
  HTTP_5XX_WINDOW_MINUTES,
  http5xx,
  http5xxCalm,
} from './internal/conditions';
import { type Observations, readingsOf } from './internal/readings';

const NOW = new Date('2026-12-10T12:00:30Z');
const since = new Date('2026-12-10T11:56:00Z');

describe('http_5xx (T-2070, D-507)', () => {
  it('judges the share over five minutes: 5 % degraded, 20 % failing', () => {
    expect(HTTP_5XX_WINDOW_MINUTES).toBe(5);
    expect(HTTP_5XX_THRESHOLD).toEqual({ unit: 'percent', degraded: 5, failing: 20 });
    const quiet = http5xx({ answered: 2000, serverErrors: 40, unavailable: 40, since }, NOW);
    expect([quiet.level, quiet.observed]).toEqual(['ok', 2]);
    const raised = http5xx({ answered: 2000, serverErrors: 100, unavailable: 90, since }, NOW);
    expect([raised.key, raised.level, raised.observed]).toEqual(['http_5xx', 'degraded', 5]);
    expect(raised.note).toBe(
      "100 of 2000 API answers in the last 5 min were 5xx (90 of them 503); Caddy's own 502s are not counted here",
    );
    // The busy minutes of 2026-12-09: 619 503s in ten minutes.
    const surge = http5xx({ answered: 900, serverErrors: 310, unavailable: 310, since }, NOW);
    expect(surge.level).toBe('failing');
  });

  it('raises nothing below the minimum count, whatever the share', () => {
    const few = http5xx(
      { answered: 30, serverErrors: HTTP_5XX_MIN_ERRORS - 1, unavailable: 0, since },
      NOW,
    );
    expect(few.level).toBe('ok');
    expect(few.observed).toBe(63.3);
    expect(few.note).toContain('it takes 20 to raise');
    const enough = http5xx(
      { answered: 40, serverErrors: HTTP_5XX_MIN_ERRORS, unavailable: 0, since },
      NOW,
    );
    expect(enough.level).toBe('failing');
  });

  it('is ok with no answers at all, and unknown when unreadable', () => {
    const none = http5xx({ answered: 0, serverErrors: 0, unavailable: 0, since }, NOW);
    expect([none.level, none.observed]).toEqual(['ok', 0]);
    expect(http5xx({ unreadable: 'no counter' }, NOW).level).toBe('unknown');
  });

  it('says how many minutes it saw when the process is younger than the window', () => {
    const young = http5xx(
      { answered: 100, serverErrors: 0, unavailable: 0, since: new Date('2026-12-10T11:58:30Z') },
      NOW,
    );
    expect(young.note).toContain('in the last 2 min');
  });

  it('is read through readingsOf only when the probe gave the counts', () => {
    const base: Observations = {
      ingest: [],
      live: [],
      budget: { requestsToday: 0, budget: null },
      queues: [],
      model: { configured: false },
      delivery: { email: { configured: false }, push: { configured: false } },
      dataQuality: { open: 0, sweptAt: NOW },
      backups: { unreadable: 'not read here' },
    };
    const keys = (seen: Observations): string[] =>
      readingsOf(seen, new Map(), NOW, []).map((r) => r.key);
    expect(keys(base)).not.toContain('http_5xx');
    const readings = readingsOf(
      { ...base, http: { answered: 1000, serverErrors: 300, unavailable: 300, since } },
      new Map(),
      NOW,
      [],
    );
    expect(readings.find((r) => r.key === 'http_5xx')?.level).toBe('failing');
  });

  it('holds a raised condition until two calm ticks in a row, around the floor of 20 (T-2071)', () => {
    expect(HTTP_5XX_CALM_TICKS).toBe(2);
    // A night's trickle: about four 5xx a minute in 60 answers, the window rocking around 20.
    const errorsPerTick = [19, 21, 19, 21, 20, 12, 9, 11, 9, 8, 25];
    let previous: { level: 'ok' | 'degraded' | 'failing' | 'unknown' } | null = null;
    let calmTicks = 0;
    const levels: string[] = [];
    for (const serverErrors of errorsPerTick) {
      const seen = { answered: 300, serverErrors, unavailable: 0, since };
      calmTicks = http5xxCalm(seen) ? calmTicks + 1 : 0;
      const r = http5xx({ ...seen, calmTicks }, NOW, previous);
      levels.push(r.level);
      previous = { level: r.level };
    }
    expect(levels).toEqual([
      'ok', // 19: below the floor, never raised
      'degraded', // 21 of 300, 7 %: raised
      'degraded', // 19: below the floor, held (not calm: 10 or more)
      'degraded',
      'degraded',
      'degraded', // 12: still not calm
      'degraded', // 9: calm, one tick
      'degraded', // 11: not calm, the count starts again
      'degraded', // 9: calm, one tick
      'ok', // 8: calm, two in a row: recovered
      'degraded', // 25 of 300, 8.3 %: raised again, a new incident
    ]);
  });

  it('calls a window calm under half of either line', () => {
    expect(http5xxCalm({ answered: 1000, serverErrors: 9 })).toBe(true);
    expect(http5xxCalm({ answered: 1000, serverErrors: 24 })).toBe(true); // 2.4 %
    expect(http5xxCalm({ answered: 1000, serverErrors: 25 })).toBe(false);
    expect(http5xxCalm({ answered: 100, serverErrors: 10 })).toBe(false);
  });

  it('keeps a stored level through a restart until the new process has seen two calm ticks', () => {
    const quiet = { answered: 500, serverErrors: 0, unavailable: 0, since };
    expect(http5xx({ ...quiet, calmTicks: 1 }, NOW, { level: 'failing' }).level).toBe('degraded');
    expect(http5xx({ ...quiet, calmTicks: 2 }, NOW, { level: 'failing' }).level).toBe('ok');
    expect(http5xx({ ...quiet, calmTicks: 0 }, NOW, null).level).toBe('ok');
  });
});
