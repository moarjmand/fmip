import { describe, expect, it } from 'vitest';
import { STALE_LIVE_AFTER_MS, liveFreshnessFrom, readShootout, stillToPlay } from './scores';

/**
 * Where a live match's freshness is measured from (T-1394, D-209): the last
 * change in play, and the later of that and the provider's last live answer
 * where the stored clock stands still.
 */
const CHANGED = '2026-10-11T19:48:00.000Z';
const ANSWERED = '2026-10-11T19:58:30.000Z';
const at = (iso: string) => Date.parse(iso);

describe('liveFreshnessFrom', () => {
  it('measures a match in play from its last change, whatever the feed answered', () => {
    expect(
      liveFreshnessFrom({
        status: 'live',
        minute: 63,
        last_updated_at: CHANGED,
        live_answered_at: ANSWERED,
      }),
    ).toBe(at(CHANGED));
  });

  it('takes the last answer at half-time, in added time and in the breaks', () => {
    for (const minute of [45, 90, 105, 120]) {
      expect(
        liveFreshnessFrom({
          status: 'live',
          minute,
          last_updated_at: CHANGED,
          live_answered_at: ANSWERED,
        }),
      ).toBe(at(ANSWERED));
    }
    expect(
      liveFreshnessFrom({
        status: 'suspended',
        minute: null,
        last_updated_at: CHANGED,
        live_answered_at: ANSWERED,
      }),
    ).toBe(at(ANSWERED));
  });

  it('still ages a half-time the provider stopped answering about', () => {
    // No answer recorded, or one older than the last change: the change counts.
    expect(liveFreshnessFrom({ status: 'live', minute: 45, last_updated_at: CHANGED })).toBe(
      at(CHANGED),
    );
    expect(
      liveFreshnessFrom({
        status: 'live',
        minute: 45,
        last_updated_at: CHANGED,
        live_answered_at: '2026-10-11T19:40:00.000Z',
      }),
    ).toBe(at(CHANGED));
    // Two minutes after the last answer, half-time is behind again.
    const from = liveFreshnessFrom({
      status: 'live',
      minute: 45,
      last_updated_at: CHANGED,
      live_answered_at: ANSWERED,
    });
    expect(at('2026-10-11T20:01:00.000Z') - from > STALE_LIVE_AFTER_MS).toBe(true);
  });

  it('ignores an answer it cannot read, and a live match with no minute', () => {
    expect(
      liveFreshnessFrom({
        status: 'live',
        minute: 45,
        last_updated_at: CHANGED,
        live_answered_at: 'not a time',
      }),
    ).toBe(at(CHANGED));
    expect(
      liveFreshnessFrom({
        status: 'live',
        minute: null,
        last_updated_at: CHANGED,
        live_answered_at: ANSWERED,
      }),
    ).toBe(at(CHANGED));
  });
});

describe('stillToPlay', () => {
  it('keeps a match to be played or being played, and nothing that will not be (T-1560)', () => {
    expect(stillToPlay('scheduled')).toBe(true);
    expect(stillToPlay('live')).toBe(true);
    expect(stillToPlay('suspended')).toBe(true);
    for (const status of ['finished', 'postponed', 'cancelled', 'abandoned', 'awarded'] as const) {
      expect(stillToPlay(status), status).toBe(false);
    }
  });
});

/**
 * A shoot-out as a page may say it (T-2011, D-481): a bare 1-0 / 0-1 is the
 * provider's winner flag unless the kicks prove it; the kicks never decide.
 */
describe('readShootout', () => {
  const goal = (side: 'home' | 'away') => ({ kind: 'penalty_goal', side });
  const miss = (side: 'home' | 'away') => ({ kind: 'penalty_missed', side });

  it('is nothing without a shoot-out result', () => {
    expect(readShootout(null, [goal('home')])).toBeNull();
  });

  it('reads a bare 1-0 with no kicks as the winner alone', () => {
    expect(readShootout({ home: 1, away: 0 }, null)).toEqual({
      score: null,
      winner: 'home',
      kicks: 'none',
    });
    expect(readShootout({ home: 0, away: 1 }, [])).toMatchObject({ score: null, winner: 'away' });
  });

  it('keeps a 1-0 the kicks add up to (every kick taken, one scored)', () => {
    const kicks = [goal('home'), ...Array.from({ length: 4 }, () => miss('home'))];
    kicks.push(...Array.from({ length: 5 }, () => miss('away')));
    expect(readShootout({ home: 1, away: 0 }, kicks)).toEqual({
      score: { home: 1, away: 0 },
      winner: 'home',
      kicks: 'complete',
    });
  });

  it("reads King's Lynn's stored 1-0 against kicks of 3-1 as the winner alone, the list incomplete", () => {
    const kicks = [goal('home'), goal('home'), goal('home'), goal('away'), miss('away')];
    expect(readShootout({ home: 1, away: 0 }, kicks)).toEqual({
      score: null,
      winner: 'home',
      kicks: 'incomplete',
    });
  });

  it('labels a kick list short of a real result, and the result still names the winner', () => {
    // Stafford Rangers v Grimsby: 2-3 on penalties, Grimsby's kicks only.
    const kicks = [goal('away'), goal('away'), goal('away'), miss('away')];
    expect(readShootout({ home: 2, away: 3 }, kicks)).toEqual({
      score: { home: 2, away: 3 },
      winner: 'away',
      kicks: 'incomplete',
    });
  });

  it('never lets the kicks pick a winner the result does not', () => {
    const kicks = [goal('home'), goal('home'), goal('home')];
    expect(readShootout({ home: 4, away: 4 }, kicks)?.winner).toBeNull();
    expect(readShootout({ home: 3, away: 4 }, kicks)?.winner).toBe('away');
  });

  it('takes no short list as proof of a 1-0, and calls it incomplete (review rev-2026-12-03-03)', () => {
    expect(readShootout({ home: 1, away: 0 }, [goal('home')])).toEqual({
      score: null,
      winner: 'home',
      kicks: 'incomplete',
    });
    expect(readShootout({ home: 1, away: 0 }, [goal('home'), miss('away')])?.kicks).toBe(
      'incomplete',
    );
  });

  it('counts only kicks: a card in the shoot-out neither proves nor fills a list', () => {
    const card = { kind: 'yellow_card', side: 'away' as const };
    const kicks = [goal('home'), ...Array.from({ length: 7 }, () => miss('away')), card, card];
    // Eight kicks and two cards: not the nine a 1-0 needs.
    expect(readShootout({ home: 1, away: 0 }, kicks)).toEqual({
      score: null,
      winner: 'home',
      kicks: 'incomplete',
    });
    expect(readShootout({ home: 2, away: 0 }, [card])?.kicks).toBe('none');
  });

  it('calls a list that adds up complete', () => {
    const kicks = [goal('home'), goal('away'), goal('home'), miss('away'), goal('home')];
    expect(readShootout({ home: 3, away: 1 }, kicks)?.kicks).toBe('complete');
  });
});
