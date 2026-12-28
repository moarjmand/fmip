import type { SocialCompareBy, SocialGroupKey } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import { type Comparable, compare, median, spread, tangledWith, winShare } from './compare';

const DAY = 86_400_000;
const START = Date.parse('2051-03-01T12:00:00Z');

/** Posts of one group, a day apart, each of a competition of its own. */
const posts = (
  values: readonly (number | 'unsure')[],
  groups: Partial<Record<SocialCompareBy, SocialGroupKey>>,
  at: Partial<Pick<Comparable, 'competition'>> & { from?: number } = {},
): Comparable[] =>
  values.map((value, i) => ({
    value,
    groups,
    competition: at.competition ?? `competition ${i}`,
    published_at: new Date(START + ((at.from ?? 0) + i) * DAY),
  }));

const CARD = { medium: 'card', moment: 'after', time: 'evening' } as const;
const CLIP = { medium: 'clip', moment: 'after', time: 'evening' } as const;
const upTo = (n: number, from: number) => Array.from({ length: n }, (_, i) => from + i);

describe('the numbers a comparison rests on (T-2332, D-601)', () => {
  it('takes the middle, and wins by pairs with a tie as half', () => {
    expect(median([9, 1, 5])).toBe(5);
    expect(median([1, 9, 5, 7])).toBe(6);
    expect(median([])).toBeNull();
    expect(winShare([2, 3], [1, 2])).toBe(0.875);
    expect(winShare([], [1])).toBeNull();
  });

  it('gives no middle for fewer than five posts, or when many are unsure', () => {
    expect(spread(posts([4, 2, 9, 1], {}))).toEqual({
      posts: 4,
      median: null,
      lowest: 1,
      highest: 9,
    });
    expect(spread(posts([4, 2, 9, 1, 3], {})).median).toBe(3);
    // One of six unsure: the other five stand. Two of seven: too many to say.
    expect(spread(posts([4, 2, 9, 1, 3, 'unsure'], {}))).toMatchObject({ posts: 5, median: 3 });
    expect(spread(posts([4, 2, 9, 1, 3, 'unsure', 'unsure'], {})).median).toBeNull();
    expect(spread([])).toEqual({ posts: 0, median: null, lowest: null, highest: null });
  });
});

describe('two groups of posts (T-2332, D-601)', () => {
  const clips = (n: number, from: number) => posts(upTo(n, from), CLIP);
  const cards = (n: number, from: number) => posts(upTo(n, from), CARD);

  it('says nothing of a difference on fewer than eight a side', () => {
    const seven = compare('instagram', 'medium', [...clips(7, 100), ...cards(20, 10)])!;
    expect(seven).toMatchObject({ verdict: 'too_few', strong: false, wins: null, ratio: null });
    // Nor does their order say it: it is the same whichever is higher.
    const keys = (c: typeof seven) => c.groups.map((g) => [g.key, g.posts]);
    expect(keys(seven)).toEqual([
      ['card', 20],
      ['clip', 7],
    ]);
    expect(keys(compare('instagram', 'medium', [...clips(7, 1), ...cards(20, 100)])!)).toEqual(
      keys(seven),
    );
    expect(seven.groups[1].values[0]).toBe(106);
  });

  it('from eight says which is higher, from twelve suggests it', () => {
    expect(compare('instagram', 'medium', [...clips(8, 100), ...cards(8, 10)])).toMatchObject({
      verdict: 'higher',
      strong: false,
      tangled: [],
    });
    const twelve = compare('instagram', 'medium', [...clips(12, 100), ...cards(12, 10)])!;
    expect(twelve).toMatchObject({ verdict: 'higher', strong: true });
    expect(twelve.ratio).toBeCloseTo(105.5 / 15.5);
  });

  it('calls a small difference no clear one', () => {
    expect(compare('x', 'medium', [...clips(12, 21), ...cards(12, 20)])).toMatchObject({
      verdict: 'no_clear_difference',
      strong: false,
    });
    expect(
      compare('x', 'medium', [...posts(Array(9).fill(5), CLIP), ...posts(Array(9).fill(5), CARD)]),
    ).toMatchObject({ verdict: 'no_clear_difference', wins: 0.5, ratio: 1 });
  });

  it('is not carried by one lucky post', () => {
    // Higher with its best post, not without it.
    const a = [100, 30, 30, 30, 30, 10, 10, 10, 10];
    const b = [15, 15, 15, 15, 15, 15, 15, 15, 15];
    expect(median(a)).toBe(30);
    expect(winShare(a, b)).toBeLessThan(0.7);
    const c = [100, 30, 30, 30, 30, 30, 20, 10, 10, 10];
    const d = [22, 22, 22, 22, 22, 9, 9, 9, 9, 9];
    expect(winShare(c, d)).toBeGreaterThanOrEqual(0.7);
    expect(compare('x', 'medium', [...posts(c, CLIP), ...posts(d, CARD)])!.verdict).toBe('higher');
    const lucky = [50, 40, 40, 40, 14, 14, 14, 14];
    const other = [21, 21, 13, 13, 13, 13, 13, 13];
    expect(median(lucky)).toBe(27);
    expect(compare('x', 'medium', [...posts(lucky, CLIP), ...posts(other, CARD)])!.verdict).toBe(
      'no_clear_difference',
    );
  });

  it('does not judge a group with many counts that may be "not reported"', () => {
    const doubtful = [...upTo(9, 100), 'unsure', 'unsure', 'unsure', 'unsure'] as const;
    expect(
      compare('instagram', 'medium', [...posts(doubtful, CLIP), ...cards(12, 10)]),
    ).toMatchObject({ verdict: 'unsure', strong: false, ratio: null });
  });

  it('over a middle of zero gives no ratio', () => {
    const zeros = posts(Array(12).fill(0), CARD);
    expect(compare('instagram', 'medium', [...clips(12, 5), ...zeros])).toMatchObject({
      verdict: 'higher',
      ratio: null,
      wins: 1,
    });
  });

  it('has nothing to compare when every post is of one group', () => {
    expect(compare('instagram', 'medium', clips(9, 1))).toBeNull();
    expect(compare('instagram', 'medium', [])).toBeNull();
    // A post with no such group (a week's check has no match) is in neither.
    expect(compare('instagram', 'match', clips(9, 1))).toBeNull();
  });
});

describe('what else differs between two groups (T-2332, D-601)', () => {
  const two = (
    a: Partial<Record<SocialCompareBy, SocialGroupKey>>,
    b: Partial<Record<SocialCompareBy, SocialGroupKey>>,
  ) => tangledWith('medium', posts(upTo(12, 1), a), posts(upTo(12, 1), b));

  it('names it, and then the comparison is no suggestion', () => {
    // As it is on day one: every clip a preview, every card a result.
    const previews = posts(upTo(12, 100), { medium: 'clip', moment: 'before', subject: 'result' });
    const after = posts(upTo(12, 10), {
      medium: 'card',
      moment: 'after',
      subject: 'model_verdict',
    });
    expect(compare('instagram', 'medium', [...previews, ...after])).toMatchObject({
      verdict: 'higher',
      tangled: ['moment'],
      strong: false,
    });
    expect(two(CLIP, CARD)).toEqual([]);
    expect(two(CLIP, { ...CARD, time: 'morning' })).toEqual(['time']);
  });

  it('what a post says and when it is said are one difference', () => {
    const a = posts(upTo(12, 1), { moment: 'before', subject: 'forecast_pre_match' });
    const b = posts(upTo(12, 1), { moment: 'after', subject: 'model_verdict' });
    expect(tangledWith('moment', a, b)).toEqual([]);
    expect(tangledWith('subject', a, b)).toEqual([]);
  });

  it('a small imbalance is not one', () => {
    const mixed = [
      ...posts(upTo(8, 1), { ...CARD, time: 'evening' }),
      ...posts(upTo(4, 1), { ...CARD, time: 'morning' }),
    ];
    expect(tangledWith('medium', posts(upTo(12, 1), CLIP), mixed)).toEqual([]);
  });

  it('other weeks, or mostly one competition, are', () => {
    const a = posts(upTo(12, 1), CLIP);
    expect(tangledWith('medium', a, posts(upTo(12, 1), CARD, { from: 20 }))).toEqual(['period']);
    expect(tangledWith('medium', a, posts(upTo(12, 1), CARD, { competition: 'one' }))).toEqual([
      'competition',
    ]);
  });
});
