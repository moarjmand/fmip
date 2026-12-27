/**
 * How the social posts were received (T-2330, D-600): the agents console's
 * reading of the counts the publishing service keeps for the posts we sent
 * through it. Aggregate counts only, never who. Runtime values are on
 * `@fmip/contracts/console`; the types are in the barrel.
 */

import type { SocialNetwork, SocialNotReadyReason } from './social-publishing';

/**
 * The counts kept of a post, in our words. Which of them a network supplies,
 * and for which kind of post, is the network's to say: one it does not offer
 * is absent, never zero. A 0 is the service's, and it writes 0 both for
 * nothing and for a count the network left out of its report: on its own it is
 * "none, or not reported" (D-601 says when it may be read as none).
 */
export const SOCIAL_FIGURES = [
  /** People who saw it, each once. */
  'reach',
  /** Times it was shown, the same person again included. */
  'impressions',
  'views',
  'likes',
  'comments',
  /** Sent on to someone. */
  'shares',
  /** Posted again by others. */
  'reposts',
  'saves',
  'clicks',
  /** New followers the network credits to the post. */
  'follows',
  'watch_avg_ms',
  'watch_total_ms',
] as const;
export type SocialFigure = (typeof SOCIAL_FIGURES)[number];

/** Why the counts could not be read. */
export const SOCIAL_READ_REFUSALS = [
  /** No key is entered, or the stored one does not open. */
  'not_set',
  'unreadable',
  /** The service does not know the key. */
  'rejected',
  /** The key is known, and may not read the posts' counts. */
  'no_permission',
  /** The service asked for a pause. */
  'paused',
  /** No answer came. */
  'unreachable',
  /** It answered with a refusal of its own. */
  'refused',
  /** It answered, and the answer is not one we can read. */
  'unexpected',
] as const;
export type SocialReadRefusal = (typeof SOCIAL_READ_REFUSALS)[number];

// ---------------------------------------------------------------------------
// `GET /console/social/insights` (T-2332, D-601).
// ---------------------------------------------------------------------------

/**
 * The one count a network's posts are compared by: how many saw it. The rest
 * are shown beside it and never ranked.
 */
export const SOCIAL_HEADLINE: Readonly<Record<SocialNetwork, SocialFigure>> = {
  instagram: 'reach',
  x: 'impressions',
};

/** Days after sending for which the service still takes a post's counts; then they stay as they are. */
export const SOCIAL_COUNTED_DAYS: Readonly<Record<SocialNetwork, number>> = {
  instagram: 30,
  x: 20,
};

/** A post is compared by its count once it is this many days old, read before it is two days older. */
export const SOCIAL_COMPARE_AT_DAYS = 7;
export const SOCIAL_COMPARE_UNTIL_DAYS = 9;
/** Posts a side before a median, before a direction, and before a suggestion. */
export const SOCIAL_MEDIAN_FROM = 5;
export const SOCIAL_DIRECTION_FROM = 8;
export const SOCIAL_SUGGEST_FROM = 12;
/** A match of one of the site's this many best-known competitions counts as a top one. */
export const SOCIAL_TOP_COMPETITIONS = 5;
/** The days the approved posts' outcomes are counted over, the weeks and the published posts shown. */
export const SOCIAL_LOSS_DAYS = 28;
export const SOCIAL_INSIGHT_WEEKS = 8;
export const SOCIAL_INSIGHT_DAYS = 90;
/** The ages, in days, a post's headline count is shown at. */
export const SOCIAL_TRAIL_DAYS = [1, 3, 7] as const;

export type SocialMedium = 'card' | 'clip';

/**
 * A count as it may be shown. `unsure`: the 0 the service writes both for none
 * and for a count the network left out, with nothing to tell which.
 */
export interface SocialInsightFigure {
  value: number;
  unsure?: true;
}

export type SocialReadingState =
  /** There are counts. */
  | 'counted'
  /** The service has the post and no counts yet. */
  | 'none_yet'
  /** It has none after two days, when it should: the key may not be allowed to read them. */
  | 'none_given'
  /** It gave counts with no usable time; none is shown. */
  | 'undated'
  /** It does not list the post. */
  | 'not_listed'
  /** It has not been asked about this post. */
  | 'not_read';

/** Whether the network still counts a post for the service (`SOCIAL_COUNTED_DAYS`). */
export type SocialCounting =
  | 'going'
  /** Its days are over, and we asked to their end: what we hold is all there will be. */
  | 'ended'
  /** Its days are over, and we did not ask at their end: it may have had more. */
  | 'cut_short';

export interface SocialInsightReading {
  state: SocialReadingState;
  /** When the service took the counts from the network. */
  as_of: string | null;
  counting: SocialCounting;
  /** Only what the network supplies for the post; an absent one is "not supplied". */
  figures: Partial<Record<SocialFigure, SocialInsightFigure>>;
}

/** A post's headline count at seven days, the one it is compared by, or why there is none. */
export type SocialInsightAtWeek =
  | { state: 'known'; value: number; as_of: string }
  /** Too young: comparable from this time. */
  | { state: 'counting'; from: string }
  /** First read after the ninth day: true, and of another age than the others. */
  | { state: 'late' }
  | { state: 'unsure' }
  | { state: 'not_supplied' }
  /** Old enough, and not counted on its seventh or eighth day. */
  | { state: 'not_counted' };

export interface SocialInsightMatch {
  id: string;
  home: string;
  away: string;
  competition: string;
  kick_off: string;
}

/** What every row about one post says of it. */
export interface SocialInsightPostName {
  id: string;
  network: SocialNetwork;
  /** What it says, whatever carries it. */
  subject: SocialInsightSubject;
  medium: SocialMedium;
  /** Null for a week's model check. */
  match: SocialInsightMatch | null;
  week: string | null;
}

export const SOCIAL_INSIGHT_SUBJECTS = [
  'forecast_pre_match',
  'model_verdict',
  'result',
  'weekly_model_check',
] as const;
export type SocialInsightSubject = (typeof SOCIAL_INSIGHT_SUBJECTS)[number];

export interface SocialInsightPost extends SocialInsightPostName {
  body: string;
  /** The post on the network, when its address is known. */
  url: string | null;
  published_at: string;
  /** Of a clip: its file's id, whose poster is kept when the file is not, and its length. */
  video_id: string | null;
  duration_ms: number | null;
  reading: SocialInsightReading;
  at_week: SocialInsightAtWeek;
  /** The headline count as first read at each of these ages (`SOCIAL_TRAIL_DAYS`). */
  trail: ({ day: number; as_of: string } & SocialInsightFigure)[];
  /** What the console's people said of it. */
  marks: SocialMark[];
}

/** Why an approved post never went out. */
export const SOCIAL_LOSS_CAUSES = [
  /** No free publishing time was left when it was approved. */
  'too_late',
  /** There was one or more, and other posts took them all. */
  'crowded',
  /** A time was free, and the day already had its limit. */
  'day_full',
  /** The network could not be posted to. */
  'not_connected',
  /** A person had stopped all publishing. */
  'stopped',
  /** The forecast on the match's page changed. */
  'forecast_changed',
  /** A check refused it when its turn came. */
  'check_failed',
  /** The network was asked, and refused it. */
  'network_refused',
  /** A time was free, and what we keep does not say why it did not go. */
  'not_recorded',
] as const;
export type SocialLossCause = (typeof SOCIAL_LOSS_CAUSES)[number];

export interface SocialInsightLoss extends SocialInsightPostName {
  approved_at: string;
  ended_at: string;
  cause: SocialLossCause;
}

/**
 * What became of the posts approved on a network in the last `SOCIAL_LOSS_DAYS`.
 * One whose approval was taken back on its way (by the job, or when it was marked sensitive)
 * is approved no longer, and is not in it.
 */
export interface SocialInsightOutcome {
  network: SocialNetwork;
  approved: number;
  published: number;
  /** Approved, and still able to go or waiting for an answer. */
  open: number;
  /** Taken back by a person after an approval, an edited caption included. */
  withdrawn: number;
  lost: Partial<Record<SocialLossCause, number>>;
}

/** A London week, by when a story was first drafted. */
export interface SocialInsightWeek {
  /** Its Monday, `YYYY-MM-DD`. */
  from: string;
  /** Some of it may still go out. */
  open: boolean;
  /** A story is one match and one thing said of it, whatever carries it and wherever. */
  stories: { made: number; approved: number; published: number };
  /** The middle time from draft to a person's approval, in minutes, and of how many posts. */
  wait: { minutes: number; posts: number } | null;
}

export interface SocialInsightWaiting {
  network: SocialNetwork;
  posts: number;
  /** The most of them the free publishing times and the day's limit leave room for. */
  room: number;
  /** When the first of them ends. */
  first_ends_at: string;
}

export interface SocialInsightNetwork {
  network: SocialNetwork;
  /**
   * Whether it could be posted to when last tried. Null: not tried since that
   * is recorded, or (with a reason) the service did not answer about it.
   */
  ready: boolean | null;
  reason: SocialNotReadyReason | null;
  since: string | null;
  /** When it was last tried. */
  checked_at: string | null;
  headline: SocialFigure;
  /** Published posts shown. */
  posts: number;
  /** The headline at seven days; a median from `SOCIAL_MEDIAN_FROM` posts on. */
  at_week: SocialInsightSpread;
}

export interface SocialInsightSpread {
  posts: number;
  median: number | null;
  lowest: number | null;
  highest: number | null;
}

/** What two groups of a network's posts are compared by. */
export const SOCIAL_COMPARE_BY = ['medium', 'moment', 'subject', 'time', 'match', 'day'] as const;
export type SocialCompareBy = (typeof SOCIAL_COMPARE_BY)[number];
/** Another difference between the two groups, so the first may not be the reason. */
export type SocialTangle = SocialCompareBy | 'period' | 'competition';

export const SOCIAL_GROUPS = {
  medium: ['card', 'clip'],
  /** A forecast, or how it ended. */
  moment: ['before', 'after'],
  subject: SOCIAL_INSIGHT_SUBJECTS,
  /** London time of sending: before 12:00, before 17:00, after. */
  time: ['morning', 'afternoon', 'evening'],
  match: ['top', 'other'],
  day: ['weekday', 'weekend'],
} as const satisfies Record<SocialCompareBy, readonly string[]>;
export type SocialGroupKey = (typeof SOCIAL_GROUPS)[SocialCompareBy][number];

export interface SocialInsightGroup extends SocialInsightSpread {
  key: SocialGroupKey;
  /** Each comparable post's count, highest first. */
  values: number[];
}

export type SocialVerdict =
  /** Fewer than `SOCIAL_DIRECTION_FROM` on a side. */
  | 'too_few'
  /** More than a quarter of a side is a 0 that may be "not reported". */
  | 'unsure'
  | 'no_clear_difference'
  /** The first is clearly higher, and still is without each side's best post. */
  | 'higher';

/**
 * Two groups of one network's posts, the two with the most: the higher first
 * once there are enough, in `SOCIAL_GROUPS`' order before that.
 */
export interface SocialInsightComparison {
  network: SocialNetwork;
  by: SocialCompareBy;
  groups: [SocialInsightGroup, SocialInsightGroup];
  verdict: SocialVerdict;
  /** The first's median over the second's; null as `wins` is, without both, or over 0. */
  ratio: number | null;
  /**
   * Of all pairs, how many the first wins, a tie being half: 0 to 1. Null
   * under `SOCIAL_DIRECTION_FROM` a side, where no direction is claimed.
   */
  wins: number | null;
  /** What else differs between the two. */
  tangled: SocialTangle[];
  /** Enough posts, a clear difference and nothing else to explain it. */
  strong: boolean;
}

/** One thing to try next, with what it rests on. Never done by itself (D-601). */
export type SocialSuggestion =
  | { kind: 'turn_on' }
  /** Its last posts are old enough to compare: write down what it showed. */
  | { kind: 'conclude'; network: SocialNetwork; experiment: string; title: string }
  | { kind: 'reading_refused'; refusal: SocialReadRefusal; since: string }
  | { kind: 'no_counts'; posts: number }
  | {
      kind: 'connect';
      network: SocialNetwork;
      reason: SocialNotReadyReason;
      since: string;
      waiting: number;
    }
  | { kind: 'too_many'; network: SocialNetwork; waiting: number; room: number }
  /** Approved when no publishing time was left. */
  | { kind: 'approve_sooner'; lost: number; approved: number; wait_minutes: number | null }
  /** Approved in time, with others taking every time that was left. */
  | { kind: 'choose_fewer'; network: SocialNetwork; lost: number; approved: number }
  | {
      kind: 'more_of';
      network: SocialNetwork;
      by: SocialCompareBy;
      group: SocialGroupKey;
      over: SocialGroupKey;
      posts: [number, number];
      ratio: number | null;
      wins: number;
    }
  /** One group is clearly higher, and differs from the other in more than one way: publish the missing mix. */
  | {
      kind: 'untangle';
      network: SocialNetwork;
      by: SocialCompareBy;
      group: SocialGroupKey;
      over: SocialGroupKey;
      with: SocialTangle[];
    }
  | {
      kind: 'keep_collecting';
      network: SocialNetwork;
      /** Comparable posts of the smaller side of the comparison nearest to an answer. */
      by: SocialCompareBy;
      have: number;
      need: number;
    };

export interface SocialInsightsView {
  checked_at: string;
  reading: {
    on: boolean;
    changed_at: string | null;
    changed_by: string | null;
    reason: string | null;
    last_run: { at: string; refusal: SocialReadRefusal | null } | null;
    last_good_at: string | null;
    /** When the refusals since the last good run began. */
    refused_since: string | null;
    /** The newest time the service took any count we hold. */
    newest_as_of: string | null;
  };
  networks: SocialInsightNetwork[];
  outcomes: SocialInsightOutcome[];
  losses: SocialInsightLoss[];
  /** The middle time from draft to a person's approval over the same `SOCIAL_LOSS_DAYS`. */
  wait: SocialInsightWeek['wait'];
  weeks: SocialInsightWeek[];
  /** When a post was first approved; the weeks before it knew no approval. */
  approvals_from: string | null;
  /** Since when a person has all publishing stopped; null while it is not. */
  stopped_since: string | null;
  waiting: SocialInsightWaiting[];
  /** Published in the last `SOCIAL_INSIGHT_DAYS`, newest first. */
  posts: SocialInsightPost[];
  comparisons: SocialInsightComparison[];
  /** Newest first; the open ones, and those begun in the last `SOCIAL_EXPERIMENT_SHOWN_DAYS`. */
  experiments: SocialExperiment[];
  /** Typed by a person, oldest first, over `SOCIAL_FOLLOWERS_SHOWN_DAYS`. */
  followers: SocialFollowerCount[];
  suggestions: SocialSuggestion[];
}

// ---------------------------------------------------------------------------
// What the team learns, written down (T-2333, D-602). Nothing here changes
// what is posted.
// ---------------------------------------------------------------------------

export const SOCIAL_MARK_VERDICTS = ['good', 'weak'] as const;
export type SocialMarkVerdict = (typeof SOCIAL_MARK_VERDICTS)[number];
/** What made a post good or weak. */
export const SOCIAL_MARK_ABOUT = [
  /** The match it was about. */
  'match',
  /** What it chose to say. */
  'angle',
  'caption',
  /** Whether it can be read on a phone. */
  'readability',
  /** How a clip opens, and its pace. */
  'clip_pace',
  'timing',
  /** Something wrong, old or oddly named. */
  'wrong_fact',
] as const;
export type SocialMarkAbout = (typeof SOCIAL_MARK_ABOUT)[number];

export const SOCIAL_NOTE_MAX = 500;
export const SOCIAL_EXPERIMENT_TITLE_MAX = 120;
export const SOCIAL_EXPERIMENT_TEXT_MAX = 1_000;
/** The London days an experiment runs, first and last included. */
export const SOCIAL_EXPERIMENT_DAYS = { least: 7, most: 56 } as const;
/** The days before an experiment it is read against, at most. */
export const SOCIAL_BASELINE_DAYS = 28;

/** `PUT /console/social/insights/posts/:id/mark`: the caller's own; `DELETE` takes it back. */
export interface SocialMarkChange {
  verdict: SocialMarkVerdict;
  about: SocialMarkAbout;
  note?: string;
}

export interface SocialMark {
  by: string;
  /** The reader's own. */
  mine: boolean;
  verdict: SocialMarkVerdict;
  about: SocialMarkAbout;
  note: string | null;
  marked_at: string;
}

/** `POST /console/social/insights/experiments`. */
export interface SocialExperimentStart {
  network: SocialNetwork;
  title: string;
  /** The one thing that is done differently. */
  change: string;
  expected: string;
  /** London days, `YYYY-MM-DD`, both included; the first is tomorrow or later. */
  from: string;
  until: string;
}

/** `POST /console/social/insights/experiments/:id/end`. */
export interface SocialExperimentEnd {
  conclusion: string;
}

/**
 * What an experiment's posts did against those of as many days before it.
 * "After", never "because of": other things changed too.
 */
export type SocialExperimentResult =
  /** Its days have not come. */
  | { state: 'planned' }
  /** Ended before its first day. */
  | { state: 'not_run' }
  | { state: 'running' }
  /** Over, and its last posts are not seven days old: readable from this time. */
  | { state: 'counting'; from: string }
  | {
      /**
       * `too_few`: fewer than `SOCIAL_DIRECTION_FROM` were published on a side.
       * `not_counted`: enough were, and too few of them have a count at seven
       * days (the network gives none, or none was read then, or it was deleted).
       */
      state: 'up' | 'down' | 'no_clear_difference' | 'too_few' | 'not_counted' | 'unsure';
      /** The posts published on each side, counted or not. */
      published: { before: number; during: number };
      before: SocialInsightSpread;
      during: SocialInsightSpread;
      /** What else differs between the two sides' counted posts, the days themselves aside. */
      tangled: SocialTangle[];
      /** The later median over the earlier one; null as `wins` is, without both, or over 0. */
      ratio: number | null;
      /** Of all pairs, how many the later days win, a tie being half; null under `SOCIAL_DIRECTION_FROM` a side. */
      wins: number | null;
    };

/** How long an ended experiment stays on the page, from its first day. */
export const SOCIAL_EXPERIMENT_SHOWN_DAYS = 180;
/** How far ahead one may be planned. */
export const SOCIAL_EXPERIMENT_AHEAD_DAYS = 30;
/** How far back a follower count may be typed, and how many days of them are shown. */
export const SOCIAL_FOLLOWERS_BACK_DAYS = 7;
export const SOCIAL_FOLLOWERS_SHOWN_DAYS = 182;

export interface SocialExperiment extends SocialExperimentStart {
  id: string;
  by: string;
  created_at: string;
  ended_at: string | null;
  ended_by: string | null;
  conclusion: string | null;
  /** The days it is read against: as many as it ran, 28 at most, up to the day before it. */
  baseline: { from: string; until: string };
  result: SocialExperimentResult;
}

/** `PUT /console/social/insights/followers`: a network's followers, read off its page by a person. */
export interface SocialFollowersChange {
  network: SocialNetwork;
  /** A London day, `YYYY-MM-DD`: today or up to a week back. */
  day: string;
  followers: number;
}

export interface SocialFollowerCount {
  network: SocialNetwork;
  day: string;
  followers: number;
  by: string;
}

/** Why reading is turned on or off, or what was read deleted. */
export const SOCIAL_READING_REASON_MAX = 500;

/** `POST /console/social/insights/reading`. */
export interface SocialReadingChange {
  on: boolean;
  reason: string;
}

/** `POST /console/social/insights/delete`: everything read is deleted and reading turned off. */
export interface SocialReadingsDelete {
  reason: string;
}
export interface SocialReadingsDeleted {
  readings: number;
}
