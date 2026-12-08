import type { ForecastVersion } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import { probabilitiesBefore } from './internal/difficulty';
import { RATING_FORMULA_V1, inputsHash, type RatingInput } from './internal/formula';

const version = (computedAt: string, home: number): ForecastVersion =>
  ({
    computed_at: computedAt,
    probabilities: { home, draw: (1 - home) / 2, away: (1 - home) / 2 },
  }) as ForecastVersion;

/** The SQL's `LEAST(first_live_at, kickoff_at)`, for the cases below. */
const cutOf = (firstLiveAt: string | null, kickoffAt: string): string =>
  firstLiveAt === null || Date.parse(kickoffAt) <= Date.parse(firstLiveAt)
    ? kickoffAt
    : firstLiveAt;

describe('difficulty at the cut (T-2062, sec-2026-12-08-02)', () => {
  // First in play at 15:00, stopped, then postponed to a kick-off two days on.
  const firstLiveAt = '2026-12-01T15:00:00.000Z';
  const newKickoff = '2026-12-03T15:00:00.000Z';
  const versions = [
    version('2026-11-30T09:00:00.000Z', 0.5),
    version('2026-12-01T14:00:00.000Z', 0.6),
    version('2026-12-02T10:00:00.000Z', 0.9),
  ];

  it('counts the last forecast before the first in-play moment, not one made after it', () => {
    const cut = cutOf(firstLiveAt, newKickoff);
    expect(cut).toBe(firstLiveAt);
    expect(probabilitiesBefore(versions, cut)?.get('home')).toBe(0.6);
    // What reading the rewritten kick-off would have picked: the after-play forecast.
    expect(probabilitiesBefore(versions, newKickoff)?.get('home')).toBe(0.9);
  });

  it('cuts at kick-off when first_live_at was stamped after it: no forecast made after kick-off counts', () => {
    // A finished match played before D-493, its first_live_at stamped late by the trigger.
    const kickoff = '2026-11-20T15:00:00.000Z';
    const lateStamp = '2026-12-07T16:06:08.000Z';
    const history = [
      version('2026-11-20T10:00:00.000Z', 0.55),
      version('2026-11-20T15:30:00.000Z', 0.95),
    ];
    const cut = cutOf(lateStamp, kickoff);
    expect(cut).toBe(kickoff);
    expect(probabilitiesBefore(history, cut)?.get('home')).toBe(0.55);
    // What settlement's COALESCE would have picked: the in-play forecast.
    expect(probabilitiesBefore(history, lateStamp)?.get('home')).toBe(0.95);
    // Never in play: the kick-off.
    expect(cutOf(null, kickoff)).toBe(kickoff);
  });

  it('is strict at the cut, and null when the model said nothing in time', () => {
    expect(probabilitiesBefore([version(firstLiveAt, 0.7)], firstLiveAt)).toBeNull();
    expect(probabilitiesBefore([], firstLiveAt)).toBeNull();
    expect(
      probabilitiesBefore(
        [{ computed_at: '2026-11-30T09:00:00.000Z', probabilities: null } as ForecastVersion],
        firstLiveAt,
      ),
    ).toBeNull();
  });

  it('skips a version without probabilities and keeps the earlier one', () => {
    const withGap = [
      version('2026-11-30T09:00:00.000Z', 0.4),
      { computed_at: '2026-12-01T10:00:00.000Z', probabilities: null } as ForecastVersion,
    ];
    expect(probabilitiesBefore(withGap, firstLiveAt)?.get('home')).toBe(0.4);
  });

  it('compares instants, not strings: an offset or a fraction-less time is read as the same moment', () => {
    const offset = [version('2026-12-01T16:30:00+02:00', 0.3)]; // 14:30 UTC
    expect(probabilitiesBefore(offset, firstLiveAt)?.get('home')).toBe(0.3);
    expect(probabilitiesBefore(offset, '2026-12-01T14:30:00Z')).toBeNull();
  });
});

describe('the inputs hash carries the difficulty (T-2062)', () => {
  const input = (difficulty: number | null): RatingInput => ({
    settlementId: 's0001',
    settledAt: '2026-12-01T17:00:00.000Z',
    correct: true,
    scorePredicted: false,
    scoreCorrect: null,
    confidence: 3,
    difficulty,
  });
  const hash = (difficulty: number | null) => inputsHash([input(difficulty)], RATING_FORMULA_V1);

  it('changes when the difficulty moves, over the same settlement ids', () => {
    expect(hash(0.6)).not.toBe(hash(0.9));
    expect(hash(0.6)).not.toBe(hash(null));
  });

  it('is the same below the 4th decimal, and stable for the same inputs', () => {
    expect(hash(0.60001)).toBe(hash(0.6));
    expect(hash(0.6)).toBe(hash(0.6));
    expect(hash(null)).toBe(hash(null));
  });
});
