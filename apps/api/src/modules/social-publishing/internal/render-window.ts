import { SOCIAL_TIME_ZONE, wallClock } from '@fmip/contracts/console';

/**
 * When a clip may be rendered, the pure part (T-1933, D-454 point 3). A render
 * is one core working flat out for up to three minutes, so the API hands the
 * renderer a clip only in a quiet window: 06:00 to 08:15 London time, or at
 * any time while the live feed has no match in play. Nothing here reads a
 * clock or the feed: the caller passes both.
 */

/** The morning window, as minutes of the London day: from 06:00 up to, not at, 08:15. */
export const RENDER_WINDOW_START = 6 * 60;
export const RENDER_WINDOW_END = 8 * 60 + 15;

/** A morning's backlog above this many clips is cut by the posts' rank. */
export const RENDER_BACKLOG_MAX = 20;

/** Whether `now` is inside the morning window, by London's own clock (so it follows the clock changes). */
export function inMorningWindow(now: Date): boolean {
  const { minutes } = wallClock(now, SOCIAL_TIME_ZONE);
  return minutes >= RENDER_WINDOW_START && minutes < RENDER_WINDOW_END;
}

export type RenderWindow =
  | { open: true; why: 'morning_window' | 'no_match_in_play' }
  | { open: false; why: 'match_in_play' | 'live_state_unknown' };

/**
 * Whether a render may start now. `matchesInPlay` is the live feed's count,
 * or null when it could not be read: outside the morning window an unread
 * feed is treated as a match in play, so the live site is never starved for a
 * clip (a clip that waits too long falls back to its card post).
 */
export function renderWindow(now: Date, matchesInPlay: number | null): RenderWindow {
  if (inMorningWindow(now)) return { open: true, why: 'morning_window' };
  if (matchesInPlay === null) return { open: false, why: 'live_state_unknown' };
  return matchesInPlay === 0
    ? { open: true, why: 'no_match_in_play' }
    : { open: false, why: 'match_in_play' };
}

/**
 * The render order: a clip whose match still has no post first, one whose
 * card is out already after it (`cardOut`, T-2283); then by the posts' rank,
 * the best-ranked first (a lower rank is better, no rank last), then the
 * oldest. More than `max` clips with no post are cut, so their cards go out;
 * a clip whose card is out holds nothing up and is never cut: it waits for a
 * free turn until its own deadline. The clips cut are answered too, so the
 * caller can record why.
 */
export function cutBacklog<T extends { rank: number | null; queuedAt: Date; cardOut?: boolean }>(
  clips: readonly T[],
  max: number = RENDER_BACKLOG_MAX,
): { keep: T[]; cut: T[] } {
  const ordered = [...clips].sort(
    (a, b) =>
      Number(a.cardOut ?? false) - Number(b.cardOut ?? false) ||
      (a.rank ?? Number.POSITIVE_INFINITY) - (b.rank ?? Number.POSITIVE_INFINITY) ||
      a.queuedAt.getTime() - b.queuedAt.getTime(),
  );
  const cut = ordered.slice(max).filter((c) => !(c.cardOut ?? false));
  return { keep: ordered.filter((c) => !cut.includes(c)), cut };
}
