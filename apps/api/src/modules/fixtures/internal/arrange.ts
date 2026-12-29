import type { FavouriteIds, ScoreCard, ScoresGroup } from '@fmip/contracts';
import { compareByFavourites, favouriteRank, ownPlace } from '../../profile/profile.service';
import type { ScoredRow } from './scores-store';

/**
 * Pinning and grouping (blueprint 4.1): favourites above the standard list,
 * the rest grouped by competition under its country. Pure, so the order is
 * tested without a database.
 *
 * Ranks come from the profile boundary's `favouriteRank`: 0 favourite team,
 * 1 favourite competition, 2 followed team, 3 followed competition, 4 rest.
 * Ranks 0 and 1 are pinned; ranks 2 and 3 lift their group up the list. A
 * competition the member has put in their own order stands before every one
 * they have not, in that order, whatever its rank (T-2423, D-653).
 * Within a rank, a competition's stated place comes first (T-504), then the
 * country and the name for every competition without one.
 */
export interface Arranged {
  pinned: ScoreCard[];
  groups: ScoresGroup[];
}

const rankable = (card: ScoreCard) => ({
  id: card.id,
  competitionId: card.competition.id,
  homeTeamId: card.home.id,
  awayTeamId: card.away.id,
  kickoffAt: card.kickoff_at,
});

export function rankOf(card: ScoreCard, prefs: FavouriteIds | null): number {
  return prefs === null ? 4 : favouriteRank(rankable(card), prefs);
}

/** Only fixtures the viewer follows in some way (ranks 0–3). */
export function onlyFollowed(rows: ScoredRow[], prefs: FavouriteIds): ScoredRow[] {
  return rows.filter((row) => rankOf(row.card, prefs) < 4);
}

/** A stated place before none; two stated places by number. */
function byStatedOrder(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

export function arrange(rows: ScoredRow[], prefs: FavouriteIds | null): Arranged {
  const pinned: ScoreCard[] = [];
  const groups = new Map<string, ScoresGroup & { rank: number; order: number | null }>();

  for (const row of rows) {
    const rank = rankOf(row.card, prefs);
    if (rank <= 1) {
      pinned.push({ ...row.card, pinned: true });
      continue;
    }
    const key = row.card.competition.id;
    const group = groups.get(key) ?? {
      country: row.country,
      competition: {
        id: row.card.competition.id,
        name: row.card.competition.name,
        short_name: row.card.competition.short_name,
        // The heading's logo is the cards' own (T-1321), when media was attached.
        ...(row.card.competition.logo === undefined ? {} : { logo: row.card.competition.logo }),
      },
      fixtures: [],
      rank,
      order: row.competitionOrder,
    };
    group.fixtures.push(row.card);
    group.rank = Math.min(group.rank, rank);
    groups.set(key, group);
  }

  if (prefs !== null) {
    const compare = compareByFavourites(prefs);
    pinned.sort((a, b) => compare(rankable(a), rankable(b)));
  }

  const byKickoff = (a: ScoreCard, b: ScoreCard): number =>
    a.kickoff_at < b.kickoff_at ? -1 : a.kickoff_at > b.kickoff_at ? 1 : a.id < b.id ? -1 : 1;

  const ordered = [...groups.values()]
    .sort(
      (a, b) =>
        ownPlace(a.competition.id, prefs) - ownPlace(b.competition.id, prefs) ||
        a.rank - b.rank ||
        byStatedOrder(a.order, b.order) ||
        (a.country?.name ?? '').localeCompare(b.country?.name ?? '') ||
        a.competition.name.localeCompare(b.competition.name),
    )
    .map(({ rank: _rank, order: _order, ...group }) => ({
      ...group,
      fixtures: [...group.fixtures].sort(byKickoff),
    }));

  return { pinned, groups: ordered };
}
