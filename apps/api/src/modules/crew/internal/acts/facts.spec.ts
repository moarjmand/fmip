import type { ContextStanding, FormResult, ScoreCard } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import type { CrewLanguage } from '../persona';
import { figuresIn } from '../words';
import { matchFacts } from './facts';

/** What the model is told of a match (T-2457, D-658): as the site has it, and what it has not is said. */
const NO_SCORES = {
  current: null,
  half_time: null,
  full_time: null,
  extra_time: null,
  penalties: null,
  aggregate: null,
};
const card = (over: Partial<ScoreCard>): ScoreCard =>
  ({
    status: 'scheduled',
    minute: null,
    freshness: null,
    competition: { name: 'Premier League' },
    home: { name: 'Leeds' },
    away: { name: 'Arsenal' },
    scores: NO_SCORES,
    ...over,
  }) as ScoreCard;
const at = (home: number, away: number, more = {}): ScoreCard['scores'] => ({
  ...NO_SCORES,
  current: { home, away },
  ...more,
});
const standing = (over: Partial<ScoreCard>, language: CrewLanguage = 'en'): string =>
  matchFacts(language, card(over), { home: null, away: null })[1]!;

describe('the facts of a match', () => {
  it('say how it stands, in every state, and make up no minute and no score', () => {
    const cases: [Partial<ScoreCard>, string][] = [
      [{}, 'It has not started'],
      [{ freshness: 'awaiting_update' }, 'It should have started; the site has no news of it yet'],
      [{ ever_in_play: true }, 'It should have started; the site has no news of it yet'],
      [
        { status: 'live', minute: 60, scores: at(0, 1) },
        'Being played, minute 60: Leeds 0, Arsenal 1 (Arsenal lead by 1)',
      ],
      [
        { status: 'live', scores: at(0, 1) },
        'Being played: Leeds 0, Arsenal 1 (Arsenal lead by 1)',
      ],
      [
        { status: 'live', minute: 45, at_half_time: true, scores: at(0, 1) },
        'Half-time: Leeds 0, Arsenal 1 (Arsenal lead by 1)',
      ],
      [
        { status: 'live', minute: 60, freshness: 'stale', scores: at(0, 1) },
        'Being played; the site has no fresh score of it',
      ],
      [{ status: 'live' }, 'Being played; the site has no fresh score of it'],
      [{ status: 'finished', scores: at(2, 1) }, 'Finished: Leeds 2, Arsenal 1 (Leeds won)'],
      [
        { status: 'finished', scores: at(1, 1, { penalties: { home: 4, away: 2 } }) },
        'Finished: Leeds 1, Arsenal 1 (level); decided on penalties: Leeds 4, Arsenal 2 (Leeds won)',
      ],
      [{ status: 'finished' }, 'Finished; the site does not have its score'],
      [{ status: 'postponed' }, 'It was put off to another day'],
      [{ status: 'suspended', scores: at(1, 0) }, 'Play was stopped and has not gone on'],
      [{ status: 'cancelled' }, 'It was called off'],
      [{ status: 'abandoned', scores: at(1, 0) }, 'It was broken off and not finished'],
      [
        { status: 'awarded', scores: at(3, 0) },
        'Its result was decided at a desk, not on the pitch',
      ],
    ];
    for (const [match, said] of cases) {
      expect([match, standing(match)]).toEqual([match, said]);
      // The same in Persian: the same figures, and no English left in it but the names.
      const persian = standing(match, 'fa');
      expect(figuresIn(persian)).toEqual(figuresIn(said));
      expect(persian.replace(/Leeds|Arsenal/g, '')).not.toMatch(/[A-Za-z]/);
    }
  });

  it('count the last results, the newest of which stands first on the site', () => {
    const row = (form: FormResult[]) => ({ position: 3, points: 28, played: 15, form });
    const told = (form: FormResult[], language: CrewLanguage = 'en') =>
      matchFacts(language, card({}), { home: row(form) as ContextStanding, away: null })[2];
    const plain = 'Leeds: 28 points from 15 matches, place 3 in the table';
    expect(told([])).toBe(plain);
    // Beaten two days ago after four wins: not on a run of wins.
    expect(told(['L', 'W', 'W', 'W', 'W'])).toBe(
      `${plain}; of its last 5 it won 4, lost 1; it lost the latest`,
    );
    expect(told(['W', 'W', 'D'])).toBe(
      `${plain}; of its last 3 it won 2, drew 1; it won its latest 2 in a row`,
    );
    expect(told(['D', 'D'], 'fa')).toBe(
      'Leeds: ۲۸ امتیاز از ۱۵ بازی، رتبه‌ی ۳ جدول؛ در ۲ بازی آخرش ۲ مساوی؛ ۲ بازی آخرش پشت سر هم مساوی',
    );
    expect(told(['L', 'W'], 'fa')).toContain('؛ بازی آخرش: باخت');
  });

  it('say how far apart the two are, so that nobody has to subtract (T-2488)', () => {
    const row = (points: number) =>
      ({ position: 3, points, played: 15, form: [] }) as unknown as ContextStanding;
    const last = (home: number, away: number, language: CrewLanguage = 'en') =>
      matchFacts(language, card({}), { home: row(home), away: row(away) })[4];
    expect(last(16, 37)).toBe('Between them: 21 points, Arsenal ahead');
    expect(last(37, 16, 'fa')).toBe('فاصله‌ی دو تیم: ۲۱ امتیاز، به سود Leeds');
    expect(last(20, 20)).toBe('The two are level on points');
    expect(last(21, 20)).toBe('Between them: 1 point, Leeds ahead');
    // The table is of before kick-off: a match that counts in it now has made it an old one.
    for (const status of ['finished', 'awarded', 'postponed'] as const)
      expect(
        matchFacts('en', card({ status, scores: at(2, 1) }), { home: row(16), away: row(37) }),
      ).toHaveLength(2);
    expect(
      matchFacts('en', card({ status: 'live', scores: at(2, 1) }), { home: row(16), away: null }),
    ).toHaveLength(3);
    expect(matchFacts('en', card({}), { home: row(1), away: null })).toHaveLength(3);
  });
});
