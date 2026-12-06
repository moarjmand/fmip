import { describe, expect, it } from 'vitest';
import {
  type FollowedFixture,
  FOLLOW_MAX_PER_TICK,
  followDue,
  followIntervalMs,
  followPlan,
  probe,
  resumed,
} from './in-play-follow';

const NOW = new Date('2026-12-09T19:00:00Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

function row(over: Partial<FollowedFixture> = {}): FollowedFixture {
  return {
    fixtureId: over.fixtureId ?? 'f1',
    externalId: over.externalId ?? '1',
    competitionId: 'c',
    status: 'suspended',
    kickoffAt: '2026-10-10T12:00:00Z',
    firstAskedAt: null,
    askedAt: null,
    answeredAt: null,
    answeredStatus: null,
    answeredBy: null,
    ...over,
  };
}

describe('the follow-up of a match held in play past the window (T-2022)', () => {
  it('asks every 15 minutes for a day, hourly to the seventh day, then every three hours', () => {
    expect(followIntervalMs(null, NOW)).toBe(0);
    expect(followIntervalMs(ago(60), NOW)).toBe(15 * 60_000);
    expect(followIntervalMs(ago(24 * 60 - 1), NOW)).toBe(15 * 60_000);
    expect(followIntervalMs(ago(24 * 60), NOW)).toBe(60 * 60_000);
    expect(followIntervalMs(ago(7 * 24 * 60 - 1), NOW)).toBe(60 * 60_000);
    expect(followIntervalMs(ago(7 * 24 * 60), NOW)).toBe(3 * 60 * 60_000);
  });

  it('is due when never asked, or once its interval has passed', () => {
    expect(followDue(row(), NOW)).toBe(true);
    expect(followDue(row({ firstAskedAt: ago(120), askedAt: ago(14) }), NOW)).toBe(false);
    expect(followDue(row({ firstAskedAt: ago(120), askedAt: ago(15) }), NOW)).toBe(true);
    // Two days in: hourly.
    expect(followDue(row({ firstAskedAt: ago(48 * 60), askedAt: ago(30) }), NOW)).toBe(false);
    expect(followDue(row({ firstAskedAt: ago(48 * 60), askedAt: ago(60) }), NOW)).toBe(true);
  });

  it('is back in play only on the live list’s word, and only while it is recent', () => {
    const list = row({ answeredAt: ago(1), answeredStatus: 'live', answeredBy: 'list' });
    expect(resumed(list, NOW)).toBe(true);
    expect(resumed({ ...list, answeredAt: ago(11) }, NOW)).toBe(false);
    expect(resumed({ ...list, answeredStatus: 'suspended' }, NOW)).toBe(false);
    // Its own fixture saying "live" is checked against the list once, not believed.
    const byId = row({
      askedAt: ago(1),
      answeredAt: ago(1),
      answeredStatus: 'live',
      answeredBy: 'fixture',
    });
    expect(resumed(byId, NOW)).toBe(false);
    expect(probe(byId, NOW)).toBe(true);
    expect(probe({ ...byId, askedAt: ago(0) }, NOW), 'the list was asked since').toBe(false);
  });

  it('puts a match back in play in the list every minute, asks the due ones by id, the longest-unasked first, at most ten', () => {
    const back = row({
      fixtureId: 'back',
      askedAt: ago(1),
      firstAskedAt: ago(1),
      answeredAt: ago(1),
      answeredStatus: 'live',
      answeredBy: 'list',
    });
    const waiting = row({ fixtureId: 'waiting', firstAskedAt: ago(60), askedAt: ago(5) });
    const due = Array.from({ length: 12 }, (_, i) =>
      row({ fixtureId: `due-${i}`, firstAskedAt: ago(600), askedAt: ago(20 + i) }),
    );
    const plan = followPlan([back, waiting, ...due], NOW);
    expect(plan.inList.map((f) => f.fixtureId)).toEqual(['back']);
    expect(plan.byId).toHaveLength(FOLLOW_MAX_PER_TICK);
    expect(plan.byId[0]?.fixtureId).toBe('due-11');
    expect(plan.riders.map((f) => f.fixtureId).sort()).toEqual(['due-0', 'due-1', 'waiting']);
  });
});
