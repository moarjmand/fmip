import { describe, expect, it } from 'vitest';
import {
  crowdRevealed,
  formToSubmission,
  isLocked,
  pendingPickReadable,
  picksLocked,
} from './prediction-form';

const form = (entries: [string, string][]): FormData => {
  const data = new FormData();
  for (const [k, v] of entries) data.append(k, v);
  return data;
};

describe('formToSubmission', () => {
  it('shapes a full form into the request', () => {
    expect(
      formToSubmission(
        form([
          ['outcome', 'home'],
          ['score_home', '2'],
          ['score_away', '1'],
          ['confidence', '4'],
          ['reason_tags', 'form'],
          ['reason_tags', 'home_advantage'],
          ['explanation', '  Anfield.  '],
        ]),
      ),
    ).toEqual({
      outcome: 'home',
      score: { home: 2, away: 1 },
      confidence: 4,
      reason_tags: ['form', 'home_advantage'],
      explanation: 'Anfield.',
    });
  });

  it('leaves the score out unless both goals are given, and drops unknown tags', () => {
    expect(
      formToSubmission(
        form([
          ['outcome', 'draw'],
          ['score_home', '1'],
          ['confidence', '3'],
          ['reason_tags', 'luck'],
        ]),
      ),
    ).toEqual({ outcome: 'draw', score: null, confidence: 3, reason_tags: [], explanation: null });
  });

  it('keeps a carried score only with the outcome it was given for (T-1738)', () => {
    const carried = (outcome: string) =>
      formToSubmission(
        form([
          ['outcome', outcome],
          ['score_for', 'home'],
          ['score_home', '2'],
          ['score_away', '1'],
          ['confidence', '4'],
        ]),
      ).score;
    // The same outcome tapped again: the stored score stands.
    expect(carried('home')).toEqual({ home: 2, away: 1 });
    // Another outcome: 2-1 no longer agrees with it, so it is dropped.
    expect(carried('away')).toBeNull();
    expect(carried('draw')).toBeNull();
  });

  it('forwards a fourth tag so the API can refuse it by name', () => {
    const request = formToSubmission(
      form([
        ['outcome', 'away'],
        ['confidence', '2'],
        ['reason_tags', 'form'],
        ['reason_tags', 'lineup'],
        ['reason_tags', 'tactics'],
        ['reason_tags', 'fatigue'],
        ['reason_tags', 'motivation'],
      ]),
    );
    expect(request.reason_tags).toHaveLength(4);
  });
});

describe('isLocked', () => {
  it('locks at the kick-off instant, not before', () => {
    const kickoff = '2025-01-05T16:30:00.000Z';
    expect(isLocked(kickoff, Date.parse(kickoff) - 1)).toBe(false);
    expect(isLocked(kickoff, Date.parse(kickoff))).toBe(true);
  });
});

describe('picksLocked', () => {
  const kickoff = '2026-12-09T19:00:00Z';
  const before = Date.parse(kickoff) - 60_000;

  it('is the kick-off lock for a scheduled or postponed match, or one without a status', () => {
    expect(picksLocked({ kickoff_at: kickoff, status: 'scheduled' }, before)).toBe(false);
    expect(picksLocked({ kickoff_at: kickoff, status: 'postponed' }, before)).toBe(false);
    expect(picksLocked({ kickoff_at: kickoff }, before)).toBe(false);
    expect(picksLocked({ kickoff_at: kickoff, status: 'scheduled' }, Date.parse(kickoff))).toBe(
      true,
    );
  });

  it('locks any other status whatever the kick-off (T-2026)', () => {
    for (const status of ['live', 'suspended', 'finished', 'abandoned', 'cancelled', 'awarded']) {
      expect(picksLocked({ kickoff_at: kickoff, status }, before)).toBe(true);
    }
  });

  it('locks a match the API says was ever in play, back on the calendar (T-2043)', () => {
    // Rayo v Athletic: suspended in October, scheduled again for 2026-12-09.
    expect(
      picksLocked({ kickoff_at: kickoff, status: 'scheduled', ever_in_play: true }, before),
    ).toBe(true);
    expect(
      picksLocked({ kickoff_at: kickoff, status: 'scheduled', ever_in_play: false }, before),
    ).toBe(false);
  });
});

describe('the crowd share and the pending pick, by the one lock (T-2047, D-493)', () => {
  const kickoff = '2026-12-09T19:00:00.000Z';
  const before = Date.parse('2026-12-08T12:00:00.000Z');
  const resumed = { kickoff_at: kickoff, status: 'scheduled', ever_in_play: true };
  const fresh = { kickoff_at: kickoff, status: 'scheduled', ever_in_play: false };

  it('reveals the crowd share on a match ever in play as at kick-off', () => {
    expect(crowdRevealed(resumed, false, before)).toBe(true);
    expect(crowdRevealed(fresh, false, before)).toBe(false);
    expect(crowdRevealed(fresh, true, before)).toBe(true);
    expect(crowdRevealed(fresh, false, Date.parse(kickoff))).toBe(true);
  });

  it('reads a confirmed member’s pending pick once picks are locked, ever in play included', () => {
    expect(pendingPickReadable(true, resumed, before)).toBe(true);
    expect(pendingPickReadable(true, fresh, before)).toBe(false);
    expect(pendingPickReadable(false, fresh, before)).toBe(true);
    expect(pendingPickReadable(true, fresh, Date.parse(kickoff))).toBe(true);
  });
});
