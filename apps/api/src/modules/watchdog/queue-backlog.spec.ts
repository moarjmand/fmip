import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QUEUE_BACKLOG,
  queueBacklog,
  queueBacklogFromEnv,
  queueBacklogThreshold,
} from './internal/conditions';
import { type Observations, readingsOf } from './internal/readings';
import type { StoredCondition } from './internal/transition';

const NOW = new Date('2026-12-08T12:00:00Z');
const minutesAgo = (m: number): Date => new Date(NOW.getTime() - m * 60_000);
const SETTINGS = { jobs: 200, minutes: 10 };

describe('backlog:<queue> settings (T-2045, D-494)', () => {
  it('defaults to 200 jobs for 10 minutes and reads both env values', () => {
    expect(queueBacklogFromEnv({})).toEqual(DEFAULT_QUEUE_BACKLOG);
    expect(DEFAULT_QUEUE_BACKLOG).toEqual({ jobs: 200, minutes: 10 });
    expect(
      queueBacklogFromEnv({
        WATCHDOG_QUEUE_BACKLOG_JOBS: '50',
        WATCHDOG_QUEUE_BACKLOG_MINUTES: ' 5 ',
      }),
    ).toEqual({ jobs: 50, minutes: 5 });
  });

  it('refuses a value that is not a whole number above zero', () => {
    for (const bad of ['0', '-3', '2.5', 'many']) {
      expect(() => queueBacklogFromEnv({ WATCHDOG_QUEUE_BACKLOG_JOBS: bad })).toThrow(
        /WATCHDOG_QUEUE_BACKLOG_JOBS/,
      );
      expect(() => queueBacklogFromEnv({ WATCHDOG_QUEUE_BACKLOG_MINUTES: bad })).toThrow(
        /WATCHDOG_QUEUE_BACKLOG_MINUTES/,
      );
    }
  });

  it('is degraded after the minutes and failing at three times as long', () => {
    expect(queueBacklogThreshold(SETTINGS)).toEqual({
      unit: 'seconds',
      degraded: 600,
      failing: 1800,
    });
  });
});

describe('backlog:<queue>', () => {
  it('is ok below the line, whatever the delayed jobs of the schedulers', () => {
    const reading = queueBacklog(
      'ingestion',
      { waiting: 3, delayed: 15, overSince: null },
      NOW,
      SETTINGS,
    );
    expect(reading).toMatchObject({ key: 'backlog:ingestion', level: 'ok', observed: 0 });
    expect(reading.note).toContain('18 jobs (3 waiting, 15 delayed)');
  });

  it('is ok over the line until it has held for the minutes, then degraded, then failing', () => {
    const at = (m: number) =>
      queueBacklog('news', { waiting: 150, delayed: 60, overSince: minutesAgo(m) }, NOW, SETTINGS);
    expect(at(9).level).toBe('ok');
    expect(at(9).observed).toBe(540);
    expect(at(10)).toMatchObject({ level: 'degraded', observed: 600 });
    expect(at(29).level).toBe('degraded');
    expect(at(30)).toMatchObject({ level: 'failing', observed: 1800 });
    expect(at(30).note).toContain('210 jobs (150 waiting, 60 delayed), at or above 200 since');
  });

  it('keeps a stored degraded or failing level across a restart instead of recovering', () => {
    // The process restarted a minute ago: it has seen the backlog for one minute only.
    const seen = { waiting: 400, delayed: 0, overSince: minutesAgo(1) };
    const degradedSince = minutesAgo(5); // degraded for five minutes: the backlog began 15 ago
    expect(
      queueBacklog('news', seen, NOW, SETTINGS, { level: 'degraded', since: degradedSince }),
    ).toMatchObject({ level: 'degraded', observed: 900 });
    const failingSince = minutesAgo(2); // failing for two minutes: the backlog began 32 ago
    expect(
      queueBacklog('news', seen, NOW, SETTINGS, { level: 'failing', since: failingSince }),
    ).toMatchObject({ level: 'failing', observed: 1920 });
    // An `ok` stored level carries nothing.
    expect(
      queueBacklog('news', seen, NOW, SETTINGS, { level: 'ok', since: minutesAgo(60) }).level,
    ).toBe('ok');
  });

  it('a drained queue recovers on the tick it drains', () => {
    expect(
      queueBacklog('news', { waiting: 10, delayed: 0, overSince: null }, NOW, SETTINGS, {
        level: 'failing',
        since: minutesAgo(5),
      }).level,
    ).toBe('ok');
  });

  it('is unknown when the queue cannot be read', () => {
    expect(
      queueBacklog('news', { unreadable: 'REDIS_URL is not set' }, NOW, SETTINGS),
    ).toMatchObject({ level: 'unknown', observed: null, note: 'REDIS_URL is not set' });
  });
});

describe('backlog:<queue> through readingsOf', () => {
  const base: Observations = {
    ingest: [],
    live: [],
    budget: { requestsToday: 0, budget: null },
    queues: [{ queue: 'ingestion', failedLastHour: 0 }],
    model: { configured: false },
    delivery: { email: { configured: false }, push: { configured: false } },
    dataQuality: { open: 0, sweptAt: NOW },
    backups: { unreadable: 'not read here' },
  };

  it('reads nothing when the probe gave no depths', () => {
    const keys = readingsOf(base, new Map(), NOW, []).map((r) => r.key);
    expect(keys.some((k) => k.startsWith('backlog:'))).toBe(false);
  });

  it('gives one reading per queue beside its failures, carrying the stored level', () => {
    const stored: StoredCondition = {
      key: 'backlog:news',
      level: 'degraded',
      since: minutesAgo(5),
      observed: 600,
      incidentId: 7,
    };
    const readings = readingsOf(
      {
        ...base,
        backlog: {
          settings: SETTINGS,
          queues: [
            { queue: 'ingestion', waiting: 0, delayed: 14, overSince: null },
            { queue: 'news', waiting: 500, delayed: 0, overSince: minutesAgo(1) },
            { queue: 'watchdog', unreadable: 'connection refused' },
          ],
        },
      },
      new Map([['backlog:news', stored]]),
      NOW,
      [],
    );
    const backlog = readings.filter((r) => r.key.startsWith('backlog:'));
    expect(backlog.map((r) => [r.key, r.level])).toEqual([
      ['backlog:ingestion', 'ok'],
      ['backlog:news', 'degraded'],
      ['backlog:watchdog', 'unknown'],
    ]);
  });
});
