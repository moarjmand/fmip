/**
 * Performance Rating (blueprint 9.1, T-053): a 0–100 measure of prediction
 * quality, provisional until 30 settled predictions and established at 50.
 * Every rating names the formula version that produced it and shows its
 * components, so "why is my rating this number" has an answer.
 */

export type RatingTier = 'bronze' | 'silver' | 'gold' | 'platinum' | 'elite';

/** Each component in [0, 1] before weighting; the weights are in the formula config. */
export interface RatingComponents {
  /** Result-prediction performance, adjusted for the difficulty of the correct selection. */
  result: number;
  /** Exact-score performance. */
  exact_score: number;
  /** Consistency across the most recent settled predictions. */
  consistency: number;
  /** Appropriate use of confidence. */
  confidence: number;
}

export interface Rating {
  username: string;
  /** 0–100, one decimal. */
  rating: number;
  tier: RatingTier;
  /** Fewer than the formula's provisional threshold of settled predictions. */
  provisional: boolean;
  /** At or above the formula's eligibility threshold. */
  established: boolean;
  settled_count: number;
  components: RatingComponents;
  /** name@semver of the formula configuration that produced this rating. */
  formula_version: string;
  /** ISO 8601, when this snapshot was computed. */
  computed_at: string;
}

/** `GET /me/rating`, `GET /users/:username/rating`. `rating` is null until the first settled prediction. */
export interface RatingResponse {
  username: string;
  rating: Rating | null;
  /**
   * The settled predictions a member needs to be ranked: the leaderboard's
   * own `floor` (`LeaderboardResponse.floor`, the same rules version), so a
   * profile can show the way to it without a second request or a typed
   * number (T-1787, D-390).
   */
  floor: number;
}

/**
 * `GET /me/rating` and `POST /me/rating/recompute`: the member's own rating
 * with the all-time board's recency rule as it stands for them (T-2061,
 * D-500). Never on `GET /users/:username/rating`: whether a member settled
 * anything lately is theirs to see, not a stranger's (rev-2026-12-08-09).
 */
export interface MyRatingResponse extends RatingResponse {
  /**
   * The all-time board's recency window in days (`leaderboard@1.1.0`): a
   * member at or above `floor` is listed there only with a settled
   * prediction settled within it. The rating is not affected.
   */
  active_within_days: number;
  /**
   * Whether this member has a settled prediction within that window now, so
   * a rated member who is not listed is told why rather than shown nothing.
   */
  recently_settled: boolean;
}

// ---------------------------------------------------------------------------
// Rating over time, by competition, and the highest (blueprint 9.3, T-640).
// Every number is recomputed from the member's current stored settlements
// under the formula in force (rule 8); nothing here is read from a second
// store or produced by a second formula.
// ---------------------------------------------------------------------------

/** The rating as it stood at the end of one UTC day on which something settled. */
export interface RatingHistoryPoint {
  /** YYYY-MM-DD, UTC. */
  date: string;
  /** ISO 8601, the last settlement counted in this point. */
  settled_at: string;
  rating: number;
  /** Every settled prediction up to and including this point (not only the formula's window). */
  settled_total: number;
  provisional: boolean;
}

/** One competition's settled predictions, rated on their own under the same formula. */
export interface CompetitionRating {
  competition: { id: string; name: string };
  settled_count: number;
  outcome_correct: number;
  score_correct: number;
  rating: number;
  provisional: boolean;
}

export interface RatingHistory {
  formula_version: string;
  /** Every settled prediction; equals the sum of `by_competition[].settled_count`. */
  settled_total: number;
  /** Oldest first, one point per UTC day with a settlement. */
  points: RatingHistoryPoint[];
  /** The highest rating after any single settlement, and when it was first reached. */
  highest: { rating: number; date: string; settled_at: string; provisional: boolean };
  /** Most settled first, then by name. */
  by_competition: CompetitionRating[];
  /** ISO 8601, when this was computed. */
  computed_at: string;
}

/**
 * `GET /users/:username/rating/history`, `GET /me/rating/history`. Follows the
 * member's prediction-history visibility, because a trajectory and a
 * per-competition breakdown say when and where they predicted. `history` is
 * null until the first settled prediction.
 */
export type RatingHistoryResponse =
  | { kind: 'visible'; username: string; is_self: boolean; history: RatingHistory | null }
  | { kind: 'restricted'; username: string; visibility: 'friends' | 'private' };

// ---------------------------------------------------------------------------
// Career Points (blueprint 9.2, T-054): participation and achievement as a
// ledger, kept apart from the rating and never an input to privileges.
// ---------------------------------------------------------------------------

export type PointsReason = 'settled' | 'correct_outcome' | 'exact_score' | 'streak_5' | 'streak_10';

export interface PointsTransaction {
  id: string;
  settlement_id: string;
  reason: PointsReason;
  points: number;
  rule_version: string;
  awarded_at: string;
}

export interface CareerPoints {
  username: string;
  total: number;
  settled_predictions: number;
  correct_outcomes: number;
  exact_scores: number;
  /** Consecutive correct outcomes at the end of the settled history. */
  current_streak: number;
  rules_version: string;
  /** Newest first. */
  recent: PointsTransaction[];
}

/** `GET /me/points`, `GET /users/:username/points`, `POST /me/points/award` (adds `added`). */
export interface CareerPointsResponse {
  username: string;
  points: CareerPoints;
  /** Only on the award call: how many ledger rows the pass wrote. */
  added?: number;
}

// ---------------------------------------------------------------------------
// Achievements (blueprint 9.2, T-643, D-091): milestones derived on read from
// the member's stored predictions and settlements, written nowhere. Like
// Career Points they measure taking part and never feed the rating, a board
// or a privilege.
// ---------------------------------------------------------------------------

/** Every achievement there is, in the order a profile lists them. */
export const ACHIEVEMENT_KINDS = [
  'first_settled',
  'settled_10',
  'settled_50',
  'settled_100',
  'first_exact_score',
  'exact_scores_5',
  'streak_5',
  'streak_10',
  'full_matchday',
  'competitions_5',
] as const;
export type AchievementKind = (typeof ACHIEVEMENT_KINDS)[number];

/** The round that completed a `full_matchday`. */
export interface AchievementRound {
  competition: { id: string; name: string };
  season_label: string;
  /** The competition's own words for the round, e.g. "Regular Season - 3". */
  round: string;
}

export interface Achievement {
  kind: AchievementKind;
  /**
   * ISO 8601: the stored time of what earned it -- the settlement for a
   * settled-prediction milestone, the first submission of the prediction for
   * `competitions_5`, the last settlement of the round for `full_matchday`.
   */
  earned_at: string;
  /** Only on `full_matchday`: the first round that earned it. Null otherwise. */
  round: AchievementRound | null;
}

export interface Achievements {
  rules_version: string;
  /** Earliest first; an achievement is earned once, the first time. */
  earned: Achievement[];
  /** ISO 8601, when this was derived (on read). */
  computed_at: string;
}

/**
 * `GET /users/:username/achievements`, `GET /me/achievements`. Follows the
 * member's prediction-history visibility, because an achievement says when
 * and where they predicted.
 */
export type AchievementsResponse =
  | { kind: 'visible'; username: string; is_self: boolean; achievements: Achievements }
  | { kind: 'restricted'; username: string; visibility: 'friends' | 'private' };

// ---------------------------------------------------------------------------
// Leaderboards (blueprint 9.3, T-055): members ranked by their current
// rating, behind a minimum-sample filter so one lucky result cannot rank
// above established performers.
// ---------------------------------------------------------------------------

export interface LeaderboardEntry {
  /** 1-based; members with the same rating, sample and name share none. */
  rank: number;
  username: string;
  rating: number;
  tier: RatingTier;
  settled_count: number;
  provisional: boolean;
  established: boolean;
  formula_version: string;
  /**
   * ISO 8601: when this member's current snapshot was computed, or, on a
   * month or season board, when the period rating was computed (on read).
   */
  computed_at: string;
}

/**
 * Who a board is drawn from (T-641): every member, or the signed-in viewer
 * and their accepted friends. `group` is the group board (T-243), which has
 * its own route.
 */
export const LEADERBOARD_SCOPES = ['everyone', 'friends'] as const;
export type LeaderboardScope = (typeof LEADERBOARD_SCOPES)[number];

export const LEADERBOARD_PERIOD_KINDS = ['all', 'month', 'season'] as const;
export type LeaderboardPeriodKind = (typeof LEADERBOARD_PERIOD_KINDS)[number];

/**
 * Which settlements a board ranks (T-641).
 *
 * - `all`: the current rating, from the stored snapshots.
 * - `month`: the rating computed over the settlements made in one calendar
 *   month, UTC (`from` inclusive, `to` exclusive).
 * - `season`: the rating computed over the settlements of fixtures in every
 *   competition's season with this label (e.g. `2025/26`); `null` when no
 *   season has a settled prediction yet.
 */
export type LeaderboardPeriod =
  | { kind: 'all' }
  | { kind: 'month'; month: string; from: string; to: string }
  | { kind: 'season'; label: string | null };

/** `GET /leaderboard?scope=&period=&month=&season=&competition=&language=&min_settled=&limit=&offset=`. */
export interface LeaderboardResponse {
  scope: LeaderboardScope | 'group';
  period: LeaderboardPeriod;
  /** Months (`YYYY-MM`) and season labels with settled predictions, newest first: the pickers. */
  available_periods: { months: string[]; seasons: string[] };
  /**
   * The competition the board is narrowed to (T-843): each member's rating
   * is `computeRating` over their settlements on that competition's fixtures
   * only (within `period`), and the minimum-sample filter counts those alone
   * (D-037). Null for every competition.
   */
  competition: { id: string; name: string } | null;
  /** Competitions with settled predictions, most recently settled first: the picker. */
  available_competitions: { id: string; name: string }[];
  /**
   * The language the board is narrowed to (T-844): only members whose chosen
   * interface language has this primary subtag (`ar`, `pt`), and -- because
   * that choice is not public -- only those whose prediction history the
   * viewer may read. Null for every language.
   */
  language: string | null;
  /** name@semver of the leaderboard rules (floor, presets, page sizes, recency). */
  rules_version: string;
  /**
   * T-2061 (D-500): on the all-time board (no period, no competition) only
   * members with a settled prediction settled within this many days are
   * listed. Null on a month, season or competition board, which rates that
   * period's settlements and does not apply it.
   */
  active_within_days: number | null;
  /** The filter applied: at least this many settled predictions to be ranked. */
  min_settled: number;
  /**
   * The lowest `min_settled` the board accepts: a constant of the rules
   * version (D-152), not the console's provisional count, though version 1
   * set both to 30.
   */
  floor: number;
  /** Suggested filter values for the UI. */
  presets: number[];
  /** Members ranked under this filter, before paging. */
  total: number;
  limit: number;
  offset: number;
  /** ISO 8601, when this page was assembled. */
  generated_at: string;
  entries: LeaderboardEntry[];
}

/** Blueprint 9.4: eligibility for high-rating privileges. Career Points are not an input. */
export interface PrivilegeEligibility {
  eligible: boolean;
  /** What is missing; empty when eligible. */
  reasons: string[];
  rules_version: string;
}

/** `GET /me/eligibility`. */
export interface EligibilityResponse {
  username: string;
  eligibility: PrivilegeEligibility;
}
