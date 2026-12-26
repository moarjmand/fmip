import { describe, expect, it } from 'vitest';
import { RENDER_BACKLOG_MAX, cutBacklog, inMorningWindow, renderWindow } from './render-window';

/**
 * T-1933 (D-454 point 3): the quiet window at fixed clocks. London is UTC in
 * winter and UTC+1 in summer; in 2026 the clocks go forward on 29 March and
 * back on 25 October, so the same UTC instant is inside the window on one
 * side of each change and outside it on the other.
 */
const at = (iso: string): Date => new Date(iso);

describe('the morning window', () => {
  it('is 06:00 up to 08:15 by London’s clock in winter', () => {
    expect(inMorningWindow(at('2026-01-15T05:59:59Z'))).toBe(false);
    expect(inMorningWindow(at('2026-01-15T06:00:00Z'))).toBe(true);
    expect(inMorningWindow(at('2026-01-15T08:14:59Z'))).toBe(true);
    expect(inMorningWindow(at('2026-01-15T08:15:00Z'))).toBe(false);
  });

  it('follows the clocks forward: the day before and the day of 29 March 2026', () => {
    // 05:30 UTC is 05:30 in London on the 28th (GMT) and 06:30 on the 29th (BST).
    expect(inMorningWindow(at('2026-03-28T05:30:00Z'))).toBe(false);
    expect(inMorningWindow(at('2026-03-29T05:30:00Z'))).toBe(true);
    // 07:30 UTC is 07:30 on the 28th and 08:30 on the 29th.
    expect(inMorningWindow(at('2026-03-28T07:30:00Z'))).toBe(true);
    expect(inMorningWindow(at('2026-03-29T07:30:00Z'))).toBe(false);
  });

  it('follows the clocks back: the day before and the day of 25 October 2026', () => {
    // 05:30 UTC is 06:30 in London on the 24th (BST) and 05:30 on the 25th (GMT).
    expect(inMorningWindow(at('2026-10-24T05:30:00Z'))).toBe(true);
    expect(inMorningWindow(at('2026-10-25T05:30:00Z'))).toBe(false);
    expect(inMorningWindow(at('2026-10-24T07:30:00Z'))).toBe(false);
    expect(inMorningWindow(at('2026-10-25T07:30:00Z'))).toBe(true);
  });
});

describe('whether a render may start', () => {
  const evening = at('2026-12-12T20:00:00Z');
  const morning = at('2026-12-12T07:00:00Z');

  it('is refused outside the window while a match is in play', () => {
    expect(renderWindow(evening, 1)).toEqual({ open: false, why: 'match_in_play' });
    expect(renderWindow(evening, 14)).toEqual({ open: false, why: 'match_in_play' });
  });

  it('is open at any time while no match is in play', () => {
    expect(renderWindow(evening, 0)).toEqual({ open: true, why: 'no_match_in_play' });
  });

  it('is open in the morning window whatever the feed says', () => {
    expect(renderWindow(morning, 3)).toEqual({ open: true, why: 'morning_window' });
    expect(renderWindow(morning, null)).toEqual({ open: true, why: 'morning_window' });
  });

  it('treats an unread feed as a match in play outside the window', () => {
    expect(renderWindow(evening, null)).toEqual({ open: false, why: 'live_state_unknown' });
  });

  it('gives the same answer on both sides of a clock change', () => {
    expect(renderWindow(at('2026-03-28T05:30:00Z'), 2).open).toBe(false);
    expect(renderWindow(at('2026-03-29T05:30:00Z'), 2).open).toBe(true);
    expect(renderWindow(at('2026-10-24T07:30:00Z'), 2).open).toBe(false);
    expect(renderWindow(at('2026-10-25T07:30:00Z'), 2).open).toBe(true);
  });
});

describe('a morning backlog', () => {
  const clip = (id: string, rank: number | null, minute: number) => ({
    id,
    rank,
    queuedAt: new Date(Date.UTC(2026, 11, 12, 6, minute)),
  });

  it('is kept whole up to twenty clips, best rank first, then the oldest', () => {
    const { keep, cut } = cutBacklog([
      clip('c', 2, 0),
      clip('a', 1, 5),
      clip('b', 1, 1),
      clip('d', null, 0),
    ]);
    expect(keep.map((c) => c.id)).toEqual(['b', 'a', 'c', 'd']);
    expect(cut).toEqual([]);
  });

  it('is cut above twenty by the posts’ rank, and says which were cut', () => {
    const clips = Array.from({ length: 25 }, (_, i) => clip(`c${i}`, 25 - i, i));
    const { keep, cut } = cutBacklog(clips);
    expect(RENDER_BACKLOG_MAX).toBe(20);
    expect(keep).toHaveLength(20);
    expect(keep[0]!.id).toBe('c24');
    expect(cut.map((c) => c.id)).toEqual(['c4', 'c3', 'c2', 'c1', 'c0']);
    expect(clips[0]!.id).toBe('c0'); // the input is not reordered
  });

  it('puts a clip whose card is out already behind every match with no post (T-2283)', () => {
    const { keep } = cutBacklog([
      { ...clip('out', 1, 0), cardOut: true },
      { ...clip('none', 9, 5), cardOut: false },
      clip('unsaid', null, 9),
    ]);
    expect(keep.map((c) => c.id)).toEqual(['none', 'unsaid', 'out']);
  });

  it('never cuts a clip whose card is out, and counts it against nobody (T-2283)', () => {
    const fresh = Array.from({ length: 21 }, (_, i) => clip(`n${i}`, i, i));
    const out = Array.from({ length: 12 }, (_, i) => ({ ...clip(`o${i}`, 0, i), cardOut: true }));
    const { keep, cut } = cutBacklog([...out, ...fresh]);
    expect(cut.map((c) => c.id)).toEqual(['n20']);
    expect(keep).toHaveLength(32);
    expect(keep[20]!.id).toBe('o0');
  });
});
