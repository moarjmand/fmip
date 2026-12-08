/**
 * The internal contract between `apps/api` and the model service (T-063).
 *
 * The Pydantic twin is `apps/model/fmip_model/service/contract.py`; the two
 * change together, and the contract test in `apps/api` validates the
 * service's real output against these shapes. Nothing here is served to the
 * browser as-is: the forecast boundary (T-064) stores versions and exposes
 * its own shapes.
 */

import type { CoverageState } from './coverage';
import type { EntityMedia } from './media';
import type { ScoreConflict } from './scores';

export interface ModelForecastRequest {
  /** Catalog fixture UUID; echoed back, never interpreted by the model. */
  fixture_id: string;
  home_team_id: string;
  away_team_id: string;
  /** football-data.co.uk division code the fixture belongs to, e.g. `E0`. */
  division: string;
  /** ISO 8601 with zone. The model uses only history before this. */
  kickoff_at: string;
  /**
   * Each side's XI strength before the kick-off (T-534): the mean season rating
   * of the announced XI, or else of the last XI less the players reported out
   * (D-081). Absent or null when either side cannot be measured; a version
   * that does not use it ignores it.
   */
  xi_strength?: ModelXiStrength | null;
}

export interface ModelXiStrength {
  home: number;
  away: number;
  /** Both XIs announced, rather than expected. */
  confirmed: boolean;
}

export interface ModelProbabilities {
  home: number;
  draw: number;
  away: number;
}

export interface ModelExpectedGoals {
  home: number;
  away: number;
}

export interface ModelScorelineProbability {
  home: number;
  away: number;
  probability: number;
}

export type ModelLeadingFactorKind = 'team_strength' | 'home_advantage' | 'attack_vs_defence';

export interface ModelLeadingFactor {
  factor: ModelLeadingFactorKind;
  favours: 'home' | 'away' | 'neither';
  /** Signed, on the log-expected-goals scale. */
  magnitude: number;
  note: string;
}

export interface ModelInputs {
  model_version: string;
  /** ISO date. History up to and including this day was used. */
  fit_date: string;
  matches_used: number;
  elo_used: boolean;
  history_from: string | null;
  /** Mirrors `CoverageState`: the fit had everything it wants, or not. */
  data_completeness: 'available' | 'limited';
}

export interface ModelForecastAvailable {
  fixture_id: string;
  status: 'available';
  /** ISO 8601. */
  computed_at: string;
  probabilities: ModelProbabilities;
  expected_goals: ModelExpectedGoals;
  most_likely_scorelines: ModelScorelineProbability[];
  leading_factors: ModelLeadingFactor[];
  inputs: ModelInputs;
}

export type ModelUnavailableReason = 'team_not_mapped' | 'no_history' | 'division_not_loaded';

export interface ModelForecastUnavailable {
  fixture_id: string;
  status: 'unavailable';
  computed_at: string;
  reason: ModelUnavailableReason;
  detail: string;
}

export type ModelForecastResponse = ModelForecastAvailable | ModelForecastUnavailable;

export interface ModelHealth {
  status: 'ok';
  service: 'model';
  model_version: string;
  checked_at: string;
  /** Club Elo as the training store recorded it (T-920); absent from an older service. */
  elo_source?: ModelEloSource | null;
  /** The versions in shadow, oldest first (T-1102); absent from an older service. */
  candidate_versions?: string[];
}

/**
 * One candidate the model service runs in shadow (T-1102, D-140), from
 * `GET /candidates`: the name its route takes (`<name>-<version>`) and the
 * model version its forecasts are stored under.
 */
export interface ModelCandidate {
  name: string;
  model_version: string;
}

/**
 * Club Elo's state (T-920, D-111): the newest load that succeeded and the
 * newest that failed. `unanswered_since` is the newest success, else the
 * oldest failure since, so days without an answer can be counted; null when
 * the source was never asked.
 */
export interface ModelEloSource {
  source: 'clubelo';
  /** Whether the service asks Club Elo itself each day (`MODEL_CLUBELO_REFRESH`). */
  refresh: boolean;
  /**
   * Retired (D-162, T-947): no version the service serves reads Club Elo, so
   * it is never asked and the watchdog drops its condition. Absent (read as
   * false) from a service older than T-947.
   */
  retired?: boolean;
  state: 'recorded' | 'unreadable';
  /** ISO date of the newest snapshot that loaded. */
  last_succeeded_day: string | null;
  last_succeeded_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  unanswered_since: string | null;
  detail: string | null;
}

// ---------------------------------------------------------------------------
// The forecast boundary's own shapes (T-064): what apps/api serves about
// stored forecast versions. Immutable rows, so a version is never edited;
// the list is how the match centre shows what changed between versions.
// ---------------------------------------------------------------------------

/** Why a version was computed (blueprint 6.4). */
export type ForecastKind = 'early' | 'lineups_predicted' | 'lineups_confirmed' | 'manual';

export type ForecastUnavailableReason =
  | ModelUnavailableReason
  | 'competition_not_mapped'
  /** Clubs of different leagues, as in a European cup: the model rates within one (T-503). */
  | 'cross_competition'
  | 'model_unreachable'
  | 'contract_violation';

export interface ForecastVersion {
  id: string;
  fixture_id: string;
  /** 1 for the first version of a fixture, then counting up. */
  version_number: number;
  kind: ForecastKind;
  /** name@semver, as the model reported it. */
  model_version: string;
  /** ISO 8601, when the model computed it. */
  computed_at: string;
  status: 'available' | 'unavailable';
  /** Present when available. The three total exactly 1 at four decimals. */
  probabilities: ModelProbabilities | null;
  expected_goals: ModelExpectedGoals | null;
  most_likely_scorelines: ModelScorelineProbability[] | null;
  leading_factors: ModelLeadingFactor[] | null;
  data_completeness: 'available' | 'limited' | null;
  /**
   * What the model was working from, verbatim, as it reported it (T-121).
   *
   * Stored with every version so that the difference between two versions can
   * be attributed to something rather than asserted. `null` when the model
   * could not answer and so reported no inputs.
   */
  inputs: ModelInputs | null;
  /** Present when unavailable. */
  unavailable_reason: ForecastUnavailableReason | null;
  unavailable_detail: string | null;
}

/** `GET /fixtures/:id/forecasts`. */
export interface ForecastVersionsResponse {
  fixture_id: string;
  coverage: CoverageState;
  /** ISO 8601 of the latest version, or null when none exists (rule 4). */
  last_updated_at: string | null;
  latest: ForecastVersion | null;
  /** Oldest first. */
  versions: ForecastVersion[];
}

// ---------------------------------------------------------------------------
// Post-match evaluation (T-066): one forecast version scored against the
// full-time score, and model performance per competition as a query over
// those records. Immutable rows; pre-kick-off versions only in the aggregates.
// ---------------------------------------------------------------------------

export type MatchOutcome = 'home' | 'draw' | 'away';

export interface ForecastEvaluation {
  id: string;
  forecast_id: string;
  fixture_id: string;
  version_number: number;
  kind: ForecastKind;
  model_version: string;
  computed_at: string;
  evaluated_at: string;
  /** The version was computed before kick-off. Only such versions count in aggregates. */
  pre_kickoff: boolean;
  actual: { home: number; away: number };
  outcome: MatchOutcome;
  /** Probability the version gave the outcome that happened. */
  p_outcome: number;
  /** -ln(p_outcome). Uniform is ln 3 ≈ 1.098612; lower is better. */
  log_loss: number;
  /** Squared error over the three outcome indicators. Uniform is 2/3; lower is better. */
  brier: number;
  /**
   * Ranked probability score over the ordered outcomes home, draw, away (T-1369,
   * D-187): computed when read from the version's stored probabilities, never
   * stored. Lower is better; uniform scores 5/18 on a decided match, 1/9 on a draw.
   */
  rps: number;
  correct: boolean;
  scoreline_hit: boolean;
}

export interface FixtureEvaluationsResponse {
  fixture_id: string;
  coverage: CoverageState;
  last_updated_at: string | null;
  /** Oldest version first. */
  evaluations: ForecastEvaluation[];
  /**
   * The match's stored scores contradict each other (T-1819, D-414): every
   * evaluation here was scored against one of the two numbers, so none is
   * served (`evaluations` empty, `coverage` `limited`) and no surface states
   * that number or a winner. The model's aggregates still count them (D-139).
   */
  score_conflict?: ScoreConflict | null;
}

export interface ModelPerformanceRow {
  model_version: string;
  kind: ForecastKind;
  versions_evaluated: number;
  fixtures_evaluated: number;
  log_loss: number;
  brier: number;
  /** Share of versions whose most probable outcome happened. */
  accuracy: number;
  /** Share of versions whose most likely scoreline was the final score. */
  scoreline_accuracy: number;
}

export interface ModelPerformanceResponse {
  competition_id: string;
  season_id: string | null;
  /** `limited` when finished fixtures exist that no pre-kick-off version covers. */
  coverage: CoverageState;
  last_updated_at: string | null;
  finished_fixtures: number;
  fixtures_evaluated: number;
  /** Versions that answered `unavailable`: gaps, never scored. */
  unavailable_versions: number;
  /** Versions computed after kick-off: evaluated, but excluded from `rows`. */
  post_kickoff_versions: number;
  reference: { uniform_log_loss: number; uniform_brier: number };
  rows: ModelPerformanceRow[];
}

/**
 * `GET /forecasts?fixtures=<id>,<id>` — the latest model forecast for several
 * fixtures at once (T-136).
 *
 * Only the latest version: a list is for scanning, and the version history that
 * makes `GET /fixtures/:id/forecasts` worth reading belongs on the match centre
 * where there is room to explain it. `latest` is null when the model has no
 * answer for that fixture, which is a normal state and not an error.
 */
export interface ForecastListEntry {
  fixture_id: string;
  latest: ForecastVersion | null;
}

export interface ForecastListResponse {
  fixtures: ForecastListEntry[];
}

/** How many fixtures one request may ask about. */
export const MAX_FORECAST_FIXTURES = 50;

/**
 * `GET /forecasts/pre-kickoff?fixtures=<id>,<id>` — what the scores card
 * summarises (T-940, D-114).
 *
 * The latest published version **computed before kick-off**, for several
 * fixtures at once. Before a match that is simply the latest version; once it
 * has started, a version recomputed during or after it is not the forecast the
 * match was played against, so the card keeps showing the one that was (the
 * same line the evaluation draws, `pre_kickoff`, T-066).
 *
 * A summary, not a version: the probabilities and what a reader needs to know
 * whose they are and when they were made. The inputs, factors and scorelines
 * stay on the match centre, so a Saturday of fifty matches is a small answer.
 */
export interface ForecastSummary {
  version_number: number;
  kind: ForecastKind;
  /** name@semver, as the model reported it. */
  model_version: string;
  computed_at: string;
  status: 'available' | 'unavailable';
  /** Present when available. The three total exactly 1 at four decimals. */
  probabilities: ModelProbabilities | null;
  /** Present when unavailable. */
  unavailable_reason: ForecastUnavailableReason | null;
}

export interface ForecastSummaryEntry {
  fixture_id: string;
  /** Null when no version was computed before kick-off: the card says so. */
  pre_kickoff: ForecastSummary | null;
}

export interface ForecastSummaryListResponse {
  fixtures: ForecastSummaryEntry[];
}

/**
 * Pre-kick-off forecasts a candidate needs before its promotion can be
 * decided (D-082, T-535). Below it the console shows the count, never a verdict.
 */
export const PROMOTION_MINIMUM = 300;

/** A candidate against the published version on the same matches of one competition. */
export interface CandidateCompetitionRecord {
  competition: { id: string; name: string };
  /**
   * Pairs scored: a (fixture, forecast kind) where both the candidate and the
   * published version have a pre-kick-off evaluation (D-031), the latest of each.
   */
  pairs: number;
  /** The published version(s) the pairs were scored against. */
  published_versions: string[];
  /** Null for a version being judged: its pairs are counted, never scored here (T-1771, D-380). */
  candidate: { log_loss: number; brier: number } | null;
  published: { log_loss: number; brier: number } | null;
}

/** One candidate's shadow record (T-1103), from the stored evaluations (T-066). */
export interface CandidateRecord {
  model_version: string;
  /**
   * Whether the model service offers it now: false for a candidate that has
   * left shadow but whose record stays; null when the service did not answer.
   */
  in_shadow: boolean | null;
  /** Pre-kick-off forecasts evaluated after the match: the count toward the minimum. */
  pre_kickoff_evaluated: number;
  /** Pre-kick-off forecasts whose match has not been evaluated yet. */
  pre_kickoff_awaiting: number;
  /** Available forecasts computed after kick-off: never counted (D-031). */
  after_kickoff: number;
  /**
   * Being judged (T-1771, D-380): its competitions give the pairs' counts
   * only, until the weekly watch's one look is recorded.
   */
  withheld?: boolean;
  /** The candidate's own refusals (`unavailable`), which are never scored. */
  unavailable: number;
  competitions: CandidateCompetitionRecord[];
  /** Whether it is answering at all (T-1165): what the System page and the watchdog read. */
  shadow: CandidateShadowHealth;
}

/**
 * How far back a candidate's last failure is looked for (T-1165). Older
 * failures are not shown; `last_failure` null says "none in this many days".
 */
export const CANDIDATE_FAILURE_LOOKBACK_DAYS = 7;

/**
 * Whether a candidate in shadow answers (T-1165). A candidate is asked for
 * every forecast the published version is asked for and the model service
 * answered (T-1102); it *fails* one when nothing is stored for it -- the call
 * failed, which is logged as `forecast.shadow_failed` with the reason, since
 * a failed call stores nothing (D-140). A refusal (`unavailable`, with the
 * model's reason) is an answer, counted in `unavailable`, not a failure.
 *
 * Counted only from its first stored version on: forecasts made before it
 * was in shadow were never asked of it. A candidate with no stored version
 * has `first_answered_at` null, which the page says as "never answered",
 * never as zero failures.
 */
export interface CandidateShadowHealth {
  /** Its oldest stored shadow version, answer or refusal; null: it has never answered. */
  first_answered_at: string | null;
  /** Its newest stored shadow version. */
  last_answered_at: string | null;
  /** The last 24 hours: forecasts asked of it, and those it stored nothing for. */
  day: { asked: number; failed: number };
  /** The newest forecast in `CANDIDATE_FAILURE_LOOKBACK_DAYS` it stored nothing for. */
  last_failure: { at: string; fixture_id: string } | null;
}

/** `GET /admin/model/candidates` (T-1103). Administrators only. */
export interface CandidateRecordsResponse {
  minimum: number;
  /** Whether the model service answered its candidate list. */
  service: 'answered' | 'unreachable';
  candidates: CandidateRecord[];
  generated_at: string;
}

// ---------------------------------------------------------------------------
// Model accuracy over time (T-1369, D-187): the pre-kick-off evaluations
// (D-031) aggregated by the week or month of the match's kick-off (UTC).
// ---------------------------------------------------------------------------

/** How the evaluations are bucketed: ISO weeks (Monday first) or calendar months, UTC. */
export type AccuracyPeriod = 'week' | 'month';

export const ACCURACY_PERIODS: readonly AccuracyPeriod[] = ['week', 'month'];

/**
 * Matches a row needs before its figures are called `available`. Below it
 * the row is `limited` and its count is shown; with none it is `not_supplied`
 * and no figure is shown (rule 3). Matches, not forecasts: several versions
 * of one match are not independent evidence.
 */
export const ACCURACY_MINIMUM_MATCHES = 30;

/**
 * Means over a set of evaluated matches (T-1394, D-209): each match counted
 * once, by the last forecast computed before its kick-off -- the one the
 * match page shows as frozen at kick-off -- so `matches` is the sample every
 * figure is over and a share of 7 matches is a multiple of 1/7.
 */
export interface AccuracyMetrics {
  /**
   * Pre-kick-off forecast versions evaluated for those matches, every one of
   * them (D-031). Shown for what it is; no figure is averaged over it.
   */
  forecasts: number;
  /** Distinct matches: the sample every figure and the coverage state read. */
  matches: number;
  /** `not_supplied` with no match, `limited` below `ACCURACY_MINIMUM_MATCHES`. */
  coverage: CoverageState;
  /** Null when `matches` is 0: nothing is averaged out of nothing. */
  log_loss: number | null;
  brier: number | null;
  rps: number | null;
  /** Share of the matches whose most probable outcome happened. */
  accuracy: number | null;
  /**
   * The RPS a uniform forecast (1/3 each) scores on the same matches. It
   * depends on how many were draws, so it is per row; null with no match.
   */
  uniform_rps: number | null;
}

/** One week or month of a series. */
export interface AccuracyPoint extends AccuracyMetrics {
  /** `2026-W41` for a week, `2026-10` for a month. */
  period: string;
  /** The first day of the period, `YYYY-MM-DD` (UTC). */
  period_start: string;
}

/** What a forecast that knows nothing scores, for reference beside every row. */
export interface AccuracyReference {
  uniform_log_loss: number;
  uniform_brier: number;
  /** One outcome in three, in expectation. */
  uniform_accuracy: number;
}

/** One model version in one role, over one competition or all of them. */
export interface AdminAccuracySeries {
  role: 'published' | 'shadow';
  model_version: string;
  /**
   * A shadow version being judged (T-1771, D-380): its figures are null and
   * only the counts are given, as on the agents console, until the weekly
   * watch's one look is taken.
   */
  withheld?: boolean;
  /** Null: every competition together. */
  competition: { id: string; name: string } | null;
  total: AccuracyMetrics;
  /** Oldest period first; a period with no evaluated match is absent. */
  points: AccuracyPoint[];
}

/** `GET /admin/model/accuracy?period=week|month` (T-1369). Administrators only. */
export interface AdminModelAccuracyResponse {
  period: AccuracyPeriod;
  minimum_matches: number;
  reference: AccuracyReference;
  /** Published first, then shadow; per version the overall series, then per competition. */
  series: AdminAccuracySeries[];
  last_updated_at: string | null;
  generated_at: string;
}

/**
 * A week or month of the public page, with whether it is over (T-1751,
 * D-370): the page no longer infers a running week from the last scoring
 * time.
 */
export interface PublicAccuracyPoint extends AccuracyPoint {
  /** The first day after the period, `YYYY-MM-DD` (UTC): its end, exclusive. */
  period_end: string;
  /**
   * False while the period is still running: its end has not passed, or a
   * match of it with a published forecast made before kick-off is not scored
   * yet and kicked off recently enough that the API's evaluation tick would
   * still score it (its `EVALUATE_WINDOW_DAYS`, 14 days): a late result
   * still lands in a period called running, so a complete period's figures
   * do not change. A match still unscored past that window is never scored
   * by the tick and is outside the sample, like any unscored match.
   */
  complete: boolean;
}

/** The published forecasts over one competition, or all of them. */
export interface PublicAccuracySeries {
  /**
   * Null: every competition together. `logo` is the competition's logo from
   * the media boundary (T-1620, D-291), `not_supplied` when none is stored;
   * absent where a caller attached none (the weekly channel post).
   */
  competition: { id: string; name: string; logo?: EntityMedia } | null;
  /** The published model versions the figures are from, by name. */
  model_versions: string[];
  total: AccuracyMetrics;
  /** By ISO week or calendar month, as the response's `period` says, oldest first. */
  points: PublicAccuracyPoint[];
  /**
   * One competition's series only (T-2056, readiness 4870f2bb): its finished
   * matches, over all its seasons, from the earliest kick-off the model
   * forecast before (awarded ones are never scored, so not counted), so a
   * card can say "forecast for `total.matches` of `played`". Never fewer
   * than `total.matches`. Absent on the overall series, when the request
   * said `calibration=omit` (the home, competition and help pages, which do
   * not show it), and where a caller attached none.
   */
  played?: number;
}

// ---------------------------------------------------------------------------
// Calibration (T-1751, D-370, D-408): "when it says 60%, how often does it
// happen?" Every probability of each match's counted forecast (the last
// published one before kick-off, D-209) -- home, draw and away, pooled -- in
// ten steps of ten points, with how many of them happened. Aggregated on read
// from the stored forecasts and their evaluations alone (rule 8); nothing is
// written (rule 5).
// ---------------------------------------------------------------------------

/** The calibration's steps: ten of ten points each. */
export const CALIBRATION_STEPS = 10;

/**
 * Forecasts a step needs before its point is drawn solid; under it the point
 * is hollow with its count, and with no step at it there is no chart. Three
 * probabilities a match, so a step of 30 is at most 30 and at least 10
 * matches.
 */
export const CALIBRATION_MINIMUM_FORECASTS = 30;

export interface CalibrationBin {
  /** The step's lower bound, inclusive: 0, 0.1 … 0.9. */
  from: number;
  /** The upper bound, exclusive; the last step, 0.9 to 1, includes 1. */
  to: number;
  /** Probabilities that fell in the step. */
  forecasts: number;
  /** How many of those outcomes happened. */
  happened: number;
  /** The mean of those probabilities, where the point sits; null with none. */
  said: number | null;
}

export interface AccuracyCalibration {
  minimum_forecasts: number;
  /**
   * `not_supplied` with no forecast; `limited` when no step reaches the
   * minimum (no chart); `available` when at least one does (the thin steps
   * drawn hollow).
   */
  coverage: CoverageState;
  /** Always ten, lowest first; a step with no forecast has zeros and a null `said`. */
  bins: CalibrationBin[];
}

/** Every competition together, with its calibration. */
export interface PublicOverallSeries extends PublicAccuracySeries {
  competition: null;
  /**
   * Absent only when the request said `calibration=omit`: it does not depend
   * on the period, so a page that asks twice computes it once.
   */
  calibration?: AccuracyCalibration;
}

/**
 * One published model version on its own (T-1751): each match counted once,
 * under the version of its last published forecast before kick-off, so the
 * versions' matches add up to the overall series'. A shadow candidate is
 * never here.
 */
export interface PublicVersionSeries {
  model_version: string;
  total: AccuracyMetrics;
  /** By the response's period, oldest first. */
  points: PublicAccuracyPoint[];
  /** Absent only when the request said `calibration=omit`. */
  calibration?: AccuracyCalibration;
}

/**
 * `GET /model/accuracy?period=week|month` (T-1369; the week, T-1413): the
 * statistical model's published forecasts only -- never a shadow candidate,
 * never the founder's analysis or the community's consensus (rule 6).
 * Public; by month unless asked for weeks. `&calibration=omit` leaves the
 * calibration out (T-1751): the page's second request, for the weekly chart,
 * does not compute it again.
 */
export interface PublicModelAccuracyResponse {
  period: AccuracyPeriod;
  minimum_matches: number;
  reference: AccuracyReference;
  /** Every competition together. */
  overall: PublicOverallSeries;
  /**
   * Each competition the model has published a pre-kick-off forecast for, by
   * name; one with nothing evaluated yet is `not_supplied`, never left out.
   */
  competitions: PublicAccuracySeries[];
  /**
   * Each published version that has a counted match, the one with the latest
   * counted kick-off first (T-1751). Empty with nothing scored.
   */
  versions: PublicVersionSeries[];
  last_updated_at: string | null;
}

// ---------------------------------------------------------------------------
// The model's biggest miss of a day (T-1507, D-265): the home page's
// "forecast against reality" card. The statistical model's own published
// pre-kick-off version, read and never written (rule 5); never the founder's
// analysis or the community's consensus (rule 6).
// ---------------------------------------------------------------------------

/** One side of the match, or its competition, by canonical id (rule 1). */
export interface ModelUpsetEntity {
  id: string;
  name: string;
  short_name: string | null;
}

/**
 * The finished match whose result the model rated least likely: what
 * happened, and what the model said before kick-off, with whose version it
 * was and when it was computed.
 */
export interface ModelUpset {
  fixture_id: string;
  kickoff_at: string;
  competition: ModelUpsetEntity;
  season_id: string;
  home_team: ModelUpsetEntity;
  away_team: ModelUpsetEntity;
  /** The full-time score, the one the evaluation scores against (T-066). */
  score: { home: number; away: number };
  outcome: MatchOutcome;
  /** The probability the model gave `outcome`, 0..1 at four decimals. */
  probability: number;
  /** All three, as the version stored them (they total exactly 1). */
  probabilities: ModelProbabilities;
  /** The match's last published version computed before kick-off. */
  forecast: {
    version_number: number;
    kind: ForecastKind;
    /** name@semver, as the model reported it. */
    model_version: string;
    computed_at: string;
  };
}

/**
 * Why no match qualifies: no finished match with a full-time score in a
 * competition whose scores are fully covered, or finished matches but none
 * whose last pre-kick-off forecast was available on complete data.
 */
export type ModelUpsetGap = 'no_finished_match' | 'no_covered_forecast';

interface ModelUpsetDay {
  /** The day asked, YYYY-MM-DD, in `time_zone`. */
  date: string;
  /** IANA zone the day is read in; UTC unless asked. */
  time_zone: string;
  /** Finished matches of the day in fully covered competitions. */
  finished_matches: number;
  /** Matches of the day in those competitions not over yet (scheduled, live, suspended). */
  still_to_play: number;
  /** When any of the day's matches in those competitions last changed; null with none. */
  last_updated_at: string | null;
}

/**
 * `GET /model/upset?date=YYYY-MM-DD&tz=Area/City` (T-1507, D-265). Public.
 * Either a match, or an explicit `not_supplied` with the reason and no match
 * (rule 3): never an empty card that looks populated.
 */
export type ModelUpsetResponse =
  | (ModelUpsetDay & { coverage: 'available'; reason: null; upset: ModelUpset })
  | (ModelUpsetDay & { coverage: 'not_supplied'; reason: ModelUpsetGap; upset: null });
