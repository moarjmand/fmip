import { scoreConflictOf, type ScoreLine } from '@fmip/contracts';

/**
 * The guard of D-414 for the lists that read a fixture's score in their own
 * SQL (T-2011, D-481): the competition page's fixtures and bracket (with the
 * match centre's competition context), the team page's fixtures and the
 * player page's matches. The fixtures read model withholds a finished
 * match's score when its stored lines contradict one another; these lists
 * did not, and printed the wrong score and summed it into an aggregate
 * (Pafos v Hajduk "2–2 on aggregate", audit `aud-2026-12-03-06`).
 *
 * `STORED_LINES_SQL` is a select list that needs the query to join
 * `fixture_score` as `cur` (current), `ft` (full_time) and `et`
 * (extra_time); `scoreUnclear` judges its columns with the same derivation
 * the read model uses (`scoreConflictOf`), never a second copy of it.
 */
export const STORED_LINES_SQL = `cur.home AS cur_home, cur.away AS cur_away,
              ft.home AS ft_home, ft.away AS ft_away,
              et.home AS et_home, et.away AS et_away`;

export interface StoredLines {
  status: string;
  cur_home: number | null;
  cur_away: number | null;
  ft_home: number | null;
  ft_away: number | null;
  et_home: number | null;
  et_away: number | null;
}

const line = (home: number | null, away: number | null): ScoreLine | null =>
  home !== null && away !== null ? { home, away } : null;

/** Whether the row's stored lines contradict one another: its score is then withheld. */
export function scoreUnclear(row: StoredLines): boolean {
  return (
    scoreConflictOf(row.status, {
      current: line(row.cur_home, row.cur_away),
      full_time: line(row.ft_home, row.ft_away),
      extra_time: line(row.et_home, row.et_away),
    }) !== null
  );
}

/**
 * A list row's score after the guard: the latest score (`score_home`,
 * `score_away`, after extra time where played) unless the stored lines
 * contradict one another, then no score, no extra time and `score_unclear`.
 */
export function withheldScore(
  row: StoredLines & { score_home: number | null; score_away: number | null; extra_time?: boolean },
): { score: ScoreLine | null; after_extra_time: boolean; score_unclear: boolean } {
  const unclear = scoreUnclear(row);
  return {
    score: unclear ? null : line(row.score_home, row.score_away),
    after_extra_time: !unclear && row.extra_time === true,
    score_unclear: unclear,
  };
}
