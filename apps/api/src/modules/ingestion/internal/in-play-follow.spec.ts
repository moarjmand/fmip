import { describe, expect, it } from 'vitest';
import {
  type FollowedFixture,
  FOLLOW_MAX_PER_TICK,
  followDue,
  followIntervalMs,
  followPhase,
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
  it('asks every 15 minutes for 3 days of asks, every 30 minutes to the 21st day, then every 3 hours', () => {
    const day = 24 * 60;
    expect(followIntervalMs(null, NOW)).toBe(0);
    expect(followIntervalMs(ago(60), NOW)).toBe(15 * 60_000);
    expect(followIntervalMs(ago(3 * day - 1), NOW)).toBe(15 * 60_000);
    expect(followIntervalMs(ago(3 * day), NOW)).toBe(30 * 60_000);
    expect(followIntervalMs(ago(21 * day - 1), NOW)).toBe(30 * 60_000);
    expect(followIntervalMs(ago(21 * day), NOW)).toBe(3 * 60 * 60_000);
    // Suspended: every 15 minutes through the first 7 days of asks.
    expect(followIntervalMs(ago(7 * day - 1), NOW, 'suspended')).toBe(15 * 60_000);
    expect(followIntervalMs(ago(7 * day), NOW, 'suspended')).toBe(30 * 60_000);
    expect(followIntervalMs(ago(21 * day), NOW, 'suspended')).toBe(3 * 60 * 60_000);
  });

  it('is due when never asked, or once its interval has passed', () => {
    expect(followDue(row(), NOW)).toBe(true);
    expect(followDue(row({ firstAskedAt: ago(120), askedAt: ago(14) }), NOW)).toBe(false);
    expect(followDue(row({ firstAskedAt: ago(120), askedAt: ago(15) }), NOW)).toBe(true);
    // Five days in: every 30 minutes if live, still every 15 if suspended.
    const fiveDays = { firstAskedAt: ago(5 * 24 * 60) };
    expect(followDue(row({ ...fiveDays, status: 'live', askedAt: ago(29) }), NOW)).toBe(false);
    expect(followDue(row({ ...fiveDays, status: 'live', askedAt: ago(30) }), NOW)).toBe(true);
    expect(followDue(row({ ...fiveDays, askedAt: ago(14) }), NOW)).toBe(false);
    expect(followDue(row({ ...fiveDays, askedAt: ago(15) }), NOW)).toBe(true);
    // A month in: every 3 hours.
    expect(followDue(row({ firstAskedAt: ago(30 * 24 * 60), askedAt: ago(179) }), NOW)).toBe(false);
    expect(followDue(row({ firstAskedAt: ago(30 * 24 * 60), askedAt: ago(180) }), NOW)).toBe(true);
  });

  it('asks a suspended match every 5 minutes from 30 minutes before its moved kick-off until it is over', () => {
    const at = (minutesAhead: number) =>
      new Date(NOW.getTime() + minutesAhead * 60_000).toISOString();
    // Weeks of asks behind it, its kick-off moved to 40 minutes ahead: nothing yet.
    const moved = row({ kickoffAt: at(40), firstAskedAt: ago(40 * 24 * 60), askedAt: ago(170) });
    expect(followPhase(moved, NOW)).toBe('ahead');
    expect(followDue(moved, NOW)).toBe(false);
    // From 30 minutes before: every 5 minutes, first in the plan.
    const soon = { ...moved, kickoffAt: at(30) };
    expect(followPhase(soon, NOW)).toBe('restart');
    expect(followDue({ ...soon, askedAt: ago(4) }, NOW)).toBe(false);
    expect(followDue({ ...soon, askedAt: ago(5) }, NOW)).toBe(true);
    // Past its kick-off and still suspended: still every 5 minutes, within the window.
    expect(followPhase({ ...moved, kickoffAt: ago(60) }, NOW)).toBe('restart');
    expect(followPhase({ ...moved, kickoffAt: ago(211) }, NOW)).toBe('past');
    // Live is the live list's every minute, not a restart.
    expect(followPhase({ ...soon, status: 'live' }, NOW)).toBe('past');
    const old = Array.from({ length: 12 }, (_, i) =>
      row({ fixtureId: `old-${i}`, firstAskedAt: ago(600), askedAt: ago(200 + i) }),
    );
    const plan = followPlan([...old, { ...soon, fixtureId: 'restart', askedAt: ago(5) }], NOW);
    expect(plan.byId[0]?.fixtureId).toBe('restart');
    expect(plan.byId).toHaveLength(FOLLOW_MAX_PER_TICK);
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
