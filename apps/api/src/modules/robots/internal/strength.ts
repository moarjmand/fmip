/**
 * The robots' own strength ratings (T-2359, D-610): Elo in its plainest form,
 * worked out again from the stored results each time, so nothing is kept that
 * could drift from them. It shares nothing with the forecast model's ratings.
 */
export const START = 1500;
export const STEP = 20;
export const AT_HOME = 60;
/** How far back the results are read: four seasons, long past what a rating remembers. */
export const STORED_HISTORY_DAYS = 1461;

export interface Result {
  home_team_id: string;
  away_team_id: string;
  home_goals: number;
  away_goals: number;
  neutral: boolean;
}

export interface Strength {
  strength: number;
  seen: number;
}

export const UNSEEN: Strength = { strength: START, seen: 0 };

/** Strengths after these results, the oldest first. */
export function strengths(results: Iterable<Result>): Map<string, Strength> {
  const all = new Map<string, Strength>();
  for (const result of results) {
    const home = all.get(result.home_team_id) ?? UNSEEN;
    const away = all.get(result.away_team_id) ?? UNSEEN;
    const gap = home.strength + (result.neutral ? 0 : AT_HOME) - away.strength;
    const expected = 1 / (1 + 10 ** (-gap / 400));
    const won =
      result.home_goals > result.away_goals ? 1 : result.home_goals < result.away_goals ? 0 : 0.5;
    const moved = STEP * (won - expected);
    all.set(result.home_team_id, { strength: home.strength + moved, seen: home.seen + 1 });
    all.set(result.away_team_id, { strength: away.strength - moved, seen: away.seen + 1 });
  }
  return all;
}
