import { describe, expect, it } from 'vitest';
import { scoreUnclear, withheldScore, type StoredLines } from './stored-lines';

// T-2011, D-481: the lists that read a score in their own SQL judge it by the
// read model's guard (D-414), not a copy of it.
const row = (over: Partial<StoredLines>): StoredLines => ({
  status: 'finished',
  cur_home: null,
  cur_away: null,
  ft_home: null,
  ft_away: null,
  et_home: null,
  et_away: null,
  ...over,
});

describe('scoreUnclear', () => {
  it('flags Pafos v Hajduk: current 2-0, ninety 4-0, extra time 2-0', () => {
    expect(
      scoreUnclear(
        row({ cur_home: 2, cur_away: 0, ft_home: 4, ft_away: 0, et_home: 2, et_away: 0 }),
      ),
    ).toBe(true);
  });

  it('flags Kocaelispor v Sivasspor: current 3-0 against ninety 0-2, no extra time', () => {
    expect(scoreUnclear(row({ cur_home: 3, cur_away: 0, ft_home: 0, ft_away: 2 }))).toBe(true);
  });

  it('passes lines that reconcile, a missing line, and a match not finished', () => {
    expect(
      scoreUnclear(
        row({ cur_home: 3, cur_away: 2, ft_home: 2, ft_away: 2, et_home: 1, et_away: 0 }),
      ),
    ).toBe(false);
    expect(scoreUnclear(row({ cur_home: 1, cur_away: 0 }))).toBe(false);
    expect(
      scoreUnclear(row({ status: 'live', cur_home: 0, cur_away: 0, ft_home: 1, ft_away: 0 })),
    ).toBe(false);
  });
});

describe('withheldScore', () => {
  it('withholds the score and extra time of an unclear row, and keeps a clear one', () => {
    const pafos = row({ cur_home: 2, cur_away: 0, ft_home: 4, ft_away: 0, et_home: 2, et_away: 0 });
    expect(withheldScore({ ...pafos, score_home: 2, score_away: 0, extra_time: true })).toEqual({
      score: null,
      after_extra_time: false,
      score_unclear: true,
    });
    const clear = row({ cur_home: 3, cur_away: 2, ft_home: 2, ft_away: 2, et_home: 1, et_away: 0 });
    expect(withheldScore({ ...clear, score_home: 3, score_away: 2, extra_time: true })).toEqual({
      score: { home: 3, away: 2 },
      after_extra_time: true,
      score_unclear: false,
    });
  });
});
