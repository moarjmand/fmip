import type {
  Covered,
  OpponentLevel,
  OpponentLevelModule,
  OpponentLevelReason,
  TableRow,
} from '@fmip/contracts';
import type { Result } from './table';

/**
 * How strong a club is as an opponent at one ground, from the league's
 * finished results alone (T-2426, D-654). Pure, so the rule is tested without
 * a database. It is a count of what the table shows, never a chance of who
 * wins; the model's forecast is another thing (rule 6), and "difficulty" is
 * the members' rating's word (D-035).
 */
export const OPPONENT_LEVEL_RULE = 'opponent-level@1' as const;
/** Finished matches a club needs before its level is said. */
export const LEVEL_FROM = 5;
/** Finished matches from which the level is no longer called limited. */
export const LEVEL_SETTLED_FROM = 10;
/** Finished matches the league needs before its home edge means anything. */
export const LEAGUE_FROM = 30;

export type Side = 'home' | 'away';

/** The level of a club met at its own ground (`home`) or at the reader's club's (`away`). */
export type OpponentLevels = (opponentId: string, side: Side) => OpponentLevelModule;

const POINTS = (scored: number, conceded: number): number =>
  scored > conceded ? 3 : scored === conceded ? 1 : 0;

const none = (reason: OpponentLevelReason, lastUpdatedAt: string | null): OpponentLevelModule => ({
  coverage: 'not_supplied',
  last_updated_at: lastUpdatedAt,
  data: null,
  reason,
});

/** For a match that is not one of a league's one table: a cup, a play-off, a league in groups. */
export const OUTSIDE_TABLE: OpponentLevelModule = none('outside_table', null);

/**
 * Every club of the league stands twice, at home and away: its points a match,
 * plus half the league's own gap between home and away points at home, less it
 * away. The lot is ranked and cut in thirds; level values share their middle
 * rank, so equal clubs always get the same level. A club with fewer than five
 * matches is ranked too, though its own level is not said: without it a third
 * of the league would be a third of the few who have played their fifth.
 */
export function opponentLevels(
  results: readonly Result[],
  table: Covered<TableRow[]>,
): OpponentLevels {
  const clubs = new Map<string, { points: number; played: number }>();
  let atHome = 0;
  let away = 0;
  const add = (id: string, points: number) => {
    const club = clubs.get(id) ?? { points: 0, played: 0 };
    clubs.set(id, { points: club.points + points, played: club.played + 1 });
  };
  for (const r of results) {
    const home = POINTS(r.homeGoals, r.awayGoals);
    const visitor = POINTS(r.awayGoals, r.homeGoals);
    add(r.home.id, home);
    add(r.away.id, visitor);
    atHome += home;
    away += visitor;
  }
  const edge = results.length === 0 ? 0 : (atHome - away) / results.length / 2;
  const strength = (id: string, side: Side): number => {
    const { points, played } = clubs.get(id)!;
    // Rounded, so that two equal values reached by different sums stay equal.
    return Math.round((points / played + (side === 'home' ? edge : -edge)) * 1e9);
  };
  const all = [...clubs.keys()].flatMap((id) => [strength(id, 'home'), strength(id, 'away')]);
  const position = new Map((table.data ?? []).map((row) => [row.team.id, row.position]));

  return (opponentId, side) => {
    const club = clubs.get(opponentId);
    const place = position.get(opponentId);
    if (
      results.length < LEAGUE_FROM ||
      club === undefined ||
      place === undefined ||
      club.played < LEVEL_FROM
    )
      return none(
        // Results enough and still no table: it is withheld, not young.
        results.length >= LEAGUE_FROM && table.data === null ? 'outside_table' : 'few_matches',
        table.last_updated_at,
      );
    const own = strength(opponentId, side);
    const below = all.filter((v) => v < own).length;
    const level = all.filter((v) => v === own).length;
    const share = (below + level / 2) / all.length;
    return {
      coverage:
        table.coverage === 'available' && club.played < LEVEL_SETTLED_FROM
          ? 'limited'
          : table.coverage,
      last_updated_at: table.last_updated_at,
      data: {
        rule: OPPONENT_LEVEL_RULE,
        level: share > 2 / 3 ? 'harder' : share < 1 / 3 ? 'easier' : 'middle',
        position: place,
        points_per_match: Math.round((club.points / club.played) * 100) / 100,
        played: club.played,
      } satisfies OpponentLevel,
      reason: null,
    };
  };
}
