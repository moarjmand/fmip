import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { IntelligenceService } from '../intelligence/intelligence.service';
import { directCaption } from './internal/video-director';
import { weekCaption, weekPayload, weekPlan } from './internal/weekly-plan';
import type {
  ForecastVersion,
  SocialAnyPostKind,
  ModelProbabilities,
  ScoreCard,
  ScoresFilters,
  SocialAutomation,
  SocialAutomationLevel,
  SocialCardGoal,
  SocialCardModel,
  SocialCardPayload,
  SocialCardTeam,
  SocialConsoleAuditRow,
  SocialConsolePost,
  SocialConsoleView,
  SocialConsoleWaiting,
  SocialDailyLimitChange,
  SocialGateCheck,
  SocialGenerationChange,
  SocialGenerationMatch,
  SocialMatchChoice,
  SocialKeyStatus,
  SocialOutcome,
  SocialPostKind,
  SocialPostState,
  SocialSensitiveReason,
  SocialVideoFormat,
  SocialVideoWeeklyModelCheckProps,
  SocialNetwork,
  SocialNotReadyReason,
} from '@fmip/contracts';
import {
  SOCIAL_NETWORKS,
  SOCIAL_TIME_ZONE,
  SOCIAL_VIDEO_CARD_KIND,
  SOCIAL_VIDEO_DIMENSIONS,
  SOCIAL_VIDEO_FORMATS,
  SOCIAL_VIDEO_KIND_OF,
  SOCIAL_VIDEO_NETWORK_ASPECT,
  SOCIAL_VIDEO_TEMPLATE_VERSIONS,
  socialVideoFiles,
  isWeekPayload,
} from '@fmip/contracts/console';
import { ConsoleAudit } from '../agents-console/console-audit.service';
import { CatalogService } from '../catalog/catalog.service';
import { EvaluationService, type CountedEvaluation } from '../forecast/evaluation.service';
import { ForecastService, roundToTotalOne } from '../forecast/forecast.service';
import { FixturesService } from '../fixtures/fixtures.service';
import { LocalisedNamesService } from '../localised-names/localised-names.service';
import { IngestRunsService } from '../ingestion/ingest-runs.service';
import { NewsHeadlines } from '../news/news-headlines.service';
import { type SecretBox, SOCIAL_SECRET_BOX, credentialAad } from './internal/secret-box';
import {
  type NewSocialPost,
  PostgresSocialPostStore,
  type SocialActor,
  type SocialFinish,
  type SocialPostRecord,
  type StandingPost,
  type StoreOutcome,
} from './internal/social-post-store';
import {
  type GenerationOutcome,
  PostgresSocialGenerationStore,
} from './internal/social-generation-store';
import {
  type DailyLimitOutcome,
  type DayMatch,
  PostgresSocialDayStore,
} from './internal/social-day-store';
import { PostgresSocialUsageStore } from './internal/social-usage-store';
import { PostgresSocialVideoStore, type SocialVideoRecord } from './internal/social-video-store';
import { cardColour } from './internal/card-colours';
import { cutBacklog } from './internal/render-window';
import {
  VIDEO_FILE_KEPT_MS,
  VIDEO_FORMATS_BUILT,
  VIDEO_FORMAT_OF,
  VIDEO_RENDER_GIVE_UP_MS,
  propsIdentity,
  cardDueMeanwhile,
  videoDeadline,
  videoPlan,
} from './internal/video-facts';
import {
  type CaptionRefusal,
  type NetworkState,
  STORIES_WINDOW_MS,
  type SocialFacts,
  buildBody,
  checkCaptionEdit,
  checkGates,
  expiresAt,
  fitsNetwork,
  isKnockout,
  londonDay,
  publishingOutcome,
  sensitivity,
  shortlist,
} from './internal/social-rules';
import { SOCIAL_PUBLISHER, type SocialMedium, type SocialPublisher } from './social-publisher.port';
import { SOCIAL_VIDEO_DIR } from './social-video.controller';
import { VIDEO_RENDERER, type VideoRenderer } from './video-renderer.port';

/** The site the posts link to (`WEB_BASE_URL`), as the channel post's and the e-mails' links. */
export const SOCIAL_OPTIONS = Symbol('SOCIAL_OPTIONS');
export interface SocialOptions {
  origin: string;
  /** How many of a day's matches are drafted (T-2125); `SOCIAL_SHORTLIST_SIZE` unless a test says otherwise. */
  shortlist?: number;
  /** The clip formats drafted while `SOCIAL_VIDEO` is on; `VIDEO_FORMATS_BUILT` unless a test says otherwise. */
  videoFormats?: readonly SocialVideoFormat[];
}

export function socialOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): SocialOptions {
  return { origin: (env.WEB_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '') };
}

/** Headlines read for the sensitive-topic check: the last 72 hours (D-427 point 5). */
export const HEADLINE_WINDOW_MS = 72 * 60 * 60 * 1000;

const MODEL_NAME: SocialCardModel['name'] = 'The Stadiomind model';

const LIVE_STATES: readonly SocialPostState[] = [
  'pending_approval',
  'approved',
  'publishing',
  'published',
  'refused',
  'unknown',
];
const UNCLAIMED_STATES: readonly SocialPostState[] = ['pending_approval', 'approved', 'refused'];

/**
 * Whether a clip post's frozen template (`video_<format>@<n>`) is its format's
 * current one (T-2143): a post awaiting a person whose clip an older template
 * drew is superseded and drawn again.
 */
export function isCurrentVideoTemplate(templateVersion: string): boolean {
  return SOCIAL_VIDEO_FORMATS.some(
    (format) =>
      templateVersion ===
      `${SOCIAL_VIDEO_KIND_OF[format]}@${SOCIAL_VIDEO_TEMPLATE_VERSIONS[format]}`,
  );
}

/** The longest key accepted; Buffer's are far shorter. */
export const SOCIAL_KEY_MAX_LENGTH = 1024;

/** What the publisher may do with a post at its slot, after the last checks (D-427 point 3). */
export type PublishCheck =
  | { go: true; post: SocialPostRecord }
  | { go: false; why: 'gone' | 'expired' | 'superseded' | 'sensitive'; failed?: string[] };

/** The key as the console shows it: never the key (the contract's, T-1836). */
export type { SocialKeyStatus };

/** Why a candidate was not drafted, for the job's log. */
export type SkipReason = `gates:${string}` | 'too_long' | 'cards_off';

export interface DraftReport {
  drafted: number;
  /** Of the drafted, approved by `automation` (an automatic kind's clean post). */
  automatic: number;
  /** A live post already stood for the (fixture, kind, network). */
  existing: number;
  /** Matches of the window left off the day's shortlist, so not drafted (T-2125). */
  not_shortlisted: number;
  expired: number;
  superseded: number;
  skipped: { fixture_id: string; kind: SocialPostKind; reason: SkipReason }[];
  /** Only while the video path is on (T-1938): clips stored, and posts held back for a clip not yet rendered. */
  videos?: { queued: number; waiting: number };
  /** Set when a console person stopped all generation (T-2144): nothing was drafted. */
  generation?: 'stopped';
}

/** What one tick did to the clips (T-1938); null while the video path is off. */
export interface VideoReport {
  rendered: number;
  failed: number;
  /** Given up for being late, or cut from a backlog over the limit. */
  late: number;
  started: string | null;
  /** Why nothing was handed over, when something was waiting. */
  refused: string | null;
}

/** When a clip was queued, by the job's clock as frozen in its facts; the row's own time otherwise. */
const queuedAt = (clip: SocialVideoRecord): Date => {
  const at = clip.facts['queued_at'];
  const time = typeof at === 'string' ? Date.parse(at) : Number.NaN;
  return Number.isNaN(time) ? clip.created_at : new Date(time);
};

/** The card kind a post stands for: its own, or the one its clip stands in for. */
export const cardKindOf = (kind: StandingPost['kind']): SocialPostKind => {
  for (const format of SOCIAL_VIDEO_FORMATS) {
    if (SOCIAL_VIDEO_KIND_OF[format] === kind) return SOCIAL_VIDEO_CARD_KIND[format] ?? 'result';
  }
  return kind as SocialPostKind;
};

/** How many rows of history and of the audit trail the console tab shows. */
export const CONSOLE_HISTORY_ROWS = 60;
export const CONSOLE_AUDIT_ROWS = 80;

const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

/**
 * A post as the console shows it (T-1836): the frozen text and card, the
 * state, and who decided what. Its stored `inputs` are left out on purpose
 * -- they hold the provider's raw labels (review of PR #895, round 2) -- as
 * is the publisher's reference to it (provider isolation).
 */
/** How long the job keeps looking an `unknown` post up before a person is asked (T-2149). */
export const RECONCILE_WINDOW_MS = 48 * 60 * 60 * 1000;

export function consolePost(
  row: SocialPostRecord & {
    updated_at: Date;
    provider_url?: string | null;
    looked_up_at?: Date | null;
  },
  clip: SocialVideoRecord | null = null,
): SocialConsolePost {
  return {
    id: row.id,
    fixture_id: row.fixture_id,
    subject_key: row.subject_key ?? null,
    kind: row.kind,
    video:
      clip === null
        ? null
        : {
            id: clip.id,
            format: clip.format,
            aspect: clip.aspect,
            origin: clip.origin,
            duration_ms: clip.duration_ms ?? 0,
            bytes: clip.bytes ?? 0,
            script: clip.script,
            facts: clip.facts,
            file_deleted: clip.file_deleted_at !== null,
          },
    network: row.network,
    state: row.state,
    origin: row.origin,
    body: row.body,
    payload: row.payload,
    failed_gates: row.gates.failed ?? [],
    sensitive: row.sensitive ? row.sensitive_reason : null,
    edited_from: row.edited_from,
    created_at: row.created_at.toISOString(),
    expires_at: row.expires_at.toISOString(),
    approved_by: row.approved_by_name,
    approved_at: iso(row.approved_at),
    decided_by: row.decided_by_name,
    decided_at: iso(row.decided_at),
    decided_reason: row.decided_reason,
    post_day: row.post_day,
    slot: row.slot,
    published_at: iso(row.published_at),
    last_error: row.last_error,
    updated_at: row.updated_at.toISOString(),
    provider_url: row.provider_url ?? null,
    lookup:
      row.state === 'unknown' && row.claimed_at !== null
        ? {
            last_at: iso(row.looked_up_at ?? null),
            until: new Date(row.claimed_at.getTime() + RECONCILE_WINDOW_MS).toISOString(),
          }
        : null,
  };
}

/** A previous value's field the console never shows, whatever an audit row might hold. */
const SECRET_FIELD = /secret|token|cipher|password|iv$|tag$/i;
const PREVIOUS_TEXT_MAX = 200;

/**
 * An audit row of the tab: the previous value cut to its plain fields (rule
 * 10's "previous value"), a long text shortened; a nested value (the gates as
 * checked) is left out. The key's row holds only "set on <date> by <who>".
 */
export function consoleAuditRow(row: {
  created_at: Date;
  actor_name: string;
  action: string;
  target_type: string;
  target_id: string;
  reason: string;
  previous: unknown;
}): SocialConsoleAuditRow {
  let previous: SocialConsoleAuditRow['previous'] = null;
  if (typeof row.previous === 'string') {
    previous = { value: row.previous.slice(0, PREVIOUS_TEXT_MAX) };
  } else if (typeof row.previous === 'object' && row.previous !== null) {
    previous = {};
    for (const [name, value] of Object.entries(row.previous as Record<string, unknown>)) {
      if (SECRET_FIELD.test(name)) continue;
      if (typeof value === 'string') previous[name] = value.slice(0, PREVIOUS_TEXT_MAX);
      else if (typeof value === 'number' || typeof value === 'boolean' || value === null)
        previous[name] = value;
    }
  }
  return {
    at: row.created_at.toISOString(),
    actor: row.actor_name,
    action: row.action,
    target: `${row.target_type}:${row.target_id}`,
    reason: row.reason,
    previous,
  };
}

/** A weekly model check's post is valid three days: the week is history, not news (T-1937). */
const WEEK_POST_VALID_MS = 3 * 24 * 60 * 60 * 1000;
/** The public weekly figures are read at most this often for the weekly check. */
const WEEK_READ_EVERY_MS = 60 * 60 * 1000;

/** The ISO week keys (`2026-W50`, Monday first, UTC, as `/model/accuracy` buckets) of `now` and the `n - 1` before it. */
export function recentIsoWeeks(now: Date, n: number): string[] {
  const keys: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 7 * i));
    // The Thursday of that week decides its year (ISO 8601).
    const thursday = new Date(d.getTime() + (3 - ((d.getUTCDay() + 6) % 7)) * 86_400_000);
    const year = thursday.getUTCFullYear();
    const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * 86_400_000)) + 1;
    keys.push(`${year}-W${String(week).padStart(2, '0')}`);
  }
  return keys;
}

/** The site's host for the Instagram caption, or null. */
const hostOf = (origin: string): string | null => {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
};

/** One match as the scores list gives it to a guest, with its competition's stated place (T-504). */
interface Candidate {
  /** The clubs and the competition by the names the English match page gives them (T-2397). */
  card: ScoreCard;
  rank: number | null;
  /** The same three as the feed spells them, long and short: a headline may use those too. */
  feedNames: readonly string[];
}

const dayKey = (fixtureId: string, day: string): string => `${fixtureId}:${day}`;

const team = (t: ScoreCard['home']): SocialCardTeam => ({
  id: t.id,
  name: t.name,
  short_name: t.short_name,
  code: t.code,
});

/**
 * The three probabilities as the site shows them: percentages with one
 * decimal totalling exactly 100.0, the largest absorbing the rounding gap
 * (blueprint 6.2; the channel post's and the web's `percentages`).
 */
export function sitePercent(p: ModelProbabilities): { home: number; draw: number; away: number } {
  const r = roundToTotalOne(p, 3);
  return {
    home: Math.round(r.home * 1000) / 10,
    draw: Math.round(r.draw * 1000) / 10,
    away: Math.round(r.away * 1000) / 10,
  };
}

const GOAL_KINDS = { goal: 'goal', penalty_goal: 'penalty', own_goal: 'own_goal' } as const;

/**
 * The goals in order, for the result card, only when the match's events
 * supply every one of them, each with its scorer: their count per side equals
 * the score. Otherwise null, so the card lists no scorers rather than some
 * (rule 3). A shoot-out's kicks are not goals.
 */
export function goalsOf(card: ScoreCard): SocialCardGoal[] | null {
  const score = card.scores.current;
  if (score === null) return null;
  const goals: SocialCardGoal[] = [];
  for (const i of card.incidents) {
    if (i.in_shootout === true || !(i.kind in GOAL_KINDS)) continue;
    if (i.side === null || i.player === null) return null;
    goals.push({
      side: i.side,
      player: i.player,
      minute: i.minute,
      added: i.added_time,
      kind: GOAL_KINDS[i.kind as keyof typeof GOAL_KINDS],
    });
  }
  const count = (side: 'home' | 'away') => goals.filter((g) => g.side === side).length;
  return count('home') === score.home && count('away') === score.away ? goals : null;
}

/**
 * The verdict card's "model's pick", from the same stored evaluation that
 * says right or wrong (review of PR #895, finding 1), never from the rounded
 * percentages, where 39.951 and 40.049 both read 40.0. The evaluation's
 * `correct` means the actual outcome had the highest raw probability
 * (`forecast/internal/scoring.ts`), so when it is right the pick is that
 * outcome; when it is wrong, the raw probabilities' highest (home, then
 * draw, then away on an exact tie, none of which can then be the actual one).
 */
export function calledFrom(evaluation: {
  probabilities: ModelProbabilities;
  outcome: SocialOutcome;
  correct: boolean;
}): SocialOutcome {
  if (evaluation.correct) return evaluation.outcome;
  const p = evaluation.probabilities;
  if (p.home >= p.draw && p.home >= p.away) return 'home';
  return p.draw >= p.away ? 'draw' : 'away';
}

/** The pre-kick-off forecast the match page shows: the latest published version computed before kick-off. */
export function shownForecast(
  versions: readonly ForecastVersion[],
  kickOff: string,
): ForecastVersion | null {
  const before = versions.filter((v) => Date.parse(v.computed_at) < Date.parse(kickOff));
  return before.reduce<ForecastVersion | null>(
    (latest, v) => (latest === null || v.version_number > latest.version_number ? v : latest),
    null,
  );
}

/**
 * Social posts (T-1838, D-427): the module's public service. The candidate
 * job (`draftCandidates`) builds the three phase-1 kinds -- the model's
 * pre-match forecast, "did the model get it right" after the match, and the
 * result -- for X and Instagram from our own API's answers only, read through
 * the public services (`FixturesService.rankedScores`, the scores list a guest
 * is given with the English competition order, T-504, T-2276, named by
 * `LocalisedNamesService` as an English page is, T-2397; `ForecastService`;
 * `EvaluationService.countedFor`, D-209; `NewsHeadlines`). Each candidate goes
 * through the gates and the sensitive-topic check of `social-rules.ts`, and a
 * post is drafted frozen with its text, card payload, inputs, gates, template
 * version, forecast and model version. Nothing here publishes: the scheduler
 * does (T-1837), after `checkAtPublishing`; the publisher's key is set and
 * cleared here, sealed.
 *
 * The console's actions (T-1836) come through here too, so a person's
 * approval is checked against the gates as they stand at that moment.
 */
/** The fixtures list's last full read and the matches it held for review (T-2141). */
interface ListRead {
  at: Date;
  held: ReadonlySet<string>;
}

@Injectable()
export class SocialPublishingService {
  private readonly log = new Logger(SocialPublishingService.name);

  constructor(
    private readonly fixtures: FixturesService,
    private readonly forecasts: ForecastService,
    private readonly evaluations: EvaluationService,
    private readonly headlines: NewsHeadlines,
    private readonly runs: IngestRunsService,
    private readonly catalog: CatalogService,
    private readonly store: PostgresSocialPostStore,
    private readonly names: LocalisedNamesService,
    @Inject(SOCIAL_OPTIONS) private readonly options: SocialOptions,
    @Inject(SOCIAL_PUBLISHER) private readonly publisher: SocialPublisher,
    @Inject(SOCIAL_SECRET_BOX) private readonly box: SecretBox | null,
    private readonly audit: ConsoleAudit,
    private readonly videos: PostgresSocialVideoStore,
    @Inject(VIDEO_RENDERER) private readonly renderer: VideoRenderer,
    @Inject(SOCIAL_VIDEO_DIR) private readonly videoDir: string,
    private readonly generation: PostgresSocialGenerationStore,
    private readonly usage: PostgresSocialUsageStore,
    private readonly days: PostgresSocialDayStore,
    /** The clips' director's model (T-1939); absent in specs that build the service by hand. */
    @Optional() private readonly intelligence?: IntelligenceService,
  ) {}

  // -------------------------------------------------------------------------
  // The candidate job.
  // -------------------------------------------------------------------------

  /**
   * Drafts every post due now: a forecast for each match of today (London)
   * still to kick off, a verdict and a result for each match of yesterday and
   * today that has finished. A (fixture, kind, network) is drafted once: a
   * post rejected, expired or published is not drafted again; a forecast post
   * not yet claimed whose forecast the page no longer shows is superseded and
   * drafted anew; anything past its validity is expired first. Idempotent:
   * running it twice drafts once.
   */
  async draftCandidates(now: Date = new Date()): Promise<DraftReport> {
    const report: DraftReport = {
      drafted: 0,
      automatic: 0,
      existing: 0,
      not_shortlisted: 0,
      expired: await this.store.expireDue(now),
      superseded: 0,
      skipped: [],
    };
    // What a console person lets the desk make (T-2144, D-522): both media off is "stop all".
    const gen = await this.generation.state();
    if (!gen.clips_on && !gen.cards_on) {
      report.generation = 'stopped';
      return report;
    }
    const { candidates, order } = await this.ordered(await this.candidates(now), now, true);
    const ids = candidates.map((c) => c.card.id);
    const choices = await this.generation.choices(ids);
    // What stands for each (fixture, kind, network): its live post if it has one, else its last.
    const standing = new Map<string, StandingPost>();
    for (const p of await this.store.standingFor(ids)) {
      // A clip's post stands for the card it stands in for (T-1938).
      const key = `${p.fixture_id}:${cardKindOf(p.kind)}:${p.network}`;
      const known = standing.get(key);
      if (
        known === undefined ||
        !LIVE_STATES.includes(known.state) ||
        LIVE_STATES.includes(p.state)
      ) {
        standing.set(key, p);
      }
    }
    const finished = candidates.filter((c) => c.card.status === 'finished').map((c) => c.card.id);
    const counted = await this.evaluations.countedFor(finished);
    const listRead = await this.fixturesReadAt();
    // The clips of these matches, the last of each (fixture, format, aspect) standing (T-1938).
    const videoOn = this.renderer.enabled && gen.clips_on;
    const clips = new Map<string, SocialVideoRecord>();
    if (videoOn) {
      report.videos = { queued: 0, waiting: 0 };
      for (const clip of await this.videos.forFixtures(ids)) {
        clips.set(`${clip.fixture_id}:${clip.format}:${clip.aspect}`, clip);
      }
    }

    // Only the day's best-known matches are drafted (T-2125), not every match of the day.
    const listed = this.listed(candidates, order);

    for (const candidate of candidates) {
      const { card } = candidate;
      // A person's choice wins over the shortlist (T-2144): `skip` keeps a listed match out,
      // `add` drafts one the list left off; the gates still apply to both.
      const choice = choices.get(card.id)?.choice ?? null;
      const chosen = choice === 'add' || (choice !== 'skip' && listed.has(card.id));
      // A match the list let go after its forecast went out still owes the verdict there (T-2276).
      const owes = (n: SocialNetwork): boolean =>
        choice !== 'skip' &&
        standing.get(`${card.id}:forecast_pre_match:${n}`)?.state === 'published';
      if (!chosen && !SOCIAL_NETWORKS.some(owes)) {
        report.not_shortlisted += 1;
        continue;
      }
      const wanted = (k: SocialPostKind, n: SocialNetwork): boolean =>
        !gen.pairs_off.includes(`${k}:${n}`) && (chosen || (k === 'model_verdict' && owes(n)));
      const kinds: SocialPostKind[] = (
        card.status === 'scheduled' && Date.parse(card.kickoff_at) > now.getTime()
          ? (['forecast_pre_match'] as SocialPostKind[])
          : card.status === 'finished'
            ? (['model_verdict', 'result'] as SocialPostKind[])
            : []
      ).filter((k) =>
        // A kind left out on every network is not built at all.
        SOCIAL_NETWORKS.some((n) => wanted(k, n)),
      );
      let sensitive: SocialSensitiveReason | null | undefined;
      let colours: { home: string | null; away: string | null } | undefined;
      for (const kind of kinds) {
        const built = await this.build(
          candidate,
          kind,
          counted.get(card.id) ?? null,
          listRead,
          now,
        );
        if (!built.gates.passed || built.payload === null) {
          report.skipped.push({
            fixture_id: card.id,
            kind,
            reason: `gates:${built.gates.failed.join(',')}`,
          });
          continue;
        }
        for (const network of SOCIAL_NETWORKS) {
          if (!wanted(kind, network)) continue;
          const stands = standing.get(`${card.id}:${kind}:${network}`);
          // A result's card drafted while its clip waited for a quiet window (T-2283).
          let cardToReplace: StandingPost | null = null;
          if (stands !== undefined) {
            // Drafted once: only a forecast post not yet claimed whose forecast the page no
            // longer shows makes way for a new one, and a clip's post still awaiting a person
            // whose clip an older template drew (T-2143). A rejection, an expiry or a
            // publication stands.
            const staleForecast =
              kind === 'forecast_pre_match' &&
              stands.forecast_id !== built.forecastId &&
              UNCLAIMED_STATES.includes(stands.state);
            const oldTemplate =
              videoOn &&
              stands.video_id !== null &&
              stands.state === 'pending_approval' &&
              !isCurrentVideoTemplate(stands.template_version);
            if (!staleForecast && !oldTemplate) {
              if (await this.clipMayReplace(stands, kind, network, clips)) {
                cardToReplace = stands;
              } else {
                report.existing += 1;
                continue;
              }
            } else {
              const ended = await this.store.end(
                stands.id,
                'superseded',
                staleForecast
                  ? 'the forecast the match page shows changed'
                  : "the clip's template changed",
              );
              if (ended.ok) report.superseded += 1;
              if (oldTemplate && ended.ok && stands.video_id !== null) {
                await this.videos.discard(stands.video_id, "the clip's template changed");
                for (const [key, clip] of clips) if (clip.id === stands.video_id) clips.delete(key);
              }
            }
          }
          if (colours === undefined) colours = await this.coloursOf(card);
          // The clubs' own colours, frozen with the post (T-2140): text, never an image.
          const payload = {
            ...built.payload,
            home: { ...built.payload.home, colour: colours.home },
            away: { ...built.payload.away, colour: colours.away },
          };
          const text = buildBody(payload, network, this.link(card.id));
          if (text === null) {
            report.skipped.push({ fixture_id: card.id, kind, reason: 'too_long' });
            continue;
          }
          if (sensitive === undefined) sensitive = await this.sensitivityOf(candidate, now);
          // The clip first (T-1938): its post when it is rendered, nothing while it is
          // awaited, the card when there is none, it failed or it was late.
          const format = videoOn ? this.videoFormat(kind) : null;
          const clip =
            format === null
              ? ({ step: 'card' } as const)
              : await this.clipStep(
                  format,
                  network,
                  payload,
                  text.body,
                  clips,
                  { rank: candidate.rank },
                  now,
                  gen.llm_captions,
                );
          if (clip.step === 'wait') {
            if (clip.queued) report.videos!.queued += 1;
            report.videos!.waiting += 1;
            continue;
          }
          if (cardToReplace !== null) {
            // The card goes only for a clip that still shows the match, and only while no person
            // has decided on it: an approval made meanwhile keeps the card.
            const gone =
              clip.step === 'video' &&
              (
                await this.store.end(
                  cardToReplace.id,
                  'superseded',
                  'its clip was rendered',
                  'pending_approval',
                )
              ).ok;
            if (!gone) {
              report.existing += 1;
              continue;
            }
            report.superseded += 1;
          }
          // With the cards off only a rendered clip's post is drafted (T-2144).
          if (clip.step === 'card' && !gen.cards_on) {
            report.skipped.push({ fixture_id: card.id, kind, reason: 'cards_off' });
            continue;
          }
          const post: NewSocialPost = {
            fixtureId: card.id,
            ...(clip.step === 'video'
              ? {
                  kind: SOCIAL_VIDEO_KIND_OF[clip.clip.format],
                  videoId: clip.clip.id,
                  templateVersion: `${SOCIAL_VIDEO_KIND_OF[clip.clip.format]}@${SOCIAL_VIDEO_TEMPLATE_VERSIONS[clip.clip.format]}`,
                  // The caption frozen with the clip, so the post says what the clip shows.
                  body: clip.clip.script.caption,
                  // A directed clip's post is the model's too: never approved by automation.
                  origin: clip.clip.origin,
                }
              : { kind, templateVersion: text.template_version, body: text.body }),
            network,
            payload,
            inputs: {
              ...built.inputs,
              competition_rank: candidate.rank,
              ...(clip.step === 'video'
                ? { video: { id: clip.clip.id, sha256: clip.clip.sha256 } }
                : {}),
            },
            gates: built.gates,
            forecastId: built.forecastId,
            modelVersion: built.modelVersion,
            sensitive,
            // A clip that takes its card's place is valid no longer than the card was.
            expiresAt: cardToReplace?.expires_at ?? expiresAt(kind, card.kickoff_at, now),
          };
          const drafted = await this.store.draft(post);
          if (drafted.kind === 'exists') {
            report.existing += 1;
            continue;
          }
          report.drafted += 1;
          if (drafted.approvedBy !== null) report.automatic += 1;
        }
      }
    }
    // The weekly model check (T-1937): its own subject, a week, planned and drafted apart.
    if (videoOn) await this.weeklyStep(now, report);
    if (report.drafted > 0 || report.expired > 0 || report.superseded > 0) {
      this.log.log('social posts drafted', { ...report, skipped: report.skipped.length });
    }
    return report;
  }

  // -------------------------------------------------------------------------
  // What is generated (T-2144, D-522).
  // -------------------------------------------------------------------------

  /** A console person changes the generation switches, the kinds or the networks, with a reason. */
  setGeneration(actor: SocialActor, change: SocialGenerationChange): Promise<GenerationOutcome> {
    return this.generation.change(actor, change);
  }

  /** A console person sets how many posts a day the networks may take, with a reason (T-2276). */
  setDailyLimits(actor: SocialActor, change: SocialDailyLimitChange): Promise<DailyLimitOutcome> {
    return this.days.setLimits(actor, change);
  }

  /** How many posts a network's day may take now (T-2276). */
  async dailyLimit(network: SocialNetwork): Promise<number> {
    return (await this.days.limits()).find((l) => l.network === network)!.limit;
  }

  /**
   * What the publisher answered when a network was about to be posted to:
   * kept with since when, and logged once when it changes (T-2276).
   */
  async noteNetwork(
    network: SocialNetwork,
    reason: SocialNotReadyReason | null,
    now: Date,
    detail: string | null = null,
  ): Promise<void> {
    const change = await this.days.noteNetwork(network, reason, now);
    // The first answer being "ready" is no news.
    if (change === null || (change.before === null && reason === null)) return;
    const event = {
      event: reason === null ? 'social.network_ready' : 'social.network_not_ready',
      network,
      reason,
      detail,
      before: change.before?.reason ?? null,
      before_since: change.before?.since.toISOString() ?? null,
    };
    if (reason === null) this.log.log(`${network} can be posted to again`, event);
    else this.log.warn(`nothing goes out on ${network}: ${reason}`, event);
  }

  networkStates(): Promise<Map<SocialNetwork, NetworkState>> {
    return this.days.networkStates();
  }

  /**
   * The matches with what each is ordered by (T-2276, D-567). A London day's
   * matches are frozen at the first tick that sees them, and any that joins
   * later stands after them. With the news unreadable the order goes on
   * without its count and nothing is frozen, so the next tick settles it. The
   * console only reads: `freeze` false writes nothing.
   */
  private async ordered(
    found: Candidate[],
    now: Date,
    freeze: boolean,
  ): Promise<{ candidates: Candidate[]; order: Map<string, DayMatch> }> {
    const dayOf = (c: Candidate): string => londonDay(new Date(c.card.kickoff_at));
    const frozen = await this.days.frozen([...new Set(found.map(dayOf))]);
    const known = new Map(frozen.map((m) => [dayKey(m.fixture_id, m.day), m]));
    const begun = new Set(frozen.map((m) => m.day));
    const missing = found.filter((c) => !known.has(dayKey(c.card.id, dayOf(c))));
    let stories: Map<string, number> | null = new Map();
    if (missing.length > 0) {
      try {
        stories = await this.headlines.storiesNaming(
          missing.map(({ card }) => ({ id: card.id, teams: [card.home.id, card.away.id] })),
          new Date(now.getTime() - STORIES_WINDOW_MS),
        );
      } catch (error) {
        stories = null;
        this.log.warn('news unreadable: the matches are ordered without it, nothing frozen', {
          event: 'social.order_without_news',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    const fresh = missing.map((c): DayMatch => {
      const { card } = c;
      const day = dayOf(c);
      return {
        fixture_id: card.id,
        day,
        late: begun.has(day),
        competition_rank: c.rank,
        knockout: isKnockout(card.stage?.kind ?? null, card.round),
        stories: stories?.get(card.id) ?? 0,
        kick_off: card.kickoff_at,
      };
    });
    if (freeze && stories !== null) await this.days.freeze(fresh, now);
    for (const m of fresh) known.set(dayKey(m.fixture_id, m.day), m);
    const order = new Map(found.map((c) => [c.card.id, known.get(dayKey(c.card.id, dayOf(c)))!]));
    return {
      candidates: found.map((c) => ({ ...c, rank: order.get(c.card.id)!.competition_rank })),
      order,
    };
  }

  /** The matches on their day's shortlist. */
  private listed(
    candidates: readonly Candidate[],
    order: ReadonlyMap<string, DayMatch>,
  ): Set<string> {
    return shortlist(
      candidates.map(({ card }) => ({ ...order.get(card.id)!, status: card.status })),
      this.options.shortlist,
    );
  }

  /** A console person skips or adds one match, or (null) lets the shortlist decide again. */
  chooseMatch(
    actor: SocialActor,
    fixtureId: string,
    choice: SocialMatchChoice | null,
    reason: string,
  ): Promise<GenerationOutcome> {
    return this.generation.choose(actor, fixtureId, choice, reason);
  }

  /**
   * Yesterday's and today's matches (London) the drafting looks at, with the
   * shortlist's verdict and a person's choice: the console's list to choose
   * from. Matches the shortlist never takes (postponed, cancelled...) are left
   * out unless a person chose them.
   */
  private async generationMatches(now: Date): Promise<SocialGenerationMatch[]> {
    const { candidates, order } = await this.ordered(await this.candidates(now), now, false);
    const listed = this.listed(candidates, order);
    const choices = await this.generation.choices(candidates.map((c) => c.card.id));
    return candidates
      .filter((c) => choices.has(c.card.id) || ['scheduled', 'finished'].includes(c.card.status))
      .map(({ card }) => {
        const chosen = choices.get(card.id) ?? null;
        return {
          fixture_id: card.id,
          home: card.home.name,
          away: card.away.name,
          competition: card.competition.name,
          kick_off: card.kickoff_at,
          status: card.status,
          shortlisted: listed.has(card.id),
          choice:
            chosen === null
              ? null
              : {
                  value: chosen.choice,
                  by: chosen.set_by_name,
                  at: chosen.set_at.toISOString(),
                  reason: chosen.reason,
                },
        };
      })
      .sort((a, b) => Date.parse(a.kick_off) - Date.parse(b.kick_off));
  }

  // -------------------------------------------------------------------------
  // The clips (T-1938, D-454).
  // -------------------------------------------------------------------------

  /** The clip format of a card kind, when the video path draws it; null otherwise. */
  private videoFormat(kind: SocialPostKind): SocialVideoFormat | null {
    const format = VIDEO_FORMAT_OF[kind];
    const drawn = this.options.videoFormats ?? VIDEO_FORMATS_BUILT;
    return format !== undefined && drawn.includes(format) ? format : null;
  }

  /**
   * Whether the clip of a result may take the place of the card that stands
   * (T-2283, D-571): the clip is rendered, and the card is as the job drafted
   * it and awaits a person. Once a person has edited or decided on the card, a
   * clip still queued has nothing left to be rendered for and is discarded.
   */
  private async clipMayReplace(
    stands: StandingPost,
    kind: SocialPostKind,
    network: SocialNetwork,
    clips: ReadonlyMap<string, SocialVideoRecord>,
  ): Promise<boolean> {
    if (kind !== 'result' || stands.video_id !== null) return false;
    const aspect = SOCIAL_VIDEO_NETWORK_ASPECT[network];
    const clip = clips.get(`${stands.fixture_id}:full-time-result:${aspect}`);
    if (clip === undefined) return false;
    if (stands.state !== 'pending_approval' || stands.edited_from !== null) {
      if (clip.state === 'queued') {
        await this.videos.discard(clip.id, 'its card was already decided');
      }
      return false;
    }
    return clip.state === 'rendered' && clip.file_deleted_at === null;
  }

  /**
   * What a (match, kind, network) does about its clip now:
   * - `video`: the clip is rendered and still shows what the card would -- its post is drafted;
   * - `wait`: the clip is stored (`queued` says it was stored just now) or being rendered -- nothing is drafted yet;
   * - `card`: there is no clip to wait for (none can be planned, it failed, or it is too late), or
   *   a result's has waited two hours and stays queued for the morning (T-2283) --
   *   the card post is drafted, so a match never goes without its post because of a clip.
   * A clip that no longer shows what the match page does is discarded and planned anew.
   */
  private async clipStep(
    format: SocialVideoFormat,
    network: (typeof SOCIAL_NETWORKS)[number],
    payload: SocialCardPayload,
    caption: string,
    clips: Map<string, SocialVideoRecord>,
    facts: { rank: number | null },
    now: Date,
    direct = false,
  ): Promise<
    | { step: 'video'; clip: SocialVideoRecord }
    | { step: 'wait'; queued: boolean }
    | { step: 'card' }
  > {
    const aspect = SOCIAL_VIDEO_NETWORK_ASPECT[network];
    const key = `${payload.fixture_id}:${format}:${aspect}`;
    const plan = videoPlan(payload, caption, now);
    let clip = clips.get(key) ?? null;
    if (clip !== null && ['queued', 'rendering', 'rendered'].includes(clip.state)) {
      // A directed clip is compared by the template's caption it was written from (T-1939).
      const templateCaption =
        clip.origin === 'llm' && typeof clip.generation?.['template_caption'] === 'string'
          ? clip.generation['template_caption']
          : clip.script.caption;
      const same =
        plan !== null &&
        propsIdentity(plan.props) === propsIdentity(clip.props) &&
        plan.script.caption === templateCaption;
      if (!same) {
        await this.videos.discard(clip.id, 'the match page no longer shows what the clip does');
        clips.delete(key);
        clip = null;
      }
    }
    if (clip !== null) {
      if (clip.state === 'rendered') {
        return clip.file_deleted_at === null ? { step: 'video', clip } : { step: 'card' };
      }
      if (clip.state === 'failed') return { step: 'card' };
      if (clip.state === 'queued' && cardDueMeanwhile(format, queuedAt(clip), now)) {
        return { step: 'card' };
      }
      if (clip.state === 'queued' || clip.state === 'rendering') {
        return { step: 'wait', queued: false };
      }
      // A discarded clip stands for nothing: plan anew below.
    }
    if (plan === null) return { step: 'card' };
    if (videoDeadline(format, payload.kick_off).getTime() <= now.getTime()) {
      return { step: 'card' };
    }
    // The director (T-1939), when a console person turned it on: the model rewrites the
    // caption's words; any failure or refusal keeps the template's, and nothing waits.
    let script = plan.script;
    let directed: { origin: 'llm'; generation: Record<string, unknown> } | null = null;
    if (direct && this.intelligence !== undefined) {
      const outcome = await directCaption(
        (request) => this.intelligence!.complete(request),
        { network, caption: plan.script.caption, payload },
        now,
      );
      if (outcome.used) {
        script = { ...plan.script, caption: outcome.caption };
        directed = { origin: 'llm', generation: { ...outcome.generation } };
      } else if (outcome.why !== 'absent') {
        this.log.log('clip caption kept as the template wrote it', {
          event: 'social.director_fallback',
          fixture: payload.fixture_id,
          network,
          why: outcome.why,
        });
      }
    }
    const id = await this.videos.queue({
      format,
      fixtureId: payload.fixture_id,
      aspect,
      // When it was queued, by the job's own clock: what the wait before its card is counted from.
      facts: { ...plan.facts, competition_rank: facts.rank, queued_at: now.toISOString() },
      props: plan.props,
      script,
      ...(directed ?? {}),
    });
    return { step: 'wait', queued: id !== null };
  }

  /**
   * One tick of the clips, before the drafting: the render in hand is asked
   * for its outcome; the queued clips that are late, or beyond a backlog of
   * twenty by their posts' rank, are given up (their cards go out); and the
   * best-ranked of the rest is handed to the renderer, which takes it only in
   * the quiet window and one at a time. Null while `SOCIAL_VIDEO` is off.
   */
  async advanceVideos(now: Date = new Date()): Promise<VideoReport | null> {
    if (!this.renderer.enabled) return null;
    const report: VideoReport = { rendered: 0, failed: 0, late: 0, started: null, refused: null };
    const { clips_on: clipsOn, cards_on: cardsOn } = await this.generation.state();
    const inHand = await this.videos.rendering();
    if (inHand !== null) {
      const outcome = await this.renderer.outcome(inHand.id);
      if (outcome.state === 'rendered') {
        await this.videos.rendered(inHand.id, outcome.result, now);
        report.rendered += 1;
      } else if (outcome.state === 'failed' || outcome.state === 'unknown') {
        await this.videos.fail(
          inHand.id,
          outcome.state === 'failed' ? outcome.error : 'the renderer holds no render of this clip',
          now,
        );
        report.failed += 1;
      } else if (
        now.getTime() - (inHand.started_at ?? inHand.created_at).getTime() >
        VIDEO_RENDER_GIVE_UP_MS
      ) {
        await this.videos.fail(inHand.id, 'late: the render gave no answer in time', now);
        report.late += 1;
      } else {
        return report;
      }
    }
    // With the clips off (T-2144) the render in hand is still collected, but none is started.
    if (!clipsOn) return report;
    const waiting: SocialVideoRecord[] = [];
    for (const clip of await this.videos.queued()) {
      const kickOff = typeof clip.facts['kick_off'] === 'string' ? clip.facts['kick_off'] : null;
      if (kickOff !== null && videoDeadline(clip.format, kickOff).getTime() <= now.getTime()) {
        await this.videos.fail(clip.id, 'late: not rendered in time, the card post stands', now);
        report.late += 1;
      } else {
        waiting.push(clip);
      }
    }
    const { keep, cut } = cutBacklog(
      waiting.map((clip) => ({
        clip,
        rank:
          typeof clip.facts['competition_rank'] === 'number'
            ? clip.facts['competition_rank']
            : null,
        queuedAt: queuedAt(clip),
        // With the cards off no card stands for it, however long it has waited.
        cardOut: cardsOn && cardDueMeanwhile(clip.format, queuedAt(clip), now),
      })),
    );
    for (const { clip } of cut) {
      await this.videos.fail(
        clip.id,
        'late: beyond the backlog the renderer can clear, cut by rank',
        now,
      );
      report.late += 1;
    }
    const next = keep[0]?.clip;
    if (next === undefined) return report;
    const start = await this.renderer.start(
      { videoId: next.id, composition: next.format, aspect: next.aspect, props: next.props },
      now,
    );
    if (start.started) {
      await this.videos.start(next.id, now);
      report.started = next.id;
    } else {
      report.refused = `${start.why}: ${start.detail}`;
    }
    if (report.rendered + report.failed + report.late > 0 || report.started !== null) {
      this.log.log('social clips advanced', { ...report });
    }
    return report;
  }

  /**
   * A video post's clip as it goes out (T-1941): the public addresses of the
   * MP4 and its poster on our own origin (T-1942) and the figures the
   * networks' limits are checked by. Null when the clip is not rendered any
   * more or its file was deleted.
   */
  async clipMedium(post: {
    video_id: string | null;
  }): Promise<Extract<SocialMedium, { kind: 'video' }> | null> {
    const id = post.video_id ?? null;
    if (id === null) return null;
    const clip = await this.videos.get(id);
    if (
      clip === null ||
      clip.state !== 'rendered' ||
      clip.file_deleted_at !== null ||
      clip.bytes === null ||
      clip.duration_ms === null
    ) {
      return null;
    }
    const base = `${this.options.origin}/social-videos/${clip.id}`;
    return {
      kind: 'video',
      url: `${base}/video.mp4`,
      posterUrl: `${base}/poster.png`,
      durationMs: clip.duration_ms,
      bytes: clip.bytes,
      ...SOCIAL_VIDEO_DIMENSIONS[clip.aspect],
    };
  }

  /**
   * Deletes the MP4s that are due (T-1942, D-454 point 7): 30 days after the
   * last post that carried the clip was final (or, for a clip no post ever
   * carried, after its render). The poster stays, and so does the row with its
   * hash: the clip can be rendered again from it. The file goes first, so a
   * row never says deleted while the file is served; a file already gone is
   * recorded all the same. Runs on the instance where the video path is on:
   * the one that shares the volume with the renderer.
   */
  async sweepVideoFiles(now: Date = new Date()): Promise<number> {
    if (!this.renderer.enabled) return 0;
    let deleted = 0;
    for (const id of await this.videos.filesDue(new Date(now.getTime() - VIDEO_FILE_KEPT_MS))) {
      await rm(join(this.videoDir, socialVideoFiles(id).video), { force: true });
      if (await this.videos.fileDeleted(id, now)) deleted += 1;
    }
    if (deleted > 0) this.log.log('social clips deleted', { deleted });
    return deleted;
  }

  /**
   * Renders a clip again from its row, after its MP4 was deleted: the same
   * job as the first time, the stored props and nothing else. False when the
   * renderer did not take it (the switch, the window, another render).
   */
  async renderAgain(id: string, now: Date = new Date()): Promise<boolean> {
    const clip = await this.videos.get(id);
    if (clip === null || clip.sha256 === null || clip.file_deleted_at === null) return false;
    const start = await this.renderer.start(
      { videoId: clip.id, composition: clip.format, aspect: clip.aspect, props: clip.props },
      now,
    );
    return start.started;
  }

  /**
   * Settles a second render: the file is there again only when its bytes are
   * the stored ones (the row's hash is never rewritten). Another hash means
   * the renderer has changed since: the new file is removed and the row stays
   * as it was.
   */
  async settleRenderAgain(
    id: string,
    now: Date = new Date(),
  ): Promise<'restored' | 'pending' | 'failed' | 'different' | 'not_asked'> {
    const clip = await this.videos.get(id);
    if (clip === null || clip.sha256 === null || clip.file_deleted_at === null) return 'not_asked';
    const outcome = await this.renderer.outcome(id);
    if (outcome.state === 'pending') return 'pending';
    if (outcome.state !== 'rendered') return outcome.state === 'unknown' ? 'not_asked' : 'failed';
    if (outcome.result.sha256 !== clip.sha256) {
      await rm(join(this.videoDir, socialVideoFiles(id).video), { force: true });
      return 'different';
    }
    await this.videos.fileRestored(id, now);
    return 'restored';
  }

  /**
   * The gates of one post as they stand now, from fresh reads (D-427 point
   * 3): at a person's approval here, and at publishing (T-1837).
   */
  async gatesNow(post: SocialPostRecord, now: Date = new Date()): Promise<SocialGateCheck> {
    return (await this.checkNow(post, now)).gates;
  }

  /**
   * The last checks before a post goes out (T-1837, D-427 point 3), from
   * fresh reads: a gate that fails ends it (`superseded` when the forecast
   * the page shows changed, else `expired`), audited; a text longer than
   * its network takes ends it `expired` rather than being refused at every
   * slot; a headline found sensitive since drafting marks it so and sends it
   * back to a person, whoever approved it ("became sensitive after
   * approval"). Only then may it be claimed.
   */
  async checkAtPublishing(id: string, now: Date = new Date()): Promise<PublishCheck> {
    const post = await this.store.get(id);
    if (post === null || (post.state !== 'approved' && post.state !== 'refused')) {
      return { go: false, why: 'gone' };
    }
    if (!fitsNetwork(post.body, post.network)) {
      const ended = await this.store.end(id, 'expired', `too long for ${post.network}`);
      return { go: false, why: ended.ok ? 'expired' : 'gone', failed: ['too_long'] };
    }
    if ((post.video_id ?? null) !== null && (await this.clipMedium(post)) === null) {
      // The clip was discarded or its file deleted: nothing is left to send.
      const ended = await this.store.end(id, 'expired', 'the clip is no longer there');
      return { go: false, why: ended.ok ? 'expired' : 'gone', failed: ['video'] };
    }
    const { gates, card } = await this.checkNow(post, now);
    const outcome = publishingOutcome(gates);
    if (outcome !== 'publish') {
      const ended = await this.store.end(
        id,
        outcome,
        `a gate failed at publishing: ${gates.failed.join(', ')}`,
      );
      return { go: false, why: ended.ok ? outcome : 'gone', failed: gates.failed };
    }
    if (!post.sensitive && card !== undefined) {
      const reason = await this.sensitivityOf(card, now);
      if (reason !== null) {
        const marked = await this.store.markSensitive(id, reason);
        if (!marked.ok || marked.value === 'pending_approval') {
          return { go: false, why: 'sensitive' };
        }
      }
    }
    return { go: true, post };
  }

  private async checkNow(
    post: SocialPostRecord,
    now: Date,
  ): Promise<{ gates: SocialGateCheck; card: Candidate | undefined }> {
    // A weekly model check (T-1937) is of a complete week, whose figures no longer change:
    // no match's gate applies to it.
    if (isWeekPayload(post.payload) || post.fixture_id === null) {
      return {
        gates: { checked_at: now.toISOString(), passed: true, failed: [] },
        card: undefined,
      };
    }
    const fixtureId = post.fixture_id;
    const kickOff = new Date(post.payload.kick_off);
    const card = (await this.candidatesBetween(kickOff, kickOff)).find(
      (c) => c.card.id === fixtureId,
    );
    if (card === undefined) {
      return {
        gates: { checked_at: now.toISOString(), passed: false, failed: ['fixture_status'] },
        card,
      };
    }
    // A clip's post is checked by the gates of the card it stands in for (T-1941).
    const kind = cardKindOf(post.kind);
    const counted =
      kind === 'model_verdict'
        ? ((await this.evaluations.countedFor([fixtureId])).get(fixtureId) ?? null)
        : null;
    const built = await this.build(card, kind, counted, await this.fixturesReadAt(), now);
    if (built.gates.passed && post.forecast_id !== built.forecastId) {
      return { gates: { ...built.gates, passed: false, failed: ['forecast_shown'] }, card };
    }
    return { gates: built.gates, card };
  }

  // -------------------------------------------------------------------------
  // The console's actions (T-1836), each audited by the store.
  // -------------------------------------------------------------------------

  /** A person's approval, refused with the failing gates named when a gate fails now. */
  async approve(
    id: string,
    actor: SocialActor,
    now: Date = new Date(),
  ): Promise<
    StoreOutcome<null, 'not_found' | 'not_waiting' | 'gates_failed' | 'second_person_required'>
  > {
    const post = await this.store.get(id);
    if (post === null) return { ok: false, refusal: 'not_found' };
    if (post.state !== 'pending_approval') return { ok: false, refusal: 'not_waiting' };
    return this.store.approve(id, actor, await this.gatesNow(post, now));
  }

  reject(id: string, actor: SocialActor, reason: string) {
    return this.store.reject(id, actor, reason);
  }

  /**
   * A person's edit of a post's caption, and of nothing else: the card, the
   * model's numbers, name and version, the score and the outcome stay as
   * drafted (rules 5 and 6; review of PR #895, finding 3). Refused when the
   * text would change one of those lines or the link, add a figure, not fit
   * the network, or touch a sensitive topic (`checkCaptionEdit`).
   */
  async edit(
    id: string,
    actor: SocialActor,
    body: string,
    reason: string,
  ): Promise<
    StoreOutcome<string, 'not_found' | 'not_waiting' | 'reason_required' | CaptionRefusal>
  > {
    const post = await this.store.get(id);
    if (post === null) return { ok: false, refusal: 'not_found' };
    const check = checkCaptionEdit(post, body);
    if (!check.ok) return { ok: false, refusal: check.refusal };
    return this.store.edit(id, actor, body, reason);
  }

  settle(
    id: string,
    actor: SocialActor,
    to: { state: 'published'; providerRef: string } | { state: 'refused' },
    reason: string,
  ) {
    return this.store.settle(id, actor, to, reason);
  }

  setSwitch(actor: SocialActor, stop: boolean, reason: string) {
    return this.store.setSwitch(actor, stop, reason);
  }

  setLevel(actor: SocialActor, kind: SocialAnyPostKind, to: SocialAutomationLevel, reason: string) {
    return this.store.setLevel(actor, kind, to, reason);
  }

  automation(): Promise<SocialAutomation[]> {
    return this.store.automation();
  }

  get(id: string): Promise<SocialPostRecord | null> {
    return this.store.get(id);
  }

  /** Whether a console person is the console's owner (`console_user.owner`, set only by the CLI). */
  isOwner(personId: string): Promise<boolean> {
    return this.store.isOwner(personId);
  }

  /** The overview's one line of the queue (T-2209): one small count, never the tab's whole read. */
  async consoleWaiting(now: Date = new Date()): Promise<SocialConsoleWaiting> {
    const { posts, deadline } = await this.store.consoleWaiting(now);
    return { posts, deadline: deadline?.toISOString() ?? null };
  }

  /**
   * The console tab in one read (T-1836): the queue, the history, the switch,
   * the key's record (never the key), each kind's level and run, today's
   * slots per network on the London day, and the `social.*` audit rows. No
   * post's stored inputs and no publisher reference ever leave here.
   */
  async consoleView(
    viewer: { name: string; owner: boolean },
    health: SocialConsoleView['health'],
    now: Date = new Date(),
  ): Promise<SocialConsoleView> {
    const day = londonDay(now);
    const [queue, history, sw, key, automation, audit, held, gen, matches, usage, limits] =
      await Promise.all([
        this.store.consoleQueue(),
        this.store.consoleHistory(CONSOLE_HISTORY_ROWS),
        this.store.switchState(),
        this.keyStatus(),
        this.store.automation(),
        this.audit.recent('social', CONSOLE_AUDIT_ROWS),
        Promise.all(SOCIAL_NETWORKS.map((n) => this.store.heldSlots(n, day))),
        this.generation.state(),
        this.generationMatches(now),
        this.usage.usage(now),
        this.days.limits(),
      ]);
    // The clips the posts carry (T-1940): what each is, who wrote its script, its facts.
    const clipIds = [...queue, ...history].flatMap((p) => (p.video_id == null ? [] : [p.video_id]));
    const clips = new Map((await this.videos.byIds([...new Set(clipIds)])).map((c) => [c.id, c]));
    const withClip = (row: (typeof queue)[number]): SocialConsolePost =>
      consolePost(row, row.video_id == null ? null : (clips.get(row.video_id) ?? null));
    return {
      checked_at: now.toISOString(),
      viewer,
      switch: {
        stopped: sw.stopped,
        changed_at: sw.changed_at?.toISOString() ?? null,
        changed_by: sw.changed_by_name,
        reason: sw.reason,
      },
      generation: {
        clips_on: gen.clips_on,
        cards_on: gen.cards_on,
        pairs_off: gen.pairs_off,
        server_video: this.renderer.enabled,
        llm_captions: gen.llm_captions,
        language_model: this.intelligence !== undefined && !this.intelligence.describe(now).absent,
        changed_at: gen.changed_at?.toISOString() ?? null,
        changed_by: gen.changed_by_name,
        reason: gen.reason,
      },
      matches,
      daily_limits: limits,
      usage,
      key,
      health,
      today: {
        day,
        networks: SOCIAL_NETWORKS.map((network, i) => ({
          network,
          used: held[i]!.length,
          cap: limits.find((l) => l.network === network)!.limit,
        })),
      },
      automation,
      queue: queue.map(withClip),
      history: history.map(withClip),
      audit: audit.map(consoleAuditRow),
    };
  }

  // -------------------------------------------------------------------------
  // The publisher's key (T-1837; the console's write-only field is T-1836).
  // Sealed here, opened only by the publisher; never returned, never logged.
  // -------------------------------------------------------------------------

  /**
   * Sets the publisher's key, sealed (AES-256-GCM, HKDF from
   * `SESSION_SECRET`), replacing any before it, with an audit row naming who
   * and when, never the key. Refused when the key is blank, too long or holds
   * a space or a control character, and when there is no usable `SESSION_SECRET`.
   */
  async setKey(
    actor: SocialActor,
    key: string,
    reason = 'the publisher key was entered',
  ): Promise<
    StoreOutcome<{ set_at: string }, 'key_invalid' | 'no_secret_box' | 'reason_required'>
  > {
    const value = key.trim();
    if (value === '' || value.length > SOCIAL_KEY_MAX_LENGTH || /[\s\p{Cc}]/u.test(value)) {
      return { ok: false, refusal: 'key_invalid' };
    }
    const box = this.box;
    if (box === null) return { ok: false, refusal: 'no_secret_box' };
    const provider = this.publisher.provider;
    const set = await this.store.setCredential(
      provider,
      actor,
      (rowId) => box.seal(value, credentialAad(provider, rowId)),
      reason,
    );
    if (!set.ok) return set;
    // A key entered again is used at once: no channel lookup wait, no old rejection (T-1836).
    this.publisher.keyChanged();
    return { ok: true, value: { set_at: set.value.set_at.toISOString() } };
  }

  /** Clears the publisher's key, with a reason and an audit row; nothing is published after. */
  async clearKey(actor: SocialActor, reason: string) {
    const cleared = await this.store.clearCredential(this.publisher.provider, actor, reason);
    if (cleared.ok) this.publisher.keyChanged();
    return cleared;
  }

  /** "set on <date> by <who>", "not set", "unreadable" or "rejected" (a 401): never the key. */
  async keyStatus(): Promise<SocialKeyStatus> {
    const record = await this.store.credentialRecord(this.publisher.provider);
    if (record === null) return { state: 'not_set' };
    const state = await this.publisher.keyState();
    return {
      state: state === 'not_set' ? 'unreadable' : state,
      set_at: record.set_at.toISOString(),
      set_by: record.set_by,
    };
  }

  // -------------------------------------------------------------------------
  // The publisher's steps (T-1837).
  // -------------------------------------------------------------------------

  claim(id: string, slot: number) {
    return this.store.claim(id, slot);
  }

  finish(id: string, answer: SocialFinish) {
    return this.store.finish(id, answer);
  }

  end(id: string, to: 'expired' | 'superseded', reason: string) {
    return this.store.end(id, to, reason);
  }

  markSensitive(id: string, reason: SocialSensitiveReason) {
    return this.store.markSensitive(id, reason);
  }

  // -------------------------------------------------------------------------
  // Reading and building.
  // -------------------------------------------------------------------------

  /**
   * When the fixtures list was last read in full, and the matches that read
   * held for a person: `IngestRunsService.lastGlobalRead('fixtures')` (D-427
   * point 3, amended 2026-11-16 and 2026-12-14, T-2141). Null when there is
   * no such read or it cannot be told: forecast posts then fail their
   * freshness gate (fail closed).
   */
  private async fixturesReadAt(): Promise<ListRead | null> {
    try {
      const read = await this.runs.lastGlobalRead('fixtures');
      return read === null ? null : { at: read.at, held: new Set(read.heldFixtureIds) };
    } catch (error) {
      this.log.warn('the fixtures runs are unreadable: no forecast post is fresh', {
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  /** When the model's weekly record was last read for the weekly check (T-1937): at most hourly. */
  private weekReadAt = 0;

  /**
   * The weekly model check (T-1937, D-454 point 11), each tick while the
   * clips are on: a rendered weekly clip of the last weeks gets its post on
   * each network (drafted once, never approved by automation unless its kind
   * is automatic and it is a template's), and at most hourly the public
   * accuracy page's weekly figures are read for a complete week not yet drawn
   * (`weekPlan`), whose two clips are queued. Nothing here reads a match.
   */
  private async weeklyStep(now: Date, report: DraftReport): Promise<void> {
    const drawn = this.options.videoFormats ?? VIDEO_FORMATS_BUILT;
    if (!drawn.includes('weekly-model-check')) return;
    const keys = recentIsoWeeks(now, 5);
    const clips = await this.videos.forWeeks(keys);
    for (const clip of clips) {
      if (clip.state !== 'rendered' || clip.file_deleted_at !== null || clip.subject_key === null) {
        continue;
      }
      const props = clip.props as SocialVideoWeeklyModelCheckProps;
      const network: SocialNetwork = clip.aspect === '9:16' ? 'instagram' : 'x';
      const drafted = await this.store.draft({
        fixtureId: null,
        subjectKey: clip.subject_key,
        kind: 'video_weekly_model_check',
        videoId: clip.id,
        network,
        templateVersion: `video_weekly_model_check@${SOCIAL_VIDEO_TEMPLATE_VERSIONS['weekly-model-check']}`,
        body: clip.script.caption,
        payload: weekPayload(props),
        inputs: { week: clip.subject_key, video: { id: clip.id, sha256: clip.sha256 } },
        gates: { checked_at: now.toISOString(), passed: true, failed: [] },
        forecastId: null,
        modelVersion: props.record.model.versions.join(', '),
        sensitive: null,
        expiresAt: new Date(now.getTime() + WEEK_POST_VALID_MS),
        origin: clip.origin,
      });
      if (drafted.kind === 'drafted') {
        report.drafted += 1;
        if (drafted.approvedBy !== null) report.automatic += 1;
      }
    }
    if (now.getTime() - this.weekReadAt < WEEK_READ_EVERY_MS) return;
    this.weekReadAt = now.getTime();
    // Any clip of a week, even failed or discarded, means it was drawn: never a second time.
    const had = new Set(clips.map((c) => c.subject_key).filter((k): k is string => k !== null));
    const plan = weekPlan(
      await this.evaluations.publicAccuracy('week', now, { calibration: false }),
      had,
      now,
    );
    if (plan === null) return;
    for (const aspect of ['9:16', '4:5'] as const) {
      const network: SocialNetwork = aspect === '9:16' ? 'instagram' : 'x';
      const caption = weekCaption(
        plan.props,
        network,
        `${this.options.origin}/en/model-accuracy?period=week`,
        hostOf(this.options.origin),
      );
      if (caption === null) continue;
      const id = await this.videos.queueWeek({
        key: plan.key,
        aspect,
        facts: { ...plan.facts, queued_at: now.toISOString() },
        props: plan.props,
        script: { variant: 'fixed', scenes: ['week', 'record', 'model'], emphasis: null, caption },
      });
      if (id !== null && report.videos !== undefined) report.videos.queued += 1;
    }
  }

  private link(fixtureId: string): string {
    return `${this.options.origin}/en/match/${fixtureId}`;
  }

  /** Yesterday's and today's matches (London), in the product's competition order. */
  private candidates(now: Date): Promise<Candidate[]> {
    return this.candidatesBetween(new Date(now.getTime() - 24 * 60 * 60 * 1000), now);
  }

  private async candidatesBetween(from: Date, to: Date): Promise<Candidate[]> {
    const filters: ScoresFilters = {
      from: londonDay(from),
      to: londonDay(to),
      timezone: SOCIAL_TIME_ZONE,
      live: false,
      favourites: false,
      country_id: null,
      competition_id: null,
      stage_id: null,
      gender: null,
      age: null,
    };
    // The posts are English: ranked as the English scores page is, not by the Persian default (T-2276).
    const { response, statedOrder } = await this.fixtures.rankedScores(filters, 'en');
    // The short names too: a card given another name has none (`withNames`).
    const feedNames = new Map(
      response.groups.flatMap((group) =>
        group.fixtures.map((card) => [
          card.id,
          [card.home, card.away, card.competition]
            .flatMap((e) => [e.name, e.short_name])
            .filter((n): n is string => n !== null && n !== undefined),
        ]),
      ),
    );
    // Named as the page a post links to names them, "Gil Vicente" and not the feed's "GIL Vicente":
    // the global interceptor does it for a page's answer, and this one never passes it (T-2397).
    const named = await this.names.localise(response, 'en');
    return named.groups.flatMap((group) =>
      group.fixtures.map((card) => ({
        card,
        rank: statedOrder.get(group.competition.id) ?? null,
        feedNames: feedNames.get(card.id) ?? [],
      })),
    );
  }

  /**
   * One kind's post for one match: its facts, its gates and, when they pass,
   * its frozen payload and inputs.
   */
  private async build(
    candidate: Candidate,
    kind: SocialPostKind,
    counted: CountedEvaluation | null,
    listRead: ListRead | null,
    now: Date,
  ): Promise<{
    gates: SocialGateCheck;
    /** Null only when the gates fail. */
    payload: SocialCardPayload | null;
    inputs: Record<string, unknown>;
    forecastId: string | null;
    modelVersion: string | null;
  }> {
    const { card } = candidate;
    const versions =
      kind === 'result' ? [] : ((await this.forecasts.versions(card.id))?.versions ?? []);
    const shown = kind === 'result' ? null : shownForecast(versions, card.kickoff_at);
    const evaluation = kind === 'model_verdict' ? (counted?.evaluation ?? null) : null;
    const carried =
      kind === 'forecast_pre_match'
        ? shown === null
          ? null
          : { id: shown.id, version: shown.model_version, status: shown.status }
        : kind === 'model_verdict'
          ? evaluation !== null
            ? {
                id: evaluation.forecast_id,
                version: evaluation.model_version,
                status: 'available' as const,
              }
            : shown === null
              ? null
              : { id: shown.id, version: shown.model_version, status: shown.status }
          : null;
    const facts: SocialFacts = {
      kind,
      fixture: {
        status: card.status,
        kick_off: card.kickoff_at,
        coverage: card.coverage,
        last_updated_at: card.last_updated_at,
        // A match the read held for a person was not read: never fresh (T-2141).
        read_at: listRead === null || listRead.held.has(card.id) ? null : listRead.at.toISOString(),
        score_dispute: card.score_dispute !== undefined && card.score_dispute !== null,
      },
      forecast: carried,
      shown_forecast: shown === null ? null : { id: shown.id, version: shown.model_version },
      evaluation:
        evaluation === null
          ? null
          : { forecast_id: evaluation.forecast_id, correct: evaluation.correct },
      products: kind === 'result' ? [] : ['model'],
    };
    const gates = checkGates(facts, now);
    const base = {
      fixture_id: card.id,
      competition: { id: card.competition.id, name: card.competition.name },
      // The contract wants the match page's own label, never the provider's raw
      // round ("Regular Season - 11"); that label is the web's (`stage-label.ts`),
      // so the card leaves the round out until the API can word it. The raw
      // stage and round stay in `inputs.fixture`.
      round: null,
      kick_off: card.kickoff_at,
      home: team(card.home),
      away: team(card.away),
    };
    const wentFurther = card.scores.extra_time !== null || card.scores.penalties !== null;
    const inputs: Record<string, unknown> = {
      read_at: now.toISOString(),
      fixture: {
        status: card.status,
        kick_off: card.kickoff_at,
        coverage: card.coverage,
        last_updated_at: card.last_updated_at,
        // When the fixtures list was last read in full: the forecast's freshness, as checked.
        list_read_at: facts.fixture.read_at,
        score_dispute: facts.fixture.score_dispute,
        scores: card.scores,
        stage: card.stage?.name ?? null,
        round: card.round,
      },
      forecast: carried,
      shown_forecast: facts.shown_forecast,
      evaluation:
        evaluation === null
          ? null
          : {
              id: evaluation.id,
              forecast_id: evaluation.forecast_id,
              actual: evaluation.actual,
              outcome: evaluation.outcome,
              correct: evaluation.correct,
              probabilities: evaluation.probabilities,
            },
    };
    const model = (id: string, version: string, computedAt: string): SocialCardModel => ({
      name: MODEL_NAME,
      version,
      forecast_id: id,
      computed_at: computedAt,
    });

    let payload: SocialCardPayload;
    if (kind === 'forecast_pre_match' && shown !== null && shown.probabilities !== null) {
      payload = {
        ...base,
        kind,
        model: model(shown.id, shown.model_version, shown.computed_at),
        percent: sitePercent(shown.probabilities),
      };
    } else if (kind === 'model_verdict' && evaluation !== null) {
      const percent = sitePercent(evaluation.probabilities);
      const called = calledFrom(evaluation);
      payload = {
        ...base,
        kind,
        model: model(evaluation.forecast_id, evaluation.model_version, evaluation.computed_at),
        // The 90-minute score the evaluation judged (D-317), never the final one.
        score: { home: evaluation.actual.home, away: evaluation.actual.away },
        after_extra_time: wentFurther,
        called,
        called_percent: percent[called],
        percent,
        correct: evaluation.correct,
      };
    } else if (kind === 'result' && card.scores.current !== null) {
      payload = {
        ...base,
        kind,
        score: { home: card.scores.current.home, away: card.scores.current.away },
        after_extra_time: card.scores.extra_time !== null,
        penalties:
          card.scores.penalties === null
            ? null
            : { home: card.scores.penalties.home, away: card.scores.penalties.away },
        half_time:
          card.scores.half_time === null
            ? null
            : { home: card.scores.half_time.home, away: card.scores.half_time.away },
        goals: goalsOf(card),
      };
    } else {
      // Nothing to show: the gates say why when they fail; a passing gate
      // with no probabilities or score is refused here all the same.
      const failed = gates.failed.length > 0 ? gates.failed : (['coverage'] as const);
      return {
        gates: { ...gates, passed: false, failed: [...failed] },
        payload: null,
        inputs,
        forecastId: null,
        modelVersion: null,
      };
    }
    return {
      gates,
      payload,
      inputs,
      forecastId: carried?.id ?? null,
      modelVersion: carried?.version ?? null,
    };
  }

  /**
   * Whether the match's posts must wait for a person: a headline linked to
   * either team or the match in the last 72 hours touching a sensitive topic,
   * once the match's own names are taken out; a failed read counts (fail closed).
   */
  /**
   * The two clubs' colours from the catalogue's own record (D-218), for the
   * cards and clips (T-2140), else the card-only one (D-541). A club with
   * neither, or a read that fails, gives null and the page's own ink: a
   * colour never holds a post back.
   */
  private async coloursOf(card: ScoreCard): Promise<{ home: string | null; away: string | null }> {
    const one = async (id: string): Promise<string | null> => {
      try {
        const outcome = await this.catalog.team(id);
        return cardColour(id, outcome.kind === 'ok' ? (outcome.page.team.colour ?? null) : null);
      } catch (error) {
        this.log.warn(`social card colour of team ${id} not read: ${String(error)}`);
        return null;
      }
    };
    const [home, away] = await Promise.all([one(card.home.id), one(card.away.id)]);
    return { home, away };
  }

  private async sensitivityOf(
    { card, feedNames }: Pick<Candidate, 'card' | 'feedNames'>,
    now: Date,
  ): Promise<SocialSensitiveReason | null> {
    let headlines: string[] | null;
    try {
      headlines = await this.headlines.recent(
        [card.id, card.home.id, card.away.id],
        new Date(now.getTime() - HEADLINE_WINDOW_MS),
      );
    } catch (error) {
      this.log.warn('headlines unreadable: the posts wait for a person', {
        fixture: card.id,
        error: error instanceof Error ? error.message : String(error),
      });
      headlines = null;
    }
    const names = [card.home, card.away]
      .flatMap((t) => [t.name, t.short_name, t.code])
      .concat(card.competition.name, card.competition.short_name, feedNames)
      .filter((n): n is string => n !== null && n !== undefined);
    return sensitivity(headlines, { names });
  }
}
