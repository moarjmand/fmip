import type { SocialExperiment, SocialExperimentResult, SocialNetwork } from '@fmip/contracts';
import {
  SOCIAL_BASELINE_DAYS,
  SOCIAL_COMPARE_UNTIL_DAYS,
  SOCIAL_DIRECTION_FROM,
} from '@fmip/contracts/console';
import { type Comparable, sideBySide } from './compare';
import { addDays, daysIn, londonDay } from './learning-rules';

/**
 * What an experiment's posts did against those of the days before it (T-2333,
 * D-602), by the same rules two groups are compared with (D-601). It says
 * what came after the change, never that the change did it.
 */

export interface ExperimentDays {
  from: string;
  until: string;
  ended_at: Date | null;
}

const DAY_MS = 86_400_000;

/** The days it really ran: to its last, or to the day a person ended it. Null: ended before it began. */
export function ranUntil(e: ExperimentDays): string | null {
  if (e.ended_at === null) return e.until;
  const ended = londonDay(e.ended_at);
  if (ended < e.from) return null;
  return ended < e.until ? ended : e.until;
}

/** As many days as it ran, 28 at most, up to the day before it. */
export function baselineOf(e: ExperimentDays): SocialExperiment['baseline'] {
  const days = Math.min(SOCIAL_BASELINE_DAYS, daysIn(e.from, ranUntil(e) ?? e.until));
  return { from: addDays(e.from, -days), until: addDays(e.from, -1) };
}

/** Networks with an experiment that is not ended: one change at a time is read. */
export const networksInExperiment = (
  experiments: readonly { network: SocialNetwork; ended_at: Date | null }[],
): Set<SocialNetwork> =>
  new Set(experiments.filter((e) => e.ended_at === null).map((e) => e.network));

/** When every post of it is old enough to compare: the end of its last day and nine more. */
const readableFrom = (until: string): Date =>
  new Date(Date.parse(`${addDays(until, 1)}T00:00:00Z`) + SOCIAL_COMPARE_UNTIL_DAYS * DAY_MS);

/** `posts`: its network's comparable posts, those of its days and its baseline's at least. */
export function experimentResult(
  e: ExperimentDays,
  posts: readonly Comparable[],
  now: Date,
): SocialExperimentResult {
  const until = ranUntil(e);
  if (until === null) return { state: 'not_run' };
  const today = londonDay(now);
  if (today < e.from) return { state: 'planned' };
  if (e.ended_at === null && today <= until) return { state: 'running' };
  const readable = readableFrom(until);
  if (now < readable) return { state: 'counting', from: readable.toISOString() };

  const between = (from: string, to: string) =>
    posts.filter((p) => {
      const day = londonDay(p.published_at);
      return day >= from && day <= to;
    });
  const baseline = baselineOf(e);
  const sides = sideBySide(between(e.from, until), between(baseline.from, baseline.until));
  const { a: during, b: before, ratio, wins, higher, lower, unsure } = sides;
  return {
    state: unsure
      ? 'unsure'
      : Math.min(during.posts, before.posts) < SOCIAL_DIRECTION_FROM
        ? 'too_few'
        : higher
          ? 'up'
          : lower
            ? 'down'
            : 'no_clear_difference',
    before,
    during,
    ratio,
    wins,
  };
}
