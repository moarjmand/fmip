import { describe, expect, it } from 'vitest';
import {
  RATING_FORMULA,
  RATING_FORMULA_V1,
  RATING_FORMULA_V2,
  computeRating as computeUnder,
  tierOf,
  type RatingFormula,
  type RatingInput,
} from './internal/formula';
import { LEADERBOARD_RULES_V1 } from './internal/leaderboard';

let counter = 0;
const input = (over: Partial<RatingInput> = {}): RatingInput => {
  counter += 1;
  return {
    settlementId: `s${String(counter).padStart(4, '0')}`,
    settledAt: `2026-01-${String(((counter - 1) % 28) + 1).padStart(2, '0')}T12:00:00.000Z`,
    correct: true,
    scorePredicted: false,
    scoreCorrect: null,
    confidence: 3,
    difficulty: null,
    ...over,
  };
};
/**
 * Version 1 by default here: the cases below pin version 1's numbers, which
 * must stay reproducible for the snapshots it wrote (rule 8). Version 2's
 * difference is its own block at the end.
 */
const computeRating = (
  history: readonly RatingInput[],
  formula: RatingFormula = RATING_FORMULA_V1,
) => computeUnder(history, formula);
const many = (n: number, over: Partial<RatingInput> = {}): RatingInput[] =>
  Array.from({ length: n }, () => input(over));

describe('computeRating', () => {
  it('is null with nothing settled, and provisional below thirty', () => {
    expect(computeRating([])).toBeNull();
    const r = computeRating(many(20));
    expect(r?.provisional).toBe(true);
    expect(r?.established).toBe(false);
    expect(computeRating(many(30))?.provisional).toBe(false);
    expect(computeRating(many(50))?.established).toBe(true);
  });

  it('without a model, twenty correct picks at confidence 3 score 77.5', () => {
    const r = computeRating(many(20));
    // result 1, exact 0, consistency 1, confidence 0.5 → 60 + 0 + 15 + 2.5
    expect(r?.components).toEqual({ result: 1, exact_score: 0, consistency: 1, confidence: 0.5 });
    expect(r?.rating).toBe(77.5);
    expect(r?.tier).toBe('platinum');
  });

  it('always picking the strongest favourite is not enough: difficulty adjusts the credit', () => {
    const favourites = computeRating(many(20, { difficulty: 0.8 }));
    const upsets = computeRating(many(20, { difficulty: 0.2 }));
    expect(favourites?.components.result).toBe(0.3); // 20 × 0.2 / (20 × 2/3)
    expect(upsets?.components.result).toBe(1); // 20 × 0.8 / 13.33 → capped
    expect(favourites?.rating).toBe(35.5);
    expect(upsets?.rating).toBe(77.5);
    expect(favourites!.rating).toBeLessThan(upsets!.rating);
  });

  it('rewards exact scores, scaled, and confidence only when right', () => {
    const exact = computeRating([
      ...many(5, { scorePredicted: true, scoreCorrect: true }),
      ...many(15, { scorePredicted: true, scoreCorrect: false }),
    ]);
    expect(exact?.components.exact_score).toBe(1); // 5/20 × 4
    const bold = computeRating(many(20, { confidence: 5 }));
    const boldWrong = computeRating(many(20, { correct: false, confidence: 5 }));
    const timidWrong = computeRating(many(20, { correct: false, confidence: 1 }));
    expect(bold?.components.confidence).toBe(1);
    expect(boldWrong?.components.confidence).toBe(0);
    expect(timidWrong?.components.confidence).toBe(1);
    expect(boldWrong!.rating).toBeLessThan(timidWrong!.rating);
  });

  it('measures consistency across recent blocks and is neutral with little history', () => {
    const streaky = computeRating([
      ...many(10, { correct: true }),
      ...many(10, { correct: false }),
    ]);
    expect(streaky?.components.consistency).toBe(0); // blocks 1,1,0,0
    const steady = computeRating(
      Array.from({ length: 20 }, (_, i) => input({ correct: i % 2 === 0 })),
    );
    expect(steady?.components.consistency).toBe(0.8); // alternating: blocks of 3/5 and 2/5
    const little = computeRating(many(5, { correct: false }));
    expect(little?.components.consistency).toBe(0.5);
  });

  it('is deterministic and names its formula: the same records give the same hash and number', () => {
    const history = [...many(12, { difficulty: 0.5 }), ...many(3, { correct: false })];
    const a = computeRating(history);
    const b = computeRating([...history].reverse());
    expect(a).toEqual(b);
    expect(a?.inputsHash).toHaveLength(64);
    expect(
      computeRating(history, { ...RATING_FORMULA_V1, version: 'performance-rating@1.0.1' })
        ?.inputsHash,
    ).not.toBe(a?.inputsHash);
    expect(RATING_FORMULA_V1.version).toBe('performance-rating@1.0.0');
  });

  it('bands tiers on the configured bounds', () => {
    expect(tierOf(39.9, RATING_FORMULA_V1)).toBe('bronze');
    expect(tierOf(40, RATING_FORMULA_V1)).toBe('silver');
    expect(tierOf(69.9, RATING_FORMULA_V1)).toBe('gold');
    expect(tierOf(85, RATING_FORMULA_V1)).toBe('elite');
  });
});

describe('the window and the floor (D-388, D-390)', () => {
  it('keeps the formula window at or above the leaderboard floor', () => {
    // `settled_count` is the window's count (the last `window` settled
    // picks). The web draws "N of floor" only below the floor, which is true
    // only while every count under the floor is every settled pick -- that
    // is, while the window is not smaller than the floor.
    expect(RATING_FORMULA_V1.window).toBeGreaterThanOrEqual(LEADERBOARD_RULES_V1.floor);
    const settled = computeRating(many(LEADERBOARD_RULES_V1.floor - 1));
    expect(settled?.settledCount).toBe(LEADERBOARD_RULES_V1.floor - 1);
    expect(computeRating(many(RATING_FORMULA_V1.window + 20))?.settledCount).toBe(
      RATING_FORMULA_V1.window,
    );
  });
});

describe('version 2: a pick without a published forecast adds nothing to the result (T-2127, D-516)', () => {
  const v1 = (history: RatingInput[]) => computeUnder(history, RATING_FORMULA_V1)!;
  const v2 = (history: RatingInput[]) => computeUnder(history, RATING_FORMULA_V2)!;

  it('is the formula in force, and differs from version 1 only in that rule', () => {
    expect(RATING_FORMULA).toBe(RATING_FORMULA_V2);
    expect(RATING_FORMULA_V2.version).toBe('performance-rating@2.0.0');
    expect(RATING_FORMULA_V1.unforecastPicks).toBe('neutral');
    expect({ ...RATING_FORMULA_V2, version: '', unforecastPicks: '' }).toEqual({
      ...RATING_FORMULA_V1,
      version: '',
      unforecastPicks: '',
    });
  });

  it('obvious favourites in unforecast cup ties no longer earn what an even call does', () => {
    // Ten correct even calls (model 1/3 on what happened) and ten correct
    // picks on matches the model never forecast.
    const even = many(10, { difficulty: 1 / 3 });
    const cupTies = many(10, { difficulty: null });
    // Version 1 credits the cup ties at the neutral 1/3: as much as the even calls.
    expect(v1([...even, ...cupTies]).components.result).toBe(1);
    expect(v1(even).components.result).toBe(1);
    // Version 2 rates the even calls alone; the cup ties change nothing there.
    expect(v2([...even, ...cupTies]).components.result).toBe(1);
    // Ten favourites at 80% plus ten unforecast ties: version 1 lifts the
    // result with the neutral credit, version 2 keeps the favourites' own.
    const favourites = many(10, { difficulty: 0.8 });
    expect(v1([...favourites, ...cupTies]).components.result).toBe(0.65); // (10×0.2 + 10×2/3) / (20×2/3)
    expect(v2([...favourites, ...cupTies]).components.result).toBe(0.3); // 10×0.2 / (10×2/3)
    expect(v2([...favourites, ...cupTies]).rating).toBeLessThan(
      v1([...favourites, ...cupTies]).rating,
    );
  });

  it('a wrong pick without a forecast no longer drags the result down either', () => {
    const right = many(10, { difficulty: 0.5 });
    const wrongUnforecast = many(10, { correct: false, difficulty: null });
    expect(v1([...right, ...wrongUnforecast]).components.result).toBe(0.375); // 10×0.5 / (20×2/3)
    expect(v2([...right, ...wrongUnforecast]).components.result).toBe(0.75); // 10×0.5 / (10×2/3)
  });

  it('the unforecast pick still settles: counted, and in exact score, consistency and confidence', () => {
    const history = [
      ...many(10, { difficulty: 0.5 }),
      ...many(5, { difficulty: null, scorePredicted: true, scoreCorrect: true, confidence: 5 }),
    ];
    const a = v1(history);
    const b = v2(history);
    expect(b.settledCount).toBe(15);
    expect(b.components.exact_score).toBe(a.components.exact_score);
    expect(b.components.consistency).toBe(a.components.consistency);
    expect(b.components.confidence).toBe(a.components.confidence);
    expect(b.components.result).not.toBe(a.components.result);
  });

  it('with no forecast pick in the window the result component is 0: nothing earned there yet', () => {
    const r = v2(many(20, { difficulty: null }));
    expect(r.components).toEqual({ result: 0, exact_score: 0, consistency: 1, confidence: 0.5 });
    expect(r.rating).toBe(17.5); // 0 + 0 + 15 + 2.5
    expect(v1(many(20, { difficulty: null })).rating).toBe(77.5);
  });

  it('every forecast pick: the two versions give the same number, under different hashes', () => {
    const history = [
      ...many(12, { difficulty: 0.4 }),
      ...many(8, { correct: false, difficulty: 0.6 }),
    ];
    expect(v2(history).rating).toBe(v1(history).rating);
    expect(v2(history).components).toEqual(v1(history).components);
    // A new version is a new snapshot at the recompute pass, even where nothing moved.
    expect(v2(history).inputsHash).not.toBe(v1(history).inputsHash);
  });
});
