import { describe, expect, it } from 'vitest';
import {
  HTTP_5XX_MIN_ERRORS,
  HTTP_5XX_THRESHOLD,
  HTTP_5XX_WINDOW_MINUTES,
  http5xx,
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
});
