import type { PracticeComparison, PracticeDials, PracticeLine } from '@fmip/contracts';
import { PRACTICE_DIAL_FULL, PRACTICE_STRENGTH } from '@fmip/contracts/console';
import { type Chances, type Coming, type Gain, forecaster, gainOf, lossOf } from './arithmetic';
import { studentAbove } from './bar';
import type { EditionTable } from './edition-bytes';

/**
 * The one judgement of a frozen setting (T-2510, D-662), from what was stored
 * before its matches began and how they ended. The same rows say the same
 * words again, whoever works them out and whenever.
 */

/** The version of this file's sums and interval; it is stored with every verdict. */
export const VERDICT_METHOD = 'practice-verdict@1';

/** From the last day a verdict counts to the day it is made: that day, and two more for late results. */
export const VERDICT_DAYS = 3;

/** How a match ended: 0 home, 1 draw, 2 away. */
export type Ending = 0 | 1 | 2;

/** A counted match: its numbers, what the setting said of it, and how it ended. */
export interface Counted extends Coming {
  /** The UTC day it was played on, in days since 1970. */
  day: number;
  said: Chances;
  /** The site's published forecast that stood when the numbers were made; null where there was none. */
  published: Chances | null;
  ending: Ending;
}

export interface Judgement {
  matches: number;
  /** Days with a counted match. Matches of one day share their news, so each day is one block. */
  days: number;
  /** Standard errors a gain had to clear at this setting's level. */
  bar: number;
  /** Against strength alone: its answer is the verdict. */
  strength: Against;
  machine: Against;
  lines: PracticeLine[];
}
export type Against = Omit<PracticeComparison, 'against'> & { spread: number };

const lossIn = (said: Chances, ending: Ending): number =>
  -Math.log(ending === 0 ? said.home : ending === 1 ? said.draw : said.away);

/** The database holds the stored answer to the same rule. */
export const wordOf = (low: number, high: number): PracticeComparison['answer'] =>
  low > 0 ? 'better' : high < 0 ? 'worse' : 'no_difference';

/**
 * Both comparisons are by the edition's last fit, as the setting's own
 * forecasts were: strength alone, and every dial at 100. `level` is how often
 * chance may pass for a difference, both ways, as fixed at the freeze.
 */
export function judgementOf(
  table: Pick<EditionTable, 'families' | 'sums'>,
  counted: readonly Counted[],
  level: number,
): Judgement {
  const under = (dials: PracticeDials) => forecaster(table, dials);
  const strength = under({ [PRACTICE_STRENGTH]: PRACTICE_DIAL_FULL });
  const machine = under(
    Object.fromEntries([...table.families.keys()].map((key) => [key, PRACTICE_DIAL_FULL])),
  );
  const losses = (of: (match: Counted) => number) => Float64Array.from(counted, of);
  const own = losses((match) => lossIn(match.said, match.ending));
  const others = {
    usual_rates: losses(({ base, ending }) => lossOf(base[0], base[1], ending)),
    strength: losses((match) => lossIn(strength(match), match.ending)),
    machine: losses((match) => lossIn(machine(match), match.ending)),
    published: losses(({ published, ending }) =>
      published === null ? Number.NaN : lossIn(published, ending),
    ),
  };
  const day = Int32Array.from(counted, (match) => match.day);
  const over = (other: Float64Array): Gain =>
    gainOf(
      own,
      other,
      day,
      () => true,
      (one) => one,
    );
  const first = over(others.strength);
  if (first.weeks < 2) throw new Error('matches of one day alone cannot judge a setting');
  const bar = studentAbove(level / 2, first.weeks - 1);
  const against = ({ gain, spread }: Gain): Against => {
    const [low, high] = [gain - bar * spread, gain + bar * spread];
    return { gain, spread, low, high, answer: wordOf(low, high) };
  };
  return {
    matches: first.matches,
    days: first.weeks,
    bar,
    strength: against(first),
    machine: against(over(others.machine)),
    lines: (Object.keys(others) as (keyof typeof others)[]).map((name) =>
      beside(name, others[name], own),
    ),
  };
}

/** A line on the matches it has, and the setting's own figure on just those. */
function beside(line: PracticeLine['line'], theirs: Float64Array, own: Float64Array): PracticeLine {
  let [loss, ours, matches] = [0, 0, 0];
  theirs.forEach((one, i) => {
    if (Number.isNaN(one)) return;
    loss += one;
    ours += own[i]!;
    matches += 1;
  });
  return {
    line,
    coverage: matches === 0 ? 'not_supplied' : matches < own.length ? 'limited' : 'available',
    matches,
    loss: matches === 0 ? null : loss / matches,
    own_loss: matches === 0 ? null : ours / matches,
  };
}
