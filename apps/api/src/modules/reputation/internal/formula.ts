import { createHash } from 'node:crypto';
import type { RatingComponents, RatingTier } from '@fmip/contracts';

/**
 * The Performance Rating formula (blueprint 9.1), version 1. Everything a
 * rating depends on is in this file: the weights, the windows, the
 * thresholds and the tier bands. A change to any of them is a new version
 * string, and every snapshot records which version produced it (rule 8: a
 * rating is recomputable from stored records and this config alone).
 *
 * Difficulty is the model's probability of the outcome that happened, from
 * its latest published forecast computed before `LEAST(first_live_at,
 * kickoff_at)` (T-2062), read from the stored forecast versions (immutable,
 * T-064). A correct pick earns `1 − difficulty`. Credit is normalised against
 * the neutral case, which is what stops "always pick the strongest favourite"
 * from reaching an elite rating: twenty correct picks at 80% model
 * probability earn 0.2 each, twenty at 20% earn 0.8 each.
 *
 * A pick on a match the model had no forecast for in time is where the
 * versions differ (`unforecastPicks`). Version 1 credits it at the neutral
 * 1/3, so an obvious favourite in an unforecast cup tie earns as much as
 * calling an even match. Version 2 (T-2127, D-516) leaves it out of the
 * result component and its normaliser: it still settles, still counts for
 * the settled count, exact score, consistency and confidence, and earns
 * nothing either way in the result.
 */
export interface RatingFormula {
  version: string;
  /** How many most recent settled predictions count. */
  window: number;
  weights: { result: number; exactScore: number; consistency: number; confidence: number };
  /** Exact-score hit rate is scaled by this before capping at 1 (exact scores are rare). */
  exactScale: number;
  /** Consistency looks at this many most recent predictions, in blocks of this size. */
  consistencyWindow: number;
  consistencyBlock: number;
  /** Below this many settled predictions consistency is neutral (0.5). */
  consistencyMin: number;
  /** Difficulty used when no pre-kick-off forecast exists and such picks are credited. */
  neutralDifficulty: number;
  /**
   * What the result component does with a pick whose match had no published
   * forecast before the cut (difficulty null): `neutral` credits it at
   * `neutralDifficulty` (version 1); `excluded` leaves it out of both the
   * credit and the normaliser (version 2, T-2127, D-516). With no forecast
   * pick at all in the window, `excluded` gives a result component of 0:
   * nothing has been earned there yet.
   */
  unforecastPicks: 'neutral' | 'excluded';
  /**
   * The provisional and established counts. Not the formula's own since
   * T-1160 (D-164): they are a `rating_threshold_version` row, applied with
   * `formulaUnder`, and every snapshot records the version it was computed
   * under. The values here are version 1's, for a computation with no
   * database (a unit test).
   */
  provisionalBelow: number;
  establishedAt: number;
  /** Upper bounds (exclusive) for the tiers below elite. */
  tiers: { bronze: number; silver: number; gold: number; platinum: number };
}

export const RATING_FORMULA_V1: RatingFormula = {
  version: 'performance-rating@1.0.0',
  window: 100,
  weights: { result: 0.6, exactScore: 0.2, consistency: 0.15, confidence: 0.05 },
  exactScale: 4,
  consistencyWindow: 20,
  consistencyBlock: 5,
  consistencyMin: 10,
  neutralDifficulty: 1 / 3,
  unforecastPicks: 'neutral',
  provisionalBelow: 30,
  establishedAt: 50,
  tiers: { bronze: 40, silver: 55, gold: 70, platinum: 85 },
};

/**
 * Version 2 (T-2127, D-516): version 1 with one change, a pick on a match
 * with no published forecast before the cut adds nothing to the result
 * component or its normaliser. Every other number is version 1's. Version 1
 * stays here, unchanged, so every snapshot it wrote is still recomputable
 * (rule 8).
 */
export const RATING_FORMULA_V2: RatingFormula = {
  ...RATING_FORMULA_V1,
  version: 'performance-rating@2.0.0',
  unforecastPicks: 'excluded',
};

/** The formula in force: what a recompute writes, and what is computed on read. */
export const RATING_FORMULA = RATING_FORMULA_V2;

/**
 * The formula with the thresholds of a `rating_threshold_version` in force
 * (T-1160, D-164). Only the provisional and established counts move; the
 * version string is the formula's, because the formula has not changed, and
 * the threshold version is recorded beside it on the snapshot.
 */
export function formulaUnder(
  formula: RatingFormula,
  thresholds: { provisionalBelow: number; establishedAt: number },
): RatingFormula {
  return {
    ...formula,
    provisionalBelow: thresholds.provisionalBelow,
    establishedAt: thresholds.establishedAt,
  };
}

/** One settled prediction as the formula sees it. */
export interface RatingInput {
  /** The settlement id; ordered and hashed so unchanged inputs are detectable. */
  settlementId: string;
  settledAt: string;
  correct: boolean;
  scorePredicted: boolean;
  scoreCorrect: boolean | null;
  /** 1–5. */
  confidence: number;
  /** Model probability of the outcome that happened, before the forecast cut (T-2062); null when none. */
  difficulty: number | null;
}

export interface RatingResult {
  rating: number;
  tier: RatingTier;
  provisional: boolean;
  established: boolean;
  settledCount: number;
  components: RatingComponents;
  inputsHash: string;
}

const round1 = (v: number): number => Math.round(v * 10) / 10;
const round4 = (v: number): number => Math.round(v * 10_000) / 10_000;
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

export function tierOf(rating: number, formula: RatingFormula): RatingTier {
  if (rating < formula.tiers.bronze) return 'bronze';
  if (rating < formula.tiers.silver) return 'silver';
  if (rating < formula.tiers.gold) return 'gold';
  if (rating < formula.tiers.platinum) return 'platinum';
  return 'elite';
}

/**
 * The identity of a computation: which rows, in which order, with which
 * difficulty, under which formula. The difficulty (rounded to 4 decimals, or
 * `-` with no forecast) is in it because it is read from the forecast
 * versions, not stored on the settlement: if it ever moved, a recompute must
 * see new inputs and write a new snapshot, not call them unchanged (T-2062,
 * rule 8).
 */
export function inputsHash(inputs: readonly RatingInput[], formula: RatingFormula): string {
  const hash = createHash('sha256');
  hash.update(formula.version);
  for (const input of inputs) {
    const difficulty = input.difficulty === null ? '-' : round4(input.difficulty).toFixed(4);
    hash.update(`|${input.settlementId}:${difficulty}`);
  }
  return hash.digest('hex');
}

/** The order the formula reads settlements in: settled time, then settlement id. */
export function byRatingOrder(a: RatingInput, b: RatingInput): number {
  return a.settledAt.localeCompare(b.settledAt) || a.settlementId.localeCompare(b.settlementId);
}

/**
 * The rating after each settlement, oldest first (T-640): step `k` is exactly
 * `computeRating` over the first `k` settlements in rating order. Only the
 * last `window` of them are handed over, which is what `computeRating` would
 * keep anyway, so a long history does not cost a full sort per step. There is
 * no second formula here: every number comes out of `computeRating`.
 */
export function ratingTrajectory<T extends RatingInput>(
  history: readonly T[],
  formula: RatingFormula = RATING_FORMULA,
): { input: T; settledTotal: number; result: RatingResult }[] {
  const ordered = [...history].sort(byRatingOrder);
  return ordered.map((input, index) => {
    const upTo = index + 1;
    const result = computeRating(ordered.slice(Math.max(0, upTo - formula.window), upTo), formula);
    // Never null: the slice holds at least this settlement.
    return { input, settledTotal: upTo, result: result as RatingResult };
  });
}

/**
 * Computes a rating over settled predictions (oldest first). Null when there
 * is nothing settled: a rating of 0 would look like a judgement.
 */
export function computeRating(
  history: readonly RatingInput[],
  formula: RatingFormula = RATING_FORMULA,
): RatingResult | null {
  const ordered = [...history].sort(byRatingOrder);
  const inputs = ordered.slice(-formula.window);
  const n = inputs.length;
  if (n === 0) return null;

  // Result: difficulty-adjusted credit, normalised against the neutral case.
  // Under `excluded` a pick without a forecast is in neither sum (T-2127).
  const neutralCredit = 1 - formula.neutralDifficulty;
  const credited =
    formula.unforecastPicks === 'excluded' ? inputs.filter((i) => i.difficulty !== null) : inputs;
  const earned = credited.reduce(
    (sum, i) => sum + (i.correct ? 1 - (i.difficulty ?? formula.neutralDifficulty) : 0),
    0,
  );
  const result = credited.length === 0 ? 0 : clamp01(earned / (credited.length * neutralCredit));

  // Exact score: hits over every settled prediction, scaled because exact scores are rare.
  const exactHits = inputs.filter((i) => i.scoreCorrect === true).length;
  const exactScore = clamp01((exactHits / n) * formula.exactScale);

  // Consistency: spread of accuracy across recent blocks; neutral with too little history.
  const recent = inputs.slice(-formula.consistencyWindow);
  let consistency = 0.5;
  if (recent.length >= formula.consistencyMin) {
    const blocks: number[] = [];
    for (
      let end = recent.length;
      end - formula.consistencyBlock >= 0;
      end -= formula.consistencyBlock
    ) {
      const block = recent.slice(end - formula.consistencyBlock, end);
      blocks.push(block.filter((i) => i.correct).length / block.length);
    }
    consistency = clamp01(1 - (Math.max(...blocks) - Math.min(...blocks)));
  }

  // Confidence: rewarded when right, costly when wrong.
  const confidence = clamp01(
    inputs.reduce((sum, i) => {
      const c = (i.confidence - 1) / 4;
      return sum + (i.correct ? c : 1 - c);
    }, 0) / n,
  );

  const total =
    formula.weights.result * result +
    formula.weights.exactScore * exactScore +
    formula.weights.consistency * consistency +
    formula.weights.confidence * confidence;
  const rating = round1(100 * clamp01(total));

  return {
    rating,
    tier: tierOf(rating, formula),
    provisional: n < formula.provisionalBelow,
    established: n >= formula.establishedAt,
    settledCount: n,
    components: {
      result: round4(result),
      exact_score: round4(exactScore),
      consistency: round4(consistency),
      confidence: round4(confidence),
    },
    inputsHash: inputsHash(inputs, formula),
  };
}
