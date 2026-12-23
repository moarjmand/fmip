import type { SocialOutcome } from '@fmip/contracts';

/**
 * What the social cards draw (T-2215, D-540 point 2), as pure geometry: a
 * result as the score grew, a step a goal at its minute for each side, and a
 * forecast as a hundred squares. `packages/social-video/src/story.ts` holds
 * the same maths for the clips (`packages/*` may not import from `apps/web`).
 */

/** A goal as the steps need it: whose, and when. */
export interface StoryGoal {
  side: 'home' | 'away';
  minute: number;
  added: number | null;
}

export interface StoryPoint {
  x: number;
  y: number;
}

export interface StoryDot extends StoryPoint {
  side: 'home' | 'away';
  /** "37′", "45+2′". */
  label: string;
  /**
   * Where the minute is written: over the dot; before it when the side's next
   * step stands too near; under it when the other side's line passes over it.
   */
  place: 'over' | 'before' | 'under';
}

export interface Story {
  /** The minutes named under the drawing, with where they stand; half-time marked. */
  ticks: { minute: number; x: number; half: boolean }[];
  /** Each side's line from the kick-off to the end, as corners. */
  home: StoryPoint[];
  away: StoryPoint[];
  dots: StoryDot[];
}

/** Two lines at the same score stand this far apart, so neither hides the other. */
const APART = 5;
/** How high over its dot a minute reaches, and how far to each side. */
const REACH = { up: 62, across: 44 };
/** Below this a goal's minute, over its dot, would touch the side's next riser. */
const NEAR = 52;

/**
 * Where a goal stands: its minute, and in a period's added time that period's
 * last minute (the next period has begun at 46); only the match's own last
 * added time runs past the axis's last named minute.
 */
export function goalAt(goal: StoryGoal, last: number): number {
  return goal.minute === last ? last + (goal.added ?? 0) : goal.minute;
}

/** The steps of a match in a box of `width` by `height`, all its goals placed. */
export function storyOf(
  goals: readonly StoryGoal[],
  { width, height, extraTime }: { width: number; height: number; extraTime: boolean },
): Story {
  const last = extraTime ? 120 : 90;
  const timed = goals
    .map((goal) => ({ ...goal, at: goalAt(goal, last) }))
    .sort((a, b) => a.at - b.at || (a.added ?? 0) - (b.added ?? 0));
  const end = Math.max(last, ...timed.map((goal) => goal.at + 1));
  const x = (minute: number) => (minute / end) * width;
  const total = (side: 'home' | 'away') => timed.filter((g) => g.side === side).length;
  const top = Math.max(1, total('home'), total('away'));
  const y = (count: number, side: 'home' | 'away') =>
    height - (count / top) * height + (side === 'home' ? -APART : APART);

  const line = (side: 'home' | 'away') => {
    const mine = timed.filter((goal) => goal.side === side);
    const corners: StoryPoint[] = [{ x: 0, y: y(0, side) }];
    const dots: StoryDot[] = [];
    mine.forEach((goal, i) => {
      const at = x(goal.at);
      corners.push({ x: at, y: y(i, side) }, { x: at, y: y(i + 1, side) });
      const next = mine[i + 1];
      dots.push({
        side,
        x: at,
        y: y(i + 1, side),
        label: goal.added === null ? `${goal.minute}′` : `${goal.minute}+${goal.added}′`,
        place: next !== undefined && x(next.at) - at < NEAR ? 'before' : 'over',
      });
    });
    corners.push({ x: width, y: y(mine.length, side) });
    return { corners, dots };
  };
  const home = line('home');
  const away = line('away');
  // A corner line crosses the minute's box when any of its segments does.
  const crosses = (corners: readonly StoryPoint[], dot: StoryDot) =>
    corners.slice(1).some((b, i) => {
      const a = corners[i]!;
      return (
        Math.max(a.x, b.x) >= dot.x - REACH.across &&
        Math.min(a.x, b.x) <= dot.x + REACH.across &&
        Math.max(a.y, b.y) >= dot.y - REACH.up &&
        Math.min(a.y, b.y) <= dot.y - 12
      );
    });
  const placed = (dots: StoryDot[], other: readonly StoryPoint[]) =>
    dots.map((dot) =>
      dot.place === 'over' && crosses(other, dot) ? { ...dot, place: 'under' as const } : dot,
    );
  const minutes = extraTime ? [0, 45, 90, 105, 120] : [0, 15, 30, 45, 60, 75, 90];
  return {
    ticks: minutes.map((minute) => ({ minute, x: x(minute), half: minute === 45 })),
    home: home.corners,
    away: away.corners,
    dots: [...placed(home.dots, away.corners), ...placed(away.dots, home.corners)],
  };
}

/** Corners as an SVG `points` attribute. */
export const pointsOf = (corners: readonly StoryPoint[]): string =>
  corners.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');

/**
 * Three shares as a hundred squares, home's first, the draw's, the away's:
 * whole parts first, then the largest remainders, so they always make 100.
 * The exact figures are printed beside them; the squares round, they do not.
 */
export function hundred(percent: Record<SocialOutcome, number>): Record<SocialOutcome, number> {
  const outcomes = ['home', 'draw', 'away'] as const;
  const sum = outcomes.reduce((total, o) => total + Math.max(percent[o], 0), 0) || 1;
  const exact = outcomes.map((o) => ({ o, value: (Math.max(percent[o], 0) / sum) * 100 }));
  const out = { home: 0, draw: 0, away: 0 };
  for (const { o, value } of exact) out[o] = Math.floor(value + 1e-9);
  const left = 100 - out.home - out.draw - out.away;
  [...exact]
    .sort((a, b) => b.value - Math.floor(b.value + 1e-9) - (a.value - Math.floor(a.value + 1e-9)))
    .slice(0, left)
    .forEach(({ o }) => {
      out[o] += 1;
    });
  return out;
}
