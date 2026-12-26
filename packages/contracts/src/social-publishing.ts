/**
 * Posts to X and Instagram (T-1834, D-427): the kinds, the networks, a post's
 * states, the automation levels and the frozen card payload.
 *
 * The runtime values are exported on the console's entry point
 * (`@fmip/contracts/console`) only; the types are in the barrel. Not to be
 * confused with `social.ts`, which is the friends graph (blueprint 8.1).
 *
 * One post is one row per (fixture, kind, network). What it publishes is
 * frozen when it is drafted: its text, its card's payload, its inputs and the
 * gates as checked. A post is never edited in place; an edit is a new row.
 */
import type {
  SocialVideoAspect,
  SocialVideoFormat,
  SocialVideoKind,
  SocialVideoScript,
} from './social-video';

/**
 * Phase 1's three kinds. Each carries at most one prediction product (rule 6):
 * the forecast and the verdict name only the statistical model, the result
 * names none.
 */
export const SOCIAL_POST_KINDS = ['forecast_pre_match', 'model_verdict', 'result'] as const;
export type SocialPostKind = (typeof SOCIAL_POST_KINDS)[number];

/** A card kind, or a video kind whose post carries a clip (T-1934, D-454). */
export type SocialAnyPostKind = SocialPostKind | SocialVideoKind;

export const SOCIAL_NETWORKS = ['x', 'instagram'] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

/**
 * Where a post stands.
 * - `pending_approval`: drafted, waiting for a console person (or, for an
 *   automatic kind, for the job's own approval).
 * - `approved`: may be published at the network's next free slot.
 * - `publishing`: claimed, its slot taken, the network being asked.
 * - `published`: the network answered with a reference. Final.
 * - `refused`: the network answered and posted nothing; tried again at the
 *   next slot while the post is still valid. The slot is given back.
 * - `unknown`: no answer. Never retried by the job; a person settles it as
 *   `published` or `refused` from Buffer. Keeps its slot.
 * - `rejected`: a person said no, with a reason. Final.
 * - `expired`: kick-off passed, the day ended, or a gate failed. Final.
 * - `superseded`: the forecast the site shows changed, or its rendered
 *   clip took its place (T-2283). Final; a new row is drafted.
 */
export const SOCIAL_POST_STATES = [
  'pending_approval',
  'approved',
  'publishing',
  'published',
  'refused',
  'unknown',
  'rejected',
  'expired',
  'superseded',
] as const;
export type SocialPostState = (typeof SOCIAL_POST_STATES)[number];

/** The states that end a post; any other is live, and one live row per (fixture, kind, network). */
export const SOCIAL_POST_FINAL_STATES = ['published', 'rejected', 'expired', 'superseded'] as const;

/** The states holding a slot of the network's day. */
export const SOCIAL_POST_SLOT_STATES = ['publishing', 'published', 'unknown'] as const;

/** `template`: a fixed template over our own data. `llm`: reserved (D-070), never automatic. */
export const SOCIAL_POST_ORIGINS = ['template', 'llm'] as const;
export type SocialPostOrigin = (typeof SOCIAL_POST_ORIGINS)[number];

export const SOCIAL_AUTOMATION_LEVELS = ['approval', 'automatic'] as const;
export type SocialAutomationLevel = (typeof SOCIAL_AUTOMATION_LEVELS)[number];

/** The actor name of the job's own approvals and lowerings, with no actor id. */
export const SOCIAL_AUTOMATION_ACTOR = 'automation';

/** Clean posts in a row that make a kind eligible for `automatic` (D-427). */
export const SOCIAL_ELIGIBLE_RUN = 14;

/** The slots of a network's day: at most this many posts whatever the limit; never padded to reach it. */
export const SOCIAL_DAILY_CAP = 5;

/**
 * How many posts a network's day may take, as a person chooses it (T-2276,
 * D-567): a ceiling, never a target. The verdict of a published forecast may
 * exceed it, up to `SOCIAL_DAILY_CAP`.
 */
export const SOCIAL_DAILY_LIMIT_CHOICES = [2, 3, 4, 5] as const;

/**
 * The day's shortlist (T-2125): only this many matches of a Europe/London day
 * are drafted, the best known first (the site's English competition order, a
 * knockout match, how much English news names the clubs, kick-off; T-2276), so
 * the approval queue holds what can go out in the day's five slots, with a
 * spare for a match whose post fails a gate, and not every match of the day.
 */
export const SOCIAL_SHORTLIST_SIZE = 6;

/** The day and the slots are Europe/London's: the cap resets at midnight there. */
export const SOCIAL_TIME_ZONE = 'Europe/London';

/** The slots' local times, for a UK and European audience. Nothing between 23:00 and 07:00. */
export const SOCIAL_SLOT_TIMES = ['08:30', '12:00', '16:30', '19:00', '21:45'] as const;

/**
 * The topics that always send a post to a person (D-427 point 5): the
 * maintainer's five, with violence beside them; `racism` covers every
 * discrimination and `accident` sudden illness too.
 */
export const SOCIAL_SENSITIVE_TOPICS = [
  'politics',
  'accident',
  'death',
  'racism',
  'violence',
  'betting',
] as const;
export type SocialSensitiveTopic = (typeof SOCIAL_SENSITIVE_TOPICS)[number];

/** Why a post is sensitive: a topic a headline matched, or the headlines could not be read (fail closed). */
export type SocialSensitiveReason = SocialSensitiveTopic | 'headlines_unreadable';

/** The current template of each kind; stored on the post as `<kind>@<n>`. */
export const SOCIAL_TEMPLATE_VERSIONS: Readonly<Record<SocialPostKind, number>> = {
  forecast_pre_match: 2,
  model_verdict: 2,
  result: 2,
};

/** The gates checked at drafting and again at publishing (D-427 point 3). */
export const SOCIAL_GATES = [
  'fixture_status',
  'coverage',
  'freshness',
  'score_dispute',
  'forecast_shown',
  'evaluation_stored',
  'one_product',
] as const;
export type SocialGate = (typeof SOCIAL_GATES)[number];

/** The gates as checked, frozen on the post. */
export interface SocialGateCheck {
  checked_at: string;
  passed: boolean;
  failed: SocialGate[];
}

/** A team as a card names it. No crest, logo or photo: there is no image field anywhere in a payload. */
export interface SocialCardTeam {
  id: string;
  name: string;
  short_name: string | null;
  /** The three-letter code where the site has one; the card's badge falls back to two initials. */
  code: string | null;
  /**
   * The club's own colour, `#rrggbb` in lower case (D-218), frozen with the
   * post (T-2140): the card paints the team's badge, its half of the card and
   * its share of the model's bar with it. A colour is text, never an image.
   * Absent on a post drafted before T-2140 and null when none is held; the
   * card then uses its neutral slate.
   */
  colour?: string | null;
}

interface SocialCardBase {
  fixture_id: string;
  competition: { id: string; name: string };
  /**
   * The round or stage as the match page's own display label ("Matchday 11",
   * "Round of 16"), never the provider's raw string (D-256, D-323); the
   * card's eyebrow, when known (T-1835).
   */
  round?: string | null;
  kick_off: string;
  home: SocialCardTeam;
  away: SocialCardTeam;
}

/** The statistical model, named with its version (rule 6: the only product on these cards). */
export interface SocialCardModel {
  name: 'The Stadiomind model';
  version: string;
  forecast_id: string;
  /** When the forecast was computed (ISO 8601); the card's source line says it (T-1835, rule 4). */
  computed_at: string;
}

export interface SocialForecastPayload extends SocialCardBase {
  kind: 'forecast_pre_match';
  model: SocialCardModel;
  /** Percentages with one decimal, as the site shows them, adding up to 100.0 (T-1838). */
  percent: { home: number; draw: number; away: number };
}

export type SocialOutcome = 'home' | 'draw' | 'away';

export interface SocialVerdictPayload extends SocialCardBase {
  kind: 'model_verdict';
  model: SocialCardModel;
  /**
   * The score after 90 minutes: the one the evaluation judged the forecast
   * on (D-317; `full_time` in the evaluation store), never the score after
   * extra time or the shoot-out, so the card cannot read "2-1 ... pick: Draw
   * ... right".
   */
  score: { home: number; away: number };
  /**
   * The match went past 90 minutes -- extra time, a shoot-out or both: the
   * card says "after 90 minutes". (Not the result card's flag of the same
   * name, which is extra time alone.)
   */
  after_extra_time: boolean;
  /** The outcome the model gave the most, and its percentage (one decimal, as `percent`). */
  called: SocialOutcome;
  called_percent: number;
  /** The frozen forecast's three shares, as the forecast card drew them; the card's bar when known (T-1835). */
  percent?: { home: number; draw: number; away: number } | null;
  /** The stored evaluation's `correct`, never recomputed (D-209). */
  correct: boolean;
}

export interface SocialResultPayload extends SocialCardBase {
  kind: 'result';
  /** The final score: after extra time when it was played; never a shoot-out's kicks (as `KnockoutLeg.score`). */
  score: { home: number; away: number };
  /**
   * Extra time was played: our records hold an extra-time score (as
   * `KnockoutLeg.after_extra_time`). A tie that went straight from 90 minutes
   * to a shoot-out is `false` with `penalties` set.
   */
  after_extra_time: boolean;
  /** The shoot-out, when there was one, with or without extra time before it. */
  penalties: { home: number; away: number } | null;
  /** The half-time score, when known (T-1835). */
  half_time?: { home: number; away: number } | null;
  /**
   * The goals, in order, when the match's events supply all of them (T-1835).
   * Null or absent when they do not: the card then lists no scorers rather
   * than some of them (rule 3).
   */
  goals?: SocialCardGoal[] | null;
}

/** A goal as the result card lists it: the scorer's name and minute, never a photo. */
export interface SocialCardGoal {
  /** The side the goal counted for (an own goal counts for the other side). */
  side: 'home' | 'away';
  player: string;
  minute: number;
  /** Added time ("45+2"), when the minute is in it. */
  added: number | null;
  kind: 'goal' | 'penalty' | 'own_goal';
}

/** `GET /social-posts/:id/card`: a live post's frozen card payload (T-1835, D-427 point 11). */
export interface SocialCardResponse {
  id: string;
  /**
   * The post has been published: only then is its card kept for good. A post
   * still waiting may yet be rejected, expire or be superseded, after which its
   * card answers 404, so it is never stored anywhere shared.
   */
  published: boolean;
  /** Only the fields a card draws, by kind; nothing else of the stored payload. */
  payload: SocialCardPayload;
}

/** The card's frozen payload. */
export type SocialCardPayload = SocialForecastPayload | SocialVerdictPayload | SocialResultPayload;

/**
 * The weekly model check's frozen payload (T-1937): a week and the
 * statistical model's record over it, as `/model/accuracy?period=week` counts
 * it, and no match. `kick_off` is the week's end, which the publishing order
 * reads as every post's moment.
 */
export interface SocialWeekPayload {
  kind: 'weekly_model_check';
  week: { key: string; from: string; to: string };
  record: {
    product: 'statistical_model';
    model: { name: string; versions: string[] };
    matches: number;
    hits: number;
    misses: number;
    brier: number;
  };
  kick_off: string;
}

/** What a post froze: a match's card, or a week's record (T-1937). */
export type SocialPostPayload = SocialCardPayload | SocialWeekPayload;

/** Whether a frozen payload is a week's, not a match's. */
export const isWeekPayload = (payload: SocialPostPayload): payload is SocialWeekPayload =>
  payload.kind === 'weekly_model_check';

/** A kind's automation level and its run of clean posts, as the console shows it: the cards' and the clips'. */
export interface SocialAutomation {
  kind: SocialAnyPostKind;
  level: SocialAutomationLevel;
  clean_run: number;
  /** `clean_run >= SOCIAL_ELIGIBLE_RUN`: only the maintainer may then raise it. */
  eligible: boolean;
  level_changed_at: string | null;
  level_changed_by: string | null;
}

/**
 * `GET /health/social` (T-1837): whether the publisher could post, never the
 * key. `key` is `unreadable` when the stored key no longer opens (another
 * `SESSION_SECRET`), and `rejected` when the provider answered 401 to it (T-1836);
 * then, as with `not_set` or `stopped`, nothing is published.
 */
export interface SocialPublishingHealth {
  checked_at: string;
  /** The publisher behind the port (`buffer`). */
  publisher: string;
  key: 'set' | 'not_set' | 'unreadable' | 'rejected';
  /** The kill switch: true while publishing is stopped. */
  stopped: boolean;
  /** Whether this instance runs the job (`INGESTION_SCHEDULE=on` and Redis). */
  scheduled: boolean;
  /** The pause the provider asked for after a rate limit, or null. */
  paused_until: string | null;
  networks: SocialNetworkHealth[];
}

export interface SocialNetworkHealth {
  network: SocialNetwork;
  /** The newest post published on it, or null. */
  last_published_at: string | null;
  /** The newest attempt (a claim or its outcome), or null. */
  last_attempt: { state: SocialPostState; at: string } | null;
  /**
   * Whether the network could be posted to when the job last had something to
   * post (T-2276): nothing is asked of the publisher to answer this. Null when
   * it has not come up yet.
   */
  readiness: SocialNetworkReadiness | null;
}

/**
 * Why a network cannot be posted to: the key's states, a pause the provider
 * asked for, or its channel at the publisher -- `channel_none`: no connected,
 * unlocked channel; `channel_many`: more than one; `channel_paused`: its queue
 * is paused there; `channel_unread`: the publisher could not be asked.
 */
export type SocialNotReadyReason =
  | 'not_set'
  | 'unreadable'
  | 'rejected'
  | 'paused'
  | 'channel_none'
  | 'channel_many'
  | 'channel_paused'
  | 'channel_unread';

export interface SocialNetworkReadiness {
  /** Null: ready. */
  reason: SocialNotReadyReason | null;
  /** When this state was first seen; what it was before we looked is not known. */
  since: string;
  checked_at: string;
}

// --- The agents console's social tab (T-1836) --------------------------------

/** The publisher's key as the console shows it (D-427 point 9): who set it and when, never the key. */
export type SocialKeyStatus =
  | { state: 'not_set' }
  | { state: 'set' | 'unreadable' | 'rejected'; set_at: string; set_by: string };

/** The kill switch as the console shows it (D-427 point 7). */
export interface SocialSwitchState {
  stopped: boolean;
  changed_at: string | null;
  changed_by: string | null;
  reason: string | null;
}

/**
 * What the social desk generates (T-2144, D-522), apart from the kill switch
 * that stops publishing. `clips_on` and `cards_on` are the two media; both off
 * is "stop all" (nothing new is drafted, no new render starts). The
 * (content kind, network) pairs listed are left out, each `kind:network`. `server_video` is the server's
 * `SOCIAL_VIDEO` key: while it is off no clip is made whatever `clips_on` says.
 */
export interface SocialGenerationState {
  clips_on: boolean;
  cards_on: boolean;
  pairs_off: SocialGenerationPair[];
  server_video: boolean;
  /** A new clip's caption rewritten by the language model, its figures held (T-1939); off by default. */
  llm_captions: boolean;
  /** Whether the server has a language model at all; with none the switch has nothing to drive. */
  language_model: boolean;
  changed_at: string | null;
  changed_by: string | null;
  reason: string | null;
}

/** A network's daily limit as the console shows it (T-2276), with its last change. */
export interface SocialDailyLimit {
  network: SocialNetwork;
  limit: number;
  changed_at: string | null;
  changed_by: string | null;
  reason: string | null;
}

/** The change a console person asks for: the networks whose limit changes, and a reason. */
export interface SocialDailyLimitChange {
  limits: Partial<Record<SocialNetwork, number>>;
  reason: string;
}

/** One content kind on one network, as the generation switches name it. */
export type SocialGenerationPair = `${SocialPostKind}:${SocialNetwork}`;

/**
 * One London day of what the social desk used (T-2146, D-522), counted from
 * what the database records. The clips' cost figures are sums over the clips
 * that carry a measure (`measured` of them), null when none does: a clip
 * rendered before T-2146 was not measured, and the page says so.
 */
export interface SocialUsageDay {
  day: string;
  clips: { rendered: number; discarded: number; failed: number; measured: number };
  render_ms: number | null;
  cpu_ms: number | null;
  peak_memory_bytes: number | null;
  posts: { card: number; clip: number };
  /** Post-creation calls sent to the publisher (Buffer), by its answer. */
  publish_calls: { published: number; refused: number; unanswered: number };
}

export interface SocialUsage {
  /** The last 30 London days, newest first; a day with nothing recorded counts zeros. */
  days: SocialUsageDay[];
  /** The clips' files still kept on the server (their MP4s; posters are not counted). */
  disk: { files: number; bytes: number };
  /** When the first measured render finished; null while none has. */
  measured_since: string | null;
  /**
   * The server's language-model calls (T-2150, D-524), per London day (the
   * same thirty, newest first) and purpose: calls and the tokens the provider
   * counted. `since` is the first recorded call; null while none is. Claude
   * sessions on the maintainer's computer are not the server's and not here.
   */
  llm?: {
    since: string | null;
    days: { day: string; purposes: SocialLlmUse[] }[];
  };
}

export interface SocialLlmUse {
  purpose: string;
  model: string;
  calls: number;
  failed: number;
  input_tokens: number;
  output_tokens: number;
}

/**
 * A model's public list price, USD per million tokens, for an estimate only
 * (T-2150; the maintainer, 2026-12-15: "estimated, if it were paid").
 */
export const LLM_LIST_PRICES: Record<
  string,
  { input: number; output: number; source: string; as_of: string }
> = {
  'ministral-14b-latest': {
    input: 0.2,
    output: 0.2,
    source: 'docs.mistral.ai/inference/pricing',
    as_of: '2026-12-15',
  },
  'ministral-14b-2512': {
    input: 0.2,
    output: 0.2,
    source: 'docs.mistral.ai/inference/pricing',
    as_of: '2026-12-15',
  },
};

/** A person's choice for one match: `skip` it though shortlisted, `add` it though not. */
export const SOCIAL_MATCH_CHOICES = ['skip', 'add'] as const;
export type SocialMatchChoice = (typeof SOCIAL_MATCH_CHOICES)[number];

/**
 * One of yesterday's or today's matches (London) the drafting looks at, with
 * whether the day's shortlist holds it and the choice a person made, if any:
 * what is drafted is `(shortlisted and not skip) or add`.
 */
export interface SocialGenerationMatch {
  fixture_id: string;
  home: string;
  away: string;
  competition: string;
  kick_off: string;
  status: string;
  shortlisted: boolean;
  choice: { value: SocialMatchChoice; by: string; at: string; reason: string } | null;
}

/** The change a console person asks for: any of the fields, and a reason. */
export interface SocialGenerationChange {
  clips_on?: boolean;
  cards_on?: boolean;
  pairs_off?: SocialGenerationPair[];
  llm_captions?: boolean;
  reason: string;
}

/**
 * A post as the console shows it: its frozen text and card, its state and
 * who decided what. Never its stored inputs (the provider's raw labels live
 * there; review of PR #895, round 2) nor the publisher's reference to it.
 */
export interface SocialConsolePost {
  id: string;
  /** Null for a weekly model check, which is of a week (T-1937). */
  fixture_id: string | null;
  kind: SocialAnyPostKind;
  /** The clip a video kind's post carries (T-1940); null for a card. */
  video: SocialConsoleVideo | null;
  network: SocialNetwork;
  state: SocialPostState;
  origin: SocialPostOrigin;
  body: string;
  payload: SocialPostPayload;
  /** The ISO week a weekly model check is of (T-1937); null for a match's post. */
  subject_key?: string | null;
  /** The gates that failed when last checked (empty when they passed). */
  failed_gates: SocialGate[];
  sensitive: SocialSensitiveReason | null;
  /** The post this one was edited from, when a person changed the caption. */
  edited_from: string | null;
  created_at: string;
  expires_at: string;
  approved_by: string | null;
  approved_at: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decided_reason: string | null;
  /** `YYYY-MM-DD`, Europe/London, and the slot 1-5, while it holds one. */
  post_day: string | null;
  slot: number | null;
  published_at: string | null;
  /** The publisher's last error, the key scrubbed from it. */
  last_error: string | null;
  updated_at: string;
  /** The published post's address on the network, as Buffer gave it (T-2149); null until found. */
  provider_url?: string | null;
  /**
   * An `unknown` post's automatic lookup in Buffer (T-2149): when it last
   * looked, and until when it keeps looking; after that the console's manual
   * form is the fallback. Null for any other state.
   */
  lookup?: { last_at: string | null; until: string } | null;
}

/**
 * A clip as the console shows it beside its post (T-1940, D-454 point 9): what
 * it is, who wrote its script (a fixed template, or the language model), and
 * the facts it was built from. Its file is served to a console session only
 * (`GET /console/social/videos/:id/video.mp4` and `/poster.png`).
 */
export interface SocialConsoleVideo {
  id: string;
  format: SocialVideoFormat;
  aspect: SocialVideoAspect;
  /** `template`: the format's fixed script. `llm`: the language model directed it; never automatic. */
  origin: SocialPostOrigin;
  duration_ms: number;
  bytes: number;
  script: SocialVideoScript;
  /** Every figure and name on a frame or in the caption is in here. */
  facts: Record<string, unknown>;
  /** The MP4 was deleted (30 days after its post was final); the poster stays. */
  file_deleted: boolean;
}

/** One `social.*` row of the console's audit trail (rule 10). */
export interface SocialConsoleAuditRow {
  at: string;
  actor: string;
  action: string;
  target: string;
  reason: string;
  /** The previous value's plain fields (state, level, clean run, the key's "set on/by"); never the key. */
  previous: Record<string, string | number | boolean | null> | null;
}

/**
 * `GET /console/social/waiting` (T-2209): how many posts wait for approval and
 * the nearest deadline, without the tab. A match's post of one kind is one,
 * whichever networks it is for, as the queue shows it; a lapsed one is none.
 */
export interface SocialConsoleWaiting {
  posts: number;
  deadline: string | null;
}

/** `GET /console/social`: the whole tab in one read (T-1836). */
export interface SocialConsoleView {
  checked_at: string;
  /** The person reading it, and whether they are the console's owner (D-427 point 6). */
  viewer: { name: string; owner: boolean };
  switch: SocialSwitchState;
  /** What is generated, and yesterday's and today's matches with the choices made (T-2144). */
  generation: SocialGenerationState;
  matches: SocialGenerationMatch[];
  /** What generating and publishing used, from what is recorded (T-2146). */
  usage: SocialUsage;
  key: SocialKeyStatus;
  health: SocialPublishingHealth;
  /** How many posts a day each network may take (T-2276, D-567). */
  daily_limits: SocialDailyLimit[];
  /**
   * Today's London day and, per network, the slots held and the limit set
   * (`cap`); a published forecast's verdict may take `used` past it.
   */
  today: { day: string; networks: { network: SocialNetwork; used: number; cap: number }[] };
  automation: SocialAutomation[];
  /** Waiting, approved, publishing, refused or unknown: oldest first. */
  queue: SocialConsolePost[];
  /** Published, rejected, expired or superseded: newest first. */
  history: SocialConsolePost[];
  audit: SocialConsoleAuditRow[];
}
