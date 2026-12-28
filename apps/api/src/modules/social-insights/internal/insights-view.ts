import type {
  SocialCounting,
  SocialExperiment,
  SocialFigure,
  SocialFollowerCount,
  SocialInsightAtWeek,
  SocialInsightComparison,
  SocialInsightFigure,
  SocialInsightNetwork,
  SocialInsightPost,
  SocialInsightReading,
  SocialInsightsView,
  SocialMark,
  SocialNetwork,
  SocialReadingState,
  SocialSuggestion,
} from '@fmip/contracts';
import {
  SOCIAL_COMPARE_AT_DAYS,
  SOCIAL_COMPARE_BY,
  SOCIAL_COMPARE_UNTIL_DAYS,
  SOCIAL_COUNTED_DAYS,
  SOCIAL_DIRECTION_FROM,
  SOCIAL_FIGURES,
  SOCIAL_HEADLINE,
  SOCIAL_NETWORKS,
  SOCIAL_TIME_ZONE,
  SOCIAL_TOP_COMPETITIONS,
  SOCIAL_TRAIL_DAYS,
  wallClock,
} from '@fmip/contracts/console';
import type { PostOutcomes, PublishedPost } from '../../social-publishing/social-ledger.service';
import { type Comparable, compare, spread } from './compare';
import {
  type DatedPost,
  baselineOf,
  experimentResult,
  networksInExperiment,
} from './experiment-result';
import { londonDay } from './learning-rules';
import type { StoredExperiment } from './learning-store';

/**
 * How our posts were received, put together for the console (T-2332, D-601):
 * pure, from what publishing recorded and what was read of the counts. Every
 * number says when it was taken, a missing one why it is missing, and nothing
 * here is an estimate.
 */

export type Figures = Partial<Record<SocialFigure, number>>;

/** What is kept of one post's counts. */
export interface PostReadings {
  latest: { as_of: Date; figures: Figures };
  /** The first reading of some of its days (`READ_AT_AGES`), by its age in whole days. */
  at_age: ReadonlyMap<number, { as_of: Date; figures: Figures }>;
  /** The largest each count ever was. */
  highest: Figures;
}

export interface PostCheck {
  found: 'read' | 'none_yet' | 'undated' | 'not_listed';
  checked_at: Date;
}

export interface InsightsInput {
  now: Date;
  /** The posts shown and compared are those sent since. */
  since: Date;
  reading: SocialInsightsView['reading'];
  /** Newest first; the older ones are read for the experiments alone. */
  posts: readonly PublishedPost[];
  readings: ReadonlyMap<string, PostReadings>;
  checks: ReadonlyMap<string, PostCheck>;
  outcomes: PostOutcomes;
  marks: ReadonlyMap<string, SocialMark[]>;
  experiments: readonly StoredExperiment[];
  followers: SocialFollowerCount[];
}

const DAY_MS = 86_400_000;
const daysBetween = (from: Date, to: Date): number =>
  Math.floor((to.getTime() - from.getTime()) / DAY_MS);

const COMPARE_AGES = Array.from(
  { length: SOCIAL_COMPARE_UNTIL_DAYS - SOCIAL_COMPARE_AT_DAYS },
  (_, i) => SOCIAL_COMPARE_AT_DAYS + i,
);
/** The ages whose first reading is needed: the trail's and the days a post is compared at. */
export const READ_AT_AGES: readonly number[] = [
  ...new Set<number>([...SOCIAL_TRAIL_DAYS, ...COMPARE_AGES]),
];

/** The provider takes counts once a day: a post without any after two days should have some. */
export const COUNTS_BY_DAYS = 2;

/** Read this close to the end of a post's counted days, its counts are its last. */
const TO_THE_END_DAYS = 2;

/** Why a count of how many saw it is not an action: nobody has to do anything to be counted. */
const SEEN: readonly SocialFigure[] = ['reach', 'impressions', 'views'];
const WATCHED: readonly SocialFigure[] = ['watch_avg_ms', 'watch_total_ms'];
/** Another post's count shows the network supplies it, when read within these days. */
const SUPPLIED_WITHIN_DAYS = 30;

/** Where a post of each network lives; an address anywhere else is not shown. */
const HOSTS: Readonly<Record<SocialNetwork, readonly string[]>> = {
  instagram: ['instagram.com', 'www.instagram.com'],
  x: ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'],
};

export function postAddress(network: SocialNetwork, url: string | null): string | null {
  if (url === null || !URL.canParse(url)) return null;
  const at = new URL(url);
  const plain = at.protocol === 'https:' && at.username === '' && at.password === '';
  return plain && at.port === '' && HOSTS[network].includes(at.hostname) ? at.href : null;
}

/** Everything the console's page on the posts' reception shows. */
export function insightsView(input: InsightsInput): SocialInsightsView {
  const { now, outcomes } = input;
  const shown = input.posts.filter((p) => p.sent_at >= input.since);
  const posts = shown.map((post) => postView(post, input));
  const comparable = comparables(shown, input);
  // Each post's day is worked out once, however many experiments there are.
  const dated = datedPosts(input);
  const comparisons = SOCIAL_NETWORKS.flatMap((network) =>
    SOCIAL_COMPARE_BY.flatMap((by) => compare(network, by, comparable.get(network)!) ?? []),
  );
  const networks: SocialInsightNetwork[] = outcomes.networks.map((n) => ({
    ...n,
    headline: SOCIAL_HEADLINE[n.network],
    posts: posts.filter((p) => p.network === n.network).length,
    at_week: spread(comparable.get(n.network)!),
  }));
  const view = {
    checked_at: now.toISOString(),
    reading: input.reading,
    networks,
    outcomes: outcomes.outcomes,
    losses: outcomes.losses,
    wait: outcomes.wait,
    weeks: outcomes.weeks,
    approvals_from: outcomes.approvals_from,
    stopped_since: outcomes.stopped_since,
    waiting: outcomes.waiting,
    posts,
    comparisons,
    experiments: input.experiments.map((e): SocialExperiment => ({
      ...e,
      created_at: e.created_at.toISOString(),
      ended_at: e.ended_at?.toISOString() ?? null,
      baseline: baselineOf(e),
      result: experimentResult(e, dated.get(e.network)!, now),
    })),
    followers: input.followers,
  };
  return { ...view, suggestions: suggest(view, networksInExperiment(input.experiments)) };
}

/** Each network's posts that can be compared: old enough, and counted at the right age. */
function comparables(
  posts: readonly PublishedPost[],
  input: InsightsInput,
): Map<SocialNetwork, Comparable[]> {
  const out = new Map<SocialNetwork, Comparable[]>(SOCIAL_NETWORKS.map((n) => [n, []]));
  for (const post of posts) {
    const counted = comparableOf(post, input);
    if (counted !== null) out.get(post.network)!.push(counted);
  }
  return out;
}

function comparableOf(post: PublishedPost, { readings, now }: InsightsInput): Comparable | null {
  const at = atWeek(post, readings.get(post.id), now);
  if (at.state !== 'known' && at.state !== 'unsure') return null;
  return {
    published_at: post.sent_at,
    competition: post.competition_id,
    groups: groupsOf(post),
    value: at.state === 'known' ? at.value : 'unsure',
  };
}

/** Every published post on its London day, for the experiments; none when there are none. */
function datedPosts(input: InsightsInput): Map<SocialNetwork, DatedPost[]> {
  const out = new Map<SocialNetwork, DatedPost[]>(SOCIAL_NETWORKS.map((n) => [n, []]));
  if (input.experiments.length === 0) return out;
  for (const post of input.posts) {
    out
      .get(post.network)!
      .push({ day: londonDay(post.sent_at), counted: comparableOf(post, input) });
  }
  return out;
}

function postView(post: PublishedPost, input: InsightsInput): SocialInsightPost {
  const readings = input.readings.get(post.id);
  const headline = SOCIAL_HEADLINE[post.network];
  // Each by its name: a field publishing adds for itself does not leave with the rest.
  return {
    id: post.id,
    network: post.network,
    subject: post.subject,
    medium: post.medium,
    match: post.match,
    week: post.week,
    body: post.body,
    url: postAddress(post.network, post.url),
    published_at: post.sent_at.toISOString(),
    video_id: post.video_id,
    duration_ms: post.duration_ms,
    reading: readingView(post, readings, input),
    at_week: atWeek(post, readings, input.now),
    trail: SOCIAL_TRAIL_DAYS.flatMap((day) => {
      const at = readings?.at_age.get(day);
      const value = at?.figures[headline];
      return at === undefined || value === undefined
        ? []
        : // As `atWeek` has it: a 0 here is not told apart from a count that was left out.
          [{ day, as_of: at.as_of.toISOString(), value, ...(value === 0 && { unsure: true }) }];
    }),
    marks: input.marks.get(post.id) ?? [],
  };
}

function readingView(
  post: PublishedPost,
  readings: PostReadings | undefined,
  input: InsightsInput,
): SocialInsightReading {
  const check = input.checks.get(post.id);
  const counting = countingOf(post, readings, check, input.now);
  if (readings === undefined) {
    const state: SocialReadingState =
      check === undefined || check.found === 'read'
        ? 'not_read'
        : // By its age when we asked: that it is older today says nothing of its counts.
          check.found === 'none_yet' &&
            daysBetween(post.sent_at, check.checked_at) >= COUNTS_BY_DAYS
          ? 'none_given'
          : check.found;
    return { state, as_of: null, counting, figures: {} };
  }
  const { latest, highest } = readings;
  const seen = SEEN.some((f) => (latest.figures[f] ?? 0) > 0);
  const figures: Partial<Record<SocialFigure, SocialInsightFigure>> = {};
  for (const figure of SOCIAL_FIGURES) {
    const value = latest.figures[figure];
    if (value === undefined) continue;
    const sure =
      value > 0 ||
      (seen &&
        !SEEN.includes(figure) &&
        !WATCHED.includes(figure) &&
        (highest[figure] ?? 0) === 0 &&
        suppliedElsewhere(figure, post, input));
    figures[figure] = sure ? { value } : { value, unsure: true };
  }
  return { state: 'counted', as_of: latest.as_of.toISOString(), counting, figures };
}

function countingOf(
  post: PublishedPost,
  readings: PostReadings | undefined,
  check: PostCheck | undefined,
  now: Date,
): SocialCounting {
  const days = SOCIAL_COUNTED_DAYS[post.network];
  if (daysBetween(post.sent_at, now) < days) return 'going';
  // Asked near the end, with no newer count or none at all: there is no more to come either.
  const asked = [readings?.latest.as_of, check?.checked_at].filter((at) => at !== undefined);
  return asked.some((at) => daysBetween(post.sent_at, at) >= days - TO_THE_END_DAYS)
    ? 'ended'
    : 'cut_short';
}

/** Whether the network lately gave this count, above 0, for another post of ours of the same kind. */
const suppliedElsewhere = (
  figure: SocialFigure,
  post: PublishedPost,
  { posts, readings, now }: InsightsInput,
): boolean =>
  posts.some((other) => {
    if (other.id === post.id || other.network !== post.network || other.medium !== post.medium) {
      return false;
    }
    const latest = readings.get(other.id)?.latest;
    return (
      latest !== undefined &&
      (latest.figures[figure] ?? 0) > 0 &&
      daysBetween(latest.as_of, now) < SUPPLIED_WITHIN_DAYS
    );
  });

/** The count a post is compared by: its headline as first read on its seventh or eighth day. */
function atWeek(
  post: PublishedPost,
  readings: PostReadings | undefined,
  now: Date,
): SocialInsightAtWeek {
  const at = COMPARE_AGES.map((age) => readings?.at_age.get(age)).find((r) => r !== undefined);
  if (at !== undefined) {
    const value = at.figures[SOCIAL_HEADLINE[post.network]];
    if (value === undefined) return { state: 'not_supplied' };
    // Nobody at all seeing a post is not told apart from a count that was left out.
    return value === 0
      ? { state: 'unsure' }
      : { state: 'known', value, as_of: at.as_of.toISOString() };
  }
  if (now.getTime() - post.sent_at.getTime() < SOCIAL_COMPARE_UNTIL_DAYS * DAY_MS) {
    const from = new Date(post.sent_at.getTime() + SOCIAL_COMPARE_AT_DAYS * DAY_MS);
    return { state: 'counting', from: from.toISOString() };
  }
  const readLater =
    readings !== undefined &&
    daysBetween(post.sent_at, readings.latest.as_of) >= SOCIAL_COMPARE_UNTIL_DAYS;
  return { state: readLater ? 'late' : 'not_counted' };
}

/** The groups a post is compared in, by London time; a week's check has no match and no moment. */
function groupsOf(post: PublishedPost): Comparable['groups'] {
  const { date, minutes } = wallClock(post.sent_at, SOCIAL_TIME_ZONE);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const groups: Comparable['groups'] = {
    medium: post.medium,
    subject: post.subject,
    time: minutes < 12 * 60 ? 'morning' : minutes < 17 * 60 ? 'afternoon' : 'evening',
    day: weekday === 0 || weekday === 6 ? 'weekend' : 'weekday',
  };
  if (post.subject !== 'weekly_model_check') {
    groups.moment = post.subject === 'forecast_pre_match' ? 'before' : 'after';
    groups.match =
      post.competition_rank !== null && post.competition_rank <= SOCIAL_TOP_COMPETITIONS
        ? 'top'
        : 'other';
  }
  return groups;
}

/** Losses worth a change: this many, and this share of what was approved. */
export const LOST_FROM = 3;
export const LOST_SHARE = 0.2;

/**
 * What to try next, the most pressing first, each with the numbers it rests
 * on. A network with an experiment that is not ended is offered no other
 * change: two at once cannot be told apart.
 */
export function suggest(
  view: Omit<SocialInsightsView, 'suggestions'>,
  trying: ReadonlySet<SocialNetwork> = new Set(),
): SocialSuggestion[] {
  const out: SocialSuggestion[] = [];
  const { reading } = view;
  const counted = view.posts.some((p) => p.reading.state === 'counted');
  if (!reading.on) out.push({ kind: 'turn_on' });
  else if (reading.last_run !== null && reading.last_run.refusal !== null) {
    out.push({
      kind: 'reading_refused',
      refusal: reading.last_run.refusal,
      since: reading.refused_since ?? reading.last_run.at,
    });
  } else {
    const without = view.posts.filter((p) => p.reading.state === 'none_given').length;
    if (!counted && without >= LOST_FROM) out.push({ kind: 'no_counts', posts: without });
  }

  for (const { network, ready, reason, since } of view.networks) {
    if (ready !== false || reason === null || since === null) continue;
    const waiting = view.waiting.find((w) => w.network === network)?.posts ?? 0;
    out.push({ kind: 'connect', network, reason, since, waiting });
  }
  for (const { network, posts, room } of view.waiting) {
    if (posts > room) out.push({ kind: 'too_many', network, waiting: posts, room });
  }

  const enough = (lost: number, approved: number) =>
    lost >= LOST_FROM && lost >= approved * LOST_SHARE;
  const sum = (of: readonly number[]) => of.reduce((a, b) => a + b, 0);
  const late = sum(view.outcomes.map((o) => o.lost.too_late ?? 0));
  const approved = sum(view.outcomes.map((o) => o.approved));
  if (enough(late, approved)) {
    out.push({
      kind: 'approve_sooner',
      lost: late,
      approved,
      wait_minutes: view.wait?.minutes ?? null,
    });
  }
  for (const o of view.outcomes) {
    const lost = (o.lost.crowded ?? 0) + (o.lost.day_full ?? 0);
    // Fewer posts is a change too: none is offered beside an open experiment (D-602).
    if (!trying.has(o.network) && enough(lost, o.approved)) {
      out.push({ kind: 'choose_fewer', network: o.network, lost, approved: o.approved });
    }
  }

  for (const { id, network, title, ended_at, result } of view.experiments) {
    const readable = 'before' in result;
    if (ended_at === null && readable) {
      out.push({ kind: 'conclude', network, experiment: id, title });
    }
  }

  for (const c of view.comparisons) {
    if (trying.has(c.network)) continue;
    const [a, b] = c.groups;
    const what = { network: c.network, by: c.by, group: a.key, over: b.key };
    if (c.strong && c.wins !== null) {
      out.push({
        kind: 'more_of',
        ...what,
        posts: [a.posts, b.posts],
        ratio: c.ratio,
        wins: c.wins,
      });
    } else if (c.verdict === 'higher' && c.tangled.length > 0) {
      out.push({ kind: 'untangle', ...what, with: c.tangled });
    }
  }
  if (reading.on) {
    for (const network of SOCIAL_NETWORKS) {
      const nearest = nearestToAnswer(view.comparisons.filter((c) => c.network === network));
      if (nearest !== null) out.push({ kind: 'keep_collecting', network, ...nearest });
    }
  }
  return out;
}

/** The comparison closest to its first verdict, when a network has none yet. */
function nearestToAnswer(
  comparisons: readonly SocialInsightComparison[],
): { by: SocialInsightComparison['by']; have: number; need: number } | null {
  if (comparisons.some((c) => c.verdict !== 'too_few')) return null;
  const smaller = comparisons
    .map((c) => ({ by: c.by, have: Math.min(c.groups[0].posts, c.groups[1].posts) }))
    .sort((a, b) => b.have - a.have)[0];
  return smaller === undefined ? null : { ...smaller, need: SOCIAL_DIRECTION_FROM };
}
