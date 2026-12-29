import type { ContextStanding, PredictionOutcome, PredictionReasonTag } from '@fmip/contracts';
import type { Lean } from '../persona';

/**
 * How one of the crew picks a match (T-2457, D-658): from the two rows of the
 * table every reader sees, the way its persona leans, and its own dice. It is
 * neither the statistical model nor one of the twelve rules of D-610, and reads
 * no forecast and no community split.
 */
export interface TwoSides {
  home: ContextStanding | null;
  away: ContextStanding | null;
}

export interface Pick {
  outcome: PredictionOutcome;
  score: { home: number; away: number };
  /** 1 to 5. */
  confidence: number;
  reason_tags: PredictionReasonTag[];
}

const FORM = { W: 3, D: 1, L: 0 } as const;
/** What playing at home is worth, in points a match. */
const AT_HOME = 0.3;

const perMatch = (side: ContextStanding): number => side.points / Math.max(1, side.played);
const lately = (side: ContextStanding): number =>
  side.form.slice(-5).reduce((sum, result) => sum + FORM[result], 0) /
  Math.max(1, Math.min(5, side.form.length));

/** How much better the home side is, in points a match; null when the table does not say. */
export function edgeOf({ home, away }: TwoSides, by: 'points' | 'form'): number | null {
  if (home === null || away === null || home.played < 3 || away.played < 3) return null;
  const of = by === 'form' ? lately : perMatch;
  return of(home) - of(away) + AT_HOME;
}

function outcomeOf(lean: Lean, sides: TwoSides, roll: () => number): PredictionOutcome {
  const any = roll();
  // With no table to go by, the home side a little more often than not, as anybody would.
  const guess = any < 0.45 ? 'home' : any < 0.7 ? 'draw' : 'away';
  if (lean === 'coin') return any < 1 / 3 ? 'home' : any < 2 / 3 ? 'draw' : 'away';
  const edge = edgeOf(sides, lean === 'form' ? 'form' : 'points');
  if (edge === null) return lean === 'home' ? 'home' : lean === 'draw' ? 'draw' : guess;
  const better = edge >= 0 ? 'home' : 'away';
  const close = Math.abs(edge) < 0.25;
  switch (lean) {
    case 'home':
      return edge < -1.2 ? 'draw' : 'home';
    case 'draw':
      return Math.abs(edge) < 0.9 ? 'draw' : better;
    case 'underdog':
      return close ? 'draw' : Math.abs(edge) < 1.2 ? (edge >= 0 ? 'away' : 'home') : better;
    case 'table':
      return sides.home!.position < sides.away!.position ? 'home' : 'away';
    case 'defence':
      return Math.abs(edge) < 0.5 ? 'draw' : better;
    default:
      return close && any < 0.6 ? 'draw' : better;
  }
}

/** Goals of the side that wins and of the other, by how the persona sees football. */
const WINS: Record<'open' | 'plain' | 'tight', readonly (readonly [number, number])[]> = {
  open: [
    [3, 1],
    [3, 2],
    [2, 1],
    [4, 1],
  ],
  plain: [
    [2, 1],
    [1, 0],
    [2, 0],
    [3, 1],
  ],
  tight: [
    [1, 0],
    [1, 0],
    [2, 0],
    [2, 1],
  ],
};
const DRAWS = { open: [2, 2, 1], plain: [1, 1, 0, 2], tight: [0, 0, 1] } as const;

export function pickFor(lean: Lean, sides: TwoSides, roll: () => number): Pick {
  const outcome = outcomeOf(lean, sides, roll);
  const sight = lean === 'attack' ? 'open' : lean === 'defence' ? 'tight' : 'plain';
  const at = <T>(list: readonly T[]): T => list[Math.floor(roll() * list.length)]!;
  let score: Pick['score'];
  if (outcome === 'draw') {
    const goals = at(DRAWS[sight]);
    score = { home: goals, away: goals };
  } else {
    const [more, fewer] = at(WINS[sight]);
    score = outcome === 'home' ? { home: more, away: fewer } : { home: fewer, away: more };
  }
  const edge = edgeOf(sides, lean === 'form' ? 'form' : 'points');
  // Sure of nothing where there is no table, and never quite sure.
  const sure =
    edge === null || lean === 'coin' ? 1 : outcome === 'draw' ? 2 : 2 + Math.min(2, Math.abs(edge));
  const reason_tags: PredictionReasonTag[] = [
    ...(lean === 'form' && edge !== null ? (['form'] as const) : []),
    ...(outcome === 'home' && lean !== 'coin' ? (['home_advantage'] as const) : []),
  ];
  return { outcome, score, confidence: Math.round(sure), reason_tags };
}
