import { describe, expect, it } from 'vitest';
import {
  type EndedPost,
  type HeldSlot,
  type NetworkPast,
  LONGEST_DAYS,
  lossCause,
  roomFor,
  slotWindows,
} from './social-outcomes';
import { dueSlot } from './social-rules';

/** London is an hour ahead of UTC on these days: the slots are at 07:30, 11:00, 15:30, 18:00, 20:45. */
const at = (time: string, day = '2051-06-14'): Date => new Date(`${day}T${time}:00Z`);
const held = (slot: number, time: string, day = '2051-06-14'): HeldSlot => ({
  post_day: day,
  slot,
  taken_at: at(time, day),
});

const post = (more: Partial<EndedPost> = {}): EndedPost => ({
  state: 'expired',
  approved_at: at('12:00'),
  expires_at: at('17:00'),
  last_error: 'its validity ended',
  network_refused: false,
  ...more,
});
const past = (more: Partial<NetworkPast> = {}): NetworkPast => ({
  held: [],
  limit: { posts: 5, since: at('00:00') },
  down_since: null,
  ...more,
});

describe('the publishing times a post had (T-2332, D-601)', () => {
  it('run from one to the next, the last to the quiet hours, as the publisher gives them out', () => {
    const windows = slotWindows(at('07:00'), at('12:00', '2051-06-15'));
    expect(windows.map((w) => [w.day, w.slot])).toEqual([
      ...[1, 2, 3, 4, 5].map((slot) => ['2051-06-14', slot]),
      ['2051-06-15', 1],
      ['2051-06-15', 2],
    ]);
    // Every five minutes of the day: a window is open exactly when the publisher has a slot to give.
    for (let t = at('00:00').getTime(); t < at('23:55').getTime(); t += 300_000) {
      const now = new Date(t);
      const open = windows.find((w) => w.from <= now && now < w.to);
      const due = dueSlot(now, []);
      expect([open?.day, open?.slot], now.toISOString()).toEqual([due?.post_day, due?.slot]);
    }
  });

  it('are the same five on the days the clock changes', () => {
    // 26 March and 29 October 2051.
    for (const day of ['2051-03-26', '2051-10-29']) {
      const windows = slotWindows(at('00:00', day), at('23:30', day));
      expect(windows.filter((w) => w.day === day).map((w) => w.slot)).toEqual([1, 2, 3, 4, 5]);
    }
    expect(slotWindows(at('12:00'), at('12:00'))).toEqual([]);
  });

  it('are looked for over a month at most, whatever a row says of its end', () => {
    const windows = slotWindows(at('07:00'), at('07:00', '2200-01-01'));
    expect(windows).toHaveLength(LONGEST_DAYS * 5);
  });
});

describe('why an approved post never went out (T-2332, D-601)', () => {
  it('too late: no time was left, or every one was already taken', () => {
    // Between the last slot's end and the next morning.
    expect(lossCause(post({ approved_at: at('22:05'), expires_at: at('23:30') }), past())).toBe(
      'too_late',
    );
    // Slot 2, the one under way at approval, had been taken an hour before.
    expect(lossCause(post({ expires_at: at('15:00') }), past({ held: [held(2, '11:00')] }))).toBe(
      'too_late',
    );
  });

  it('crowded: others took what was left after it was approved', () => {
    expect(lossCause(post(), past({ held: [held(2, '11:00'), held(3, '15:30')] }))).toBe('crowded');
  });

  it('the day was full: a time was free, and the limit reached', () => {
    const two = [held(1, '07:30'), held(2, '11:00')];
    const limited = { posts: 2, since: at('00:00', '2051-06-01') };
    expect(lossCause(post(), past({ held: two, limit: limited }))).toBe('day_full');
    // Before there was a limit, that was not why.
    expect(
      lossCause(post(), past({ held: two, limit: { posts: 2, since: at('00:00', '2051-06-20') } })),
    ).toBe('not_recorded');
    // One taken only after the free time had passed did not fill the day.
    expect(
      lossCause(
        post({ expires_at: at('15:00') }),
        past({ held: [held(1, '07:30'), held(5, '20:45')], limit: limited }),
      ),
    ).toBe('not_recorded');
  });

  it('not connected: only when it is known to have been so at every free time', () => {
    expect(lossCause(post(), past({ down_since: at('09:00') }))).toBe('not_connected');
    // Known only since the second of its two free times.
    expect(lossCause(post(), past({ down_since: at('16:00') }))).toBe('not_recorded');
    expect(lossCause(post(), past())).toBe('not_recorded');
  });

  it('what was recorded of its end comes first', () => {
    expect(lossCause(post({ state: 'superseded', last_error: null }), past())).toBe(
      'forecast_changed',
    );
    expect(
      lossCause(post({ last_error: 'a gate failed at publishing: fixture_status' }), past()),
    ).toBe('check_failed');
    expect(lossCause(post({ network_refused: true }), past())).toBe('network_refused');
  });
});

describe('how many of those waiting can still go (T-2332, D-601)', () => {
  const day = (time: string) => at(time);

  it('one for each free time, the first to end first', () => {
    // Slots 2 (under way), 3 and 4 before 19:00: four posts, three times.
    const ends = [day('19:00'), day('19:00'), day('19:00'), day('19:00')];
    expect(roomFor(ends, day('12:00'), [], 5)).toBe(3);
    // One ends before the next time: it can only take the one under way.
    expect(roomFor([day('15:00'), day('15:00'), day('19:00')], day('12:00'), [], 5)).toBe(2);
    expect(roomFor([day('19:00'), day('15:00')], day('12:00'), [], 5)).toBe(2);
  });

  it('within the times already taken and the limit of each day', () => {
    const ends = Array.from({ length: 9 }, () => at('12:00', '2051-06-15'));
    // Two left today of the limit of three, and two times tomorrow before they end.
    expect(roomFor(ends, day('12:00'), [held(1, '07:30')], 3)).toBe(4);
    expect(roomFor(ends, day('12:00'), [held(1, '07:30'), held(2, '11:00')], 2)).toBe(2);
  });

  it('none for a post that has ended, or for none', () => {
    expect(roomFor([], day('12:00'), [], 5)).toBe(0);
    expect(roomFor([day('11:00')], day('12:00'), [], 5)).toBe(0);
    expect(roomFor([day('23:30')], day('22:10'), [], 5)).toBe(0);
  });
});
