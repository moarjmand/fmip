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
  /** Where the minute is written, clear of every other minute and dot, and of the lines where it can be. */
  place: StoryPlace;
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

/** Where a goal's minute may stand from its dot, the first choice first. */
const PLACES = ['over', 'before', 'after', 'under'] as const;
export type StoryPlace = (typeof PLACES)[number];

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The box a minute takes at a place, at the widest either drawing sets it. */
export function minuteBox(dot: StoryPoint & { label: string }, place: StoryPlace): Box {
  const w = dot.label.length * 19;
  const [left, top, tall] = {
    over: [-w / 2, -60, 40],
    before: [-18 - w, -44, 34],
    after: [18, -44, 34],
    under: [18, 14, 36],
  }[place] as [number, number, number];
  return {
    left: dot.x + left,
    right: dot.x + left + w,
    top: dot.y + top,
    bottom: dot.y + top + tall,
  };
}

export const boxesMeet = (a: Box, b: Box): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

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
      dots.push({
        side,
        x: at,
        y: y(i + 1, side),
        label: goal.added === null ? `${goal.minute}′` : `${goal.minute}+${goal.added}′`,
        place: 'over',
      });
    });
    corners.push({ x: width, y: y(mine.length, side) });
    return { corners, dots };
  };
  const home = line('home');
  const away = line('away');
  const dots = [...home.dots, ...away.dots];
  // Every stretch of both lines as a box as thick as it is drawn.
  const stretches = [home.corners, away.corners].flatMap((corners) =>
    corners.slice(1).map((b, i) => {
      const a = corners[i]!;
      return {
        left: Math.min(a.x, b.x) - 5,
        right: Math.max(a.x, b.x) + 5,
        top: Math.min(a.y, b.y) - 5,
        bottom: Math.max(a.y, b.y) + 5,
      };
    }),
  );
  // Another minute or a dot under a minute makes both unreadable; a line only crosses it.
  const cost = (dot: StoryDot, place: StoryPlace): number => {
    const box = minuteBox(dot, place);
    const others = dots.filter((other) => other !== dot);
    const minutes = others.filter((o) => boxesMeet(box, minuteBox(o, o.place))).length;
    const covered = others.filter((o) =>
      boxesMeet(box, { left: o.x - 14, right: o.x + 14, top: o.y - 14, bottom: o.y + 14 }),
    ).length;
    // The page's own margin takes a little of a minute at either end, never most of it.
    const outside = Math.max(0, -box.left - 40, box.right - width - 40);
    const crossed = stretches.filter((stretch) => boxesMeet(box, stretch)).length;
    return minutes * 1000 + covered * 200 + outside * 10 + crossed * 10 + PLACES.indexOf(place);
  };
  // Each in turn takes its best place among the others', until none moves.
  for (let round = 0, moved = true; moved && round < 6; round += 1) {
    moved = false;
    for (const dot of dots) {
      const best = PLACES.reduce((a, b) => (cost(dot, b) < cost(dot, a) ? b : a));
      if (best !== dot.place) {
        dot.place = best;
        moved = true;
      }
    }
  }
  const minutes = extraTime ? [0, 45, 90, 105, 120] : [0, 15, 30, 45, 60, 75, 90];
  return {
    ticks: minutes.map((minute) => ({ minute, x: x(minute), half: minute === 45 })),
    home: home.corners,
    away: away.corners,
    dots,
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
