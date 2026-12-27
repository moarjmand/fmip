import { Inject, Injectable } from '@nestjs/common';
import type {
  SocialAnyPostKind,
  SocialInsightLoss,
  SocialInsightOutcome,
  SocialInsightPostName,
  SocialInsightWaiting,
  SocialInsightWeek,
  SocialNetwork,
  SocialNotReadyReason,
  SocialPostPayload,
  SocialPostState,
} from '@fmip/contracts';
import {
  SOCIAL_AUTOMATION_ACTOR,
  SOCIAL_LOSS_DAYS,
  SOCIAL_NETWORKS,
  SOCIAL_TIME_ZONE,
  SOCIAL_VIDEO_CARD_KIND,
  SOCIAL_VIDEO_FORMATS,
  SOCIAL_VIDEO_KIND_OF,
} from '@fmip/contracts/console';
import type { Pool } from 'pg';
import { PG_POOL } from '../../database/database.module';
import { ConsoleAudit } from '../agents-console/console-audit.service';
import { PostgresSocialDayStore } from './internal/social-day-store';
import { type HeldSlot, lossCause, roomFor } from './internal/social-outcomes';
import { PostgresSocialPostStore } from './internal/social-post-store';
import { NETWORK_REFUSED, londonDay } from './internal/social-rules';
import { SOCIAL_PUBLISHER, type SocialPublisher } from './social-publisher.port';

/** One of our posts that went out, and the provider's reference to it. */
export interface SentPost {
  id: string;
  network: SocialNetwork;
  providerRef: string;
  /** When the job took its slot and sent it: a post settled by hand is published days later. */
  sentAt: Date;
}

/** A published post as its reception is read against it. */
export interface PublishedPost extends SocialInsightPostName {
  body: string;
  /** Its address as the publishing service gave it; the reader checks the host. */
  url: string | null;
  /** When the job sent it (`SentPost.sentAt`): its age and its hour are counted from here. */
  sent_at: Date;
  duration_ms: number | null;
  /** The match's place in the site's competition order when drafted; null after every ranked one. */
  competition_rank: number | null;
}

/** What became of the posts a person approved, and of the stories behind them. */
export interface PostOutcomes {
  outcomes: SocialInsightOutcome[];
  losses: SocialInsightLoss[];
  weeks: SocialInsightWeek[];
  approvals_from: string | null;
  /** The middle time from draft to a person's approval of the posts approved lately. */
  wait: SocialInsightWeek['wait'];
  waiting: SocialInsightWaiting[];
  networks: {
    network: SocialNetwork;
    ready: boolean | null;
    reason: SocialNotReadyReason | null;
    since: string | null;
  }[];
}

interface NamedRow {
  id: string;
  network: SocialNetwork;
  kind: SocialAnyPostKind;
  payload: Partial<SocialPostPayload>;
}

interface ApprovedRow extends NamedRow {
  state: SocialPostState;
  approved_at: Date;
  expires_at: Date;
  updated_at: Date;
  last_error: string | null;
}

interface WeekRow {
  week: string;
  made: number;
  approved: number;
  published: number;
  open: boolean;
  wait_minutes: number | null;
  waited: number;
}

/** A story's kind in SQL: a clip counts as the card it stands in for (`social_post_clip_or_card`). */
const SUBJECT_SQL = `CASE p.kind ${SOCIAL_VIDEO_FORMATS.map(
  (f) =>
    `WHEN '${SOCIAL_VIDEO_KIND_OF[f]}' THEN '${SOCIAL_VIDEO_CARD_KIND[f] ?? 'weekly_model_check'}'`,
).join(' ')} ELSE p.kind END`;

/** The middle wait of posts `p`, each edited from `e` when it was. */
const WAIT_MINUTES_SQL = `percentile_cont(0.5) WITHIN GROUP (
  ORDER BY extract(epoch FROM p.approved_at - coalesce(e.created_at, p.created_at))) / 60`;

/** What a post says and by what, from its kind and its frozen payload. */
function nameOf(row: NamedRow): SocialInsightPostName {
  const format = SOCIAL_VIDEO_FORMATS.find((f) => SOCIAL_VIDEO_KIND_OF[f] === row.kind);
  const subject =
    format === undefined
      ? (row.kind as SocialInsightPostName['subject'])
      : (SOCIAL_VIDEO_CARD_KIND[format] ?? 'weekly_model_check');
  const payload = row.payload;
  const name = {
    id: row.id,
    network: row.network,
    subject,
    medium: format === undefined ? ('card' as const) : ('clip' as const),
  };
  if ('week' in payload && payload.week !== undefined) {
    return { ...name, match: null, week: payload.week.key };
  }
  const card = payload as Partial<Exclude<SocialPostPayload, { kind: 'weekly_model_check' }>>;
  if (!card.fixture_id || !card.home || !card.away || !card.competition || !card.kick_off) {
    return { ...name, match: null, week: null };
  }
  return {
    ...name,
    match: {
      id: card.fixture_id,
      home: card.home.name,
      away: card.away.name,
      competition: card.competition.name,
      kick_off: card.kick_off,
    },
    week: null,
  };
}

const daysBefore = (now: Date, days: number): Date => new Date(now.getTime() - days * 86_400_000);

/**
 * What became of the posts, read-only, for the module that looks back on them
 * (T-2331, T-2332, D-600, D-601: `social-insights`). The tables stay this
 * module's; nothing here writes, and nothing here is used by the job that
 * publishes.
 */
@Injectable()
export class SocialLedger {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly posts: PostgresSocialPostStore,
    private readonly days: PostgresSocialDayStore,
    private readonly audit: ConsoleAudit,
    @Inject(SOCIAL_PUBLISHER) private readonly publisher: SocialPublisher,
  ) {}

  /** The posts published from a time on, newest first. */
  async sent(since: Date): Promise<SentPost[]> {
    const { rows } = await this.pool.query<SentPost>(
      `SELECT id, network, provider_ref AS "providerRef", claimed_at AS "sentAt"
         FROM social_post
        WHERE state = 'published' AND published_at >= $1
        ORDER BY published_at DESC`,
      [since.toISOString()],
    );
    return rows;
  }

  /** When the publishing service's key was last entered; null without one. Never the key. */
  async keySetAt(): Promise<Date | null> {
    return (await this.posts.credentialRecord(this.publisher.provider))?.set_at ?? null;
  }

  /** The posts published from a time on, with what they said and where they are, newest first. */
  async published(since: Date): Promise<PublishedPost[]> {
    const { rows } = await this.pool.query<
      NamedRow &
        Pick<PublishedPost, 'body' | 'url' | 'sent_at' | 'duration_ms' | 'competition_rank'>
    >(
      `SELECT p.id, p.network, p.kind, p.payload, p.body, p.claimed_at AS sent_at, l.provider_url AS url,
              v.duration_ms,
              CASE WHEN jsonb_typeof(p.inputs->'competition_rank') = 'number'
                   THEN (p.inputs->>'competition_rank')::int END AS competition_rank
         FROM social_post p
         LEFT JOIN social_post_lookup l ON l.post_id = p.id
         LEFT JOIN social_video v ON v.id = p.video_id
        WHERE p.state = 'published' AND p.claimed_at >= $1
        ORDER BY p.claimed_at DESC, p.id`,
      [since.toISOString()],
    );
    return rows.map((row) => ({
      ...nameOf(row),
      body: row.body,
      url: row.url,
      sent_at: row.sent_at,
      duration_ms: row.duration_ms,
      competition_rank: row.competition_rank,
    }));
  }

  /**
   * What became of the posts approved in the last `SOCIAL_LOSS_DAYS`, the
   * stories of the last weeks, and what waits for a publishing time.
   */
  async outcomes(now: Date, weeks: number): Promise<PostOutcomes> {
    const since = daysBefore(now, SOCIAL_LOSS_DAYS);
    const [approved, held, limits, limitFrom, states, refused, stories, wait, approvals] =
      await Promise.all([
        this.approvedSince(since),
        this.heldFrom(since),
        this.days.limits(),
        this.limitFrom(),
        this.days.networkStates(),
        this.audit.targetsOf('social.finish', NETWORK_REFUSED, since),
        this.storyWeeks(now, weeks),
        this.waitSince(since),
        this.pool.query<{ first: Date | null }>(
          `SELECT min(approved_at) AS first FROM social_post WHERE approved_at IS NOT NULL`,
        ),
      ]);

    const losses: SocialInsightLoss[] = [];
    const outcomes: SocialInsightOutcome[] = [];
    const waiting: SocialInsightWaiting[] = [];
    for (const network of SOCIAL_NETWORKS) {
      const rows = approved.filter((r) => r.network === network);
      const heldHere = held.filter((h) => h.network === network);
      const limit = limits.find((l) => l.network === network)!;
      const state = states.get(network);
      const outcome: SocialInsightOutcome = {
        network,
        approved: rows.length,
        published: 0,
        open: 0,
        withdrawn: 0,
        lost: {},
      };
      const ends: Date[] = [];
      for (const row of rows) {
        if (row.state === 'published') outcome.published += 1;
        else if (row.state === 'rejected') outcome.withdrawn += 1;
        else if (row.state === 'expired' || row.state === 'superseded') {
          const cause = lossCause(
            {
              state: row.state,
              approved_at: row.approved_at,
              expires_at: row.expires_at,
              last_error: row.last_error,
              network_refused: refused.has(row.id),
            },
            {
              held: heldHere,
              limit: {
                posts: limit.limit,
                since: limit.changed_at === null ? (limitFrom ?? now) : new Date(limit.changed_at),
              },
              down_since: state === undefined || state.reason === null ? null : state.since,
            },
          );
          outcome.lost[cause] = (outcome.lost[cause] ?? 0) + 1;
          const ended = row.updated_at < row.expires_at ? row.updated_at : row.expires_at;
          losses.push({
            ...nameOf(row),
            approved_at: row.approved_at.toISOString(),
            ended_at: ended.toISOString(),
            cause,
          });
        } else {
          outcome.open += 1;
          // One being sent, or with no answer yet, holds its slot already.
          const mayGo = row.state === 'approved' || row.state === 'refused';
          if (mayGo && row.expires_at > now) ends.push(row.expires_at);
        }
      }
      outcomes.push(outcome);
      if (ends.length > 0) {
        waiting.push({
          network,
          posts: ends.length,
          room: roomFor(ends, now, heldHere, limit.limit),
          first_ends_at: new Date(Math.min(...ends.map((e) => e.getTime()))).toISOString(),
        });
      }
    }
    losses.sort((a, b) => b.ended_at.localeCompare(a.ended_at) || a.id.localeCompare(b.id));
    return {
      outcomes,
      losses,
      wait,
      weeks: stories,
      approvals_from: approvals.rows[0]?.first?.toISOString() ?? null,
      waiting,
      networks: SOCIAL_NETWORKS.map((network) => {
        const state = states.get(network);
        return {
          network,
          ready: state === undefined ? null : state.reason === null,
          reason: state?.reason ?? null,
          since: state?.since.toISOString() ?? null,
        };
      }),
    };
  }

  /** From draft to a person's approval; an edited caption waited since its first draft. */
  private async waitSince(since: Date): Promise<SocialInsightWeek['wait']> {
    const { rows } = await this.pool.query<{ minutes: number | null; posts: number }>(
      `SELECT ${WAIT_MINUTES_SQL}::float8 AS minutes, count(*)::int AS posts
         FROM social_post p LEFT JOIN social_post e ON e.id = p.edited_from
        WHERE p.approved_at >= $1 AND p.approved_by_name <> $2`,
      [since.toISOString(), SOCIAL_AUTOMATION_ACTOR],
    );
    const { minutes, posts } = rows[0]!;
    return minutes === null ? null : { minutes: Math.round(minutes), posts };
  }

  private async approvedSince(since: Date): Promise<ApprovedRow[]> {
    const { rows } = await this.pool.query<ApprovedRow>(
      `SELECT id, network, kind, payload, state, approved_at, expires_at, updated_at, last_error
         FROM social_post WHERE approved_at >= $1`,
      [since.toISOString()],
    );
    return rows;
  }

  /** The slots held from a time's London day on. */
  private async heldFrom(since: Date): Promise<(HeldSlot & { network: SocialNetwork })[]> {
    const { rows } = await this.pool.query<HeldSlot & { network: SocialNetwork }>(
      `SELECT network, post_day::text AS post_day, slot, claimed_at AS taken_at
         FROM social_post WHERE slot IS NOT NULL AND post_day >= $1::date`,
      [londonDay(since)],
    );
    return rows;
  }

  /** When a day first had a limit below its five slots: the first day frozen with one (T-2276). */
  private async limitFrom(): Promise<Date | null> {
    const { rows } = await this.pool.query<{ first: Date | null }>(
      `SELECT min(frozen_at) AS first FROM social_day_match`,
    );
    return rows[0]?.first ?? null;
  }

  /**
   * The stories of the last London weeks by when each was first drafted. A
   * story is one match (or week) and one thing said of it, on any network, by
   * card or clip, however often it was drafted again.
   */
  private async storyWeeks(now: Date, weeks: number): Promise<SocialInsightWeek[]> {
    const { rows } = await this.pool.query<WeekRow>(
      `WITH story AS (
         SELECT coalesce(p.fixture_id::text, p.subject_key) AS about, ${SUBJECT_SQL} AS says,
                min(p.created_at) AS first,
                bool_or(p.approved_at IS NOT NULL) AS approved,
                bool_or(p.state = 'published') AS published,
                bool_or(p.state NOT IN ('published', 'rejected', 'expired', 'superseded')) AS open
           FROM social_post p GROUP BY 1, 2
       ), told AS (
         SELECT date_trunc('week', first AT TIME ZONE $2)::date AS week, * FROM story
       ), wait AS (
         SELECT date_trunc('week', p.created_at AT TIME ZONE $2)::date AS week,
                ${WAIT_MINUTES_SQL} AS minutes, count(*)::int AS posts
           FROM social_post p LEFT JOIN social_post e ON e.id = p.edited_from
          WHERE p.approved_at IS NOT NULL AND p.approved_by_name <> $4 GROUP BY 1
       )
       SELECT to_char(w.week, 'YYYY-MM-DD') AS week,
              count(t.about)::int AS made,
              (count(*) FILTER (WHERE t.approved))::int AS approved,
              (count(*) FILTER (WHERE t.published))::int AS published,
              coalesce(bool_or(t.open), false) AS open,
              max(wait.minutes)::float8 AS wait_minutes, coalesce(max(wait.posts), 0) AS waited
         FROM (SELECT (date_trunc('week', $1::timestamptz AT TIME ZONE $2) - make_interval(weeks => n))::date
                      AS week FROM generate_series(0, $3::int - 1) n) w
         LEFT JOIN told t ON t.week = w.week
         LEFT JOIN wait ON wait.week = w.week
        GROUP BY w.week ORDER BY w.week DESC`,
      [now.toISOString(), SOCIAL_TIME_ZONE, weeks, SOCIAL_AUTOMATION_ACTOR],
    );
    return rows.map((r) => ({
      from: r.week,
      open: r.open,
      stories: { made: r.made, approved: r.approved, published: r.published },
      wait:
        r.wait_minutes === null ? null : { minutes: Math.round(r.wait_minutes), posts: r.waited },
    }));
  }
}
