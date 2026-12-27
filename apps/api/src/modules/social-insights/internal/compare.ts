import type {
  SocialCompareBy,
  SocialGroupKey,
  SocialInsightComparison,
  SocialInsightGroup,
  SocialInsightSpread,
  SocialNetwork,
  SocialTangle,
} from '@fmip/contracts';
import {
  SOCIAL_COMPARE_BY,
  SOCIAL_DIRECTION_FROM,
  SOCIAL_GROUPS,
  SOCIAL_MEDIAN_FROM,
  SOCIAL_SUGGEST_FROM,
} from '@fmip/contracts/console';

/**
 * Comparing two groups of one network's posts by their headline count at
 * seven days (T-2332, D-601). A handful of posts, a few of them far above the
 * rest, so: medians, never means; the share of pairs won beside the ratio; no
 * verdict on few posts, none that one lucky post makes, and none without
 * saying what else differs between the two groups.
 */

/** A post as it is compared: its groups, and its count when it has a sure one. */
export interface Comparable {
  published_at: Date;
  /** Its id. */
  competition: string | null;
  groups: Partial<Record<SocialCompareBy, SocialGroupKey>>;
  /** `unsure`: a 0 that may be "not reported". */
  value: number | 'unsure';
}

/** The first group is higher from this ratio of the medians and this share of pairs on. */
export const HIGHER_RATIO = 1.3;
export const HIGHER_WINS = 0.7;
export const STRONG_WINS = 0.75;
/** More unsure counts than this in a group, and it has no median. */
export const UNSURE_SHARE = 0.25;
/** Two groups differ in something else too when their mixes of it are further apart than about a third. */
export const TANGLED_FROM = 0.35;

/** What a post says decides when it is sent, so these two are one difference, not two. */
const SAME_THING: Partial<Record<SocialCompareBy, SocialCompareBy>> = {
  moment: 'subject',
  subject: 'moment',
};

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The share of all pairs the first group wins, a tie being half; null with an empty group. */
export function winShare(a: readonly number[], b: readonly number[]): number | null {
  if (a.length === 0 || b.length === 0) return null;
  let won = 0;
  for (const x of a) for (const y of b) won += x > y ? 1 : x === y ? 0.5 : 0;
  return won / (a.length * b.length);
}

/** The middle and the ends of some posts' counts; no middle for fewer than `SOCIAL_MEDIAN_FROM`. */
export function spread(posts: readonly Pick<Comparable, 'value'>[]): SocialInsightSpread {
  const values = posts.flatMap((p) => (p.value === 'unsure' ? [] : [p.value]));
  const enough = values.length >= SOCIAL_MEDIAN_FROM && !tooUnsure(posts);
  return {
    posts: values.length,
    median: enough ? median(values) : null,
    lowest: values.length === 0 ? null : Math.min(...values),
    highest: values.length === 0 ? null : Math.max(...values),
  };
}

const tooUnsure = (posts: readonly Pick<Comparable, 'value'>[]): boolean =>
  posts.filter((p) => p.value === 'unsure').length > posts.length * UNSURE_SHARE;

const clearlyHigher = (a: readonly number[], b: readonly number[]): boolean => {
  const over = median(b)!;
  const wins = winShare(a, b)!;
  // Over a median of 0 any ratio is infinite: the pairs alone decide.
  return wins >= HIGHER_WINS && median(a)! >= over * HIGHER_RATIO && median(a)! > over;
};

/** Without its largest: the test that one lucky post is not the whole difference. */
const withoutBest = (values: readonly number[]): number[] =>
  [...values].sort((a, b) => b - a).slice(1);

/** Two sides of posts and which is clearly higher, also without each side's best post. */
export interface SideBySide {
  a: SocialInsightSpread;
  b: SocialInsightSpread;
  /** Whether each side has the posts a direction needs; without them the next two are null. */
  directed: boolean;
  /** a's median over b's. */
  ratio: number | null;
  /** Of all pairs, how many a wins. */
  wins: number | null;
  higher: boolean;
  lower: boolean;
  /** Too many counts of a side may be "not reported". */
  unsure: boolean;
}

export function sideBySide(
  a: readonly Pick<Comparable, 'value'>[],
  b: readonly Pick<Comparable, 'value'>[],
): SideBySide {
  const [va, vb] = [sure(a), sure(b)];
  const [sa, sb] = [spread(a), spread(b)];
  const directed = Math.min(va.length, vb.length) >= SOCIAL_DIRECTION_FROM;
  const over = (x: readonly number[], y: readonly number[]) =>
    directed && clearlyHigher(x, y) && clearlyHigher(withoutBest(x), withoutBest(y));
  return {
    a: sa,
    b: sb,
    directed,
    ratio:
      !directed || sa.median === null || sb.median === null || sb.median === 0
        ? null
        : sa.median / sb.median,
    wins: directed ? winShare(va, vb) : null,
    higher: over(va, vb),
    lower: over(vb, va),
    unsure: tooUnsure(a) || tooUnsure(b),
  };
}

/** How far apart two groups' mixes of something are: 0 the same, 1 nothing in common. */
function apart(a: readonly (string | null)[], b: readonly (string | null)[]): number {
  const share = (of: readonly (string | null)[], key: string | null) =>
    of.filter((k) => k === key).length / of.length;
  return (
    [...new Set([...a, ...b])].reduce((sum, k) => sum + Math.abs(share(a, k) - share(b, k)), 0) / 2
  );
}

/** Whether most of either group went out at a time the other was not published in. */
function otherPeriod(a: readonly Comparable[], b: readonly Comparable[]): boolean {
  const times = (of: readonly Comparable[]) => of.map((p) => p.published_at.getTime());
  const from = Math.max(Math.min(...times(a)), Math.min(...times(b)));
  const to = Math.min(Math.max(...times(a)), Math.max(...times(b)));
  const outside = (of: readonly Comparable[]) =>
    times(of).filter((t) => t < from || t > to).length / of.length;
  return outside(a) > TANGLED_FROM || outside(b) > TANGLED_FROM;
}

const mostlyOne = (of: readonly Comparable[]): boolean =>
  of.some(
    (p) =>
      p.competition !== null &&
      of.filter((q) => q.competition === p.competition).length > of.length / 2,
  );

/** What differs between two groups beside what they are compared by, if by anything. */
export function tangledWith(
  by: SocialCompareBy | null,
  a: readonly Comparable[],
  b: readonly Comparable[],
): SocialTangle[] {
  if (a.length === 0 || b.length === 0) return [];
  const found: SocialTangle[] = SOCIAL_COMPARE_BY.filter(
    (other) =>
      other !== by &&
      (by === null || other !== SAME_THING[by]) &&
      apart(
        a.map((p) => p.groups[other] ?? null),
        b.map((p) => p.groups[other] ?? null),
      ) > TANGLED_FROM,
  );
  if (otherPeriod(a, b)) found.push('period');
  if (mostlyOne(a) || mostlyOne(b)) found.push('competition');
  // The two of one thing are named once, by the plainer word.
  return found.includes('moment') ? found.filter((t) => t !== 'subject') : found;
}

/**
 * One network's posts by one thing: the two groups with the most comparable
 * posts, the higher first; null when all its posts are of one group.
 */
export function compare(
  network: SocialNetwork,
  by: SocialCompareBy,
  posts: readonly Comparable[],
): SocialInsightComparison | null {
  const order = SOCIAL_GROUPS[by] as readonly SocialGroupKey[];
  const groups = order
    .map((key) => ({ key, posts: posts.filter((p) => p.groups[by] === key) }))
    .filter((g) => g.posts.length > 0)
    .sort((x, y) => sure(y.posts).length - sure(x.posts).length)
    .slice(0, 2);
  if (groups.length < 2) return null;
  const [first, second] = groups as [(typeof groups)[0], (typeof groups)[0]];
  const { directed } = sideBySide(first.posts, second.posts);
  const firstWins = winShare(sure(first.posts), sure(second.posts));
  // Until there are enough, which of the two is ahead is not said, by their order either.
  const swapped = directed
    ? firstWins !== null && firstWins < 0.5
    : order.indexOf(second.key) < order.indexOf(first.key);
  const [a, b] = swapped ? [second, first] : [first, second];
  const { higher, unsure, ratio, wins } = sideBySide(a.posts, b.posts);
  const tangled = tangledWith(by, a.posts, b.posts);
  const [ga, gb] = [group(a), group(b)];
  const enough = Math.min(ga.posts, gb.posts);
  return {
    network,
    by,
    groups: [ga, gb],
    verdict: unsure ? 'unsure' : !directed ? 'too_few' : higher ? 'higher' : 'no_clear_difference',
    ratio,
    wins,
    tangled,
    strong:
      higher &&
      !unsure &&
      enough >= SOCIAL_SUGGEST_FROM &&
      wins !== null &&
      wins >= STRONG_WINS &&
      tangled.length === 0,
  };
}

const sure = (posts: readonly Pick<Comparable, 'value'>[]): number[] =>
  posts.flatMap((p) => (p.value === 'unsure' ? [] : [p.value]));

const group = (g: { key: SocialGroupKey; posts: readonly Comparable[] }): SocialInsightGroup => ({
  key: g.key,
  ...spread(g.posts),
  values: sure(g.posts).sort((x, y) => y - x),
});
