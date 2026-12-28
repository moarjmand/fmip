import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';

/**
 * The SQL for notifications (T-270, T-271). All of it, and nothing else.
 *
 * The block is not here. `notification_block_guard` refuses a notification
 * whose source the recipient blocked (`PL003`), and this file writes the row and
 * lets it — a check in front of the INSERT would be a second copy of a safety
 * rule, and the copy that is wrong is always the one somebody reads.
 */

export interface NotificationRow {
  id: string;
  kind: string;
  subject_type: string;
  subject_id: string;
  subject_label: string | null;
  /** The subject's own words where it has them (a campaign's title, a match alert's line); null elsewhere. */
  headline: string | null;
  source: string | null;
  created_at: Date;
  read_at: Date | null;
  held_reason: string | null;
}

export interface MuteRow {
  scope: 'team' | 'competition' | 'category';
  target: string;
  label: string | null;
  created_at: Date;
}

/** One notification due to leave the building (T-330): past its hold, recent, and not yet claimed by a carrier. */
export interface DueNotification {
  id: string;
  user_id: string;
  kind: string;
  subject_type: string;
  subject_id: string;
  /** The handle the route needs, resolved as the inbox resolves it; null when the subject no longer resolves. */
  subject_label: string | null;
  /** Who caused it, by username; null for a sourceless kind. */
  source: string | null;
  /** The subject's own words where it has them (a campaign's title, a match alert's line); null elsewhere. */
  headline: string | null;
  /** The member's address, for the e-mail channel. */
  email: string;
  /** The member's language, for the route an e-mail or a push opens. */
  locale: string;
}

/** What each channel did with one notification, as `notification_delivery` records it. */
export interface DeliveryRecord {
  email: 'absent' | 'sent' | 'failed' | 'skipped';
  push: 'absent' | 'sent' | 'failed' | 'skipped';
}

/** One carried notification and its outcome, as a page records them (T-901). */
export interface CarriedRecord {
  id: string;
  outcome: DeliveryRecord;
}

/** One channel's outcomes over several notifications (T-802). */
export interface ChannelTally {
  sent: number;
  failed: number;
  skipped: number;
  absent: number;
  /** Written and not carried: no claim yet, or no channel to claim for. */
  pending: number;
}

/** Where the notifications about one subject went (T-802). */
export interface SubjectOutcomes {
  written: number;
  push: ChannelTally;
  email: ChannelTally;
}

export interface NewNotification {
  userId: string;
  kind: string;
  subjectType: string;
  subjectId: string;
  /** When it may be shown. Omitted means now (T-273). */
  deliverAfter?: string | null;
  /** Why it is waiting, when it is. */
  heldReason?: string | null;
  /** The member who caused it, when there is one. */
  sourceId?: string | null;
  /** What the emitter considers "the same notification". Omit when there is nothing to say. */
  dedupeKey?: string | null;
}

/**
 * A system alert's line (T-802): what changed, in the watchdog's own words,
 * read from the event itself so the inbox, the e-mail and the push say the
 * same thing. English, like the condition keys and notes it is made of: the
 * reader is an operator, and the note is the one the log carries.
 */
const WATCHDOG_HEADLINE = `CASE subject_alert.kind
  WHEN 'raised' THEN 'System alert: ' || subject_alert.condition || ' is ' || subject_alert.to_level
  WHEN 'recovered' THEN 'Recovered: ' || subject_alert.condition || ' is ok again'
END || coalesce(' (' || subject_alert.note || ')', '')`;

/**
 * A newly eligible member's line (T-833): who, by username, so an
 * administrator knows whom the queue is waiting on. Null when the account no
 * longer resolves, and then the kind's sentence stands.
 */
const ELIGIBLE_HEADLINE = `CASE WHEN n.kind = 'contributor_eligible'
  THEN subject_member.username || ' now meets the contributor requirements and is waiting for review.'
  WHEN n.kind = 'contributor_below_threshold'
  THEN subject_member.username || ' has stayed below the contributor threshold and is flagged for review. Nothing was paused.'
END`;

/**
 * A breaking alert's line (T-1005, D-125): "Breaking: " and the note of the
 * editor's mark it was raised by -- the newest mark made before the
 * notification -- read from the mark rather than copied, like every other
 * headline here. Null when the mark is gone with its story.
 */
const BREAKING_HEADLINE = `CASE WHEN n.kind = 'breaking_news' AND n.subject_id ~ '^[0-9a-f-]{36}$' THEN
  (SELECT 'Breaking: ' || b.note FROM story_breaking b
    WHERE b.story_id = CASE WHEN n.subject_id ~ '^[0-9a-f-]{36}$' THEN n.subject_id::uuid END
      AND b.marked_at <= n.created_at
    ORDER BY b.marked_at DESC LIMIT 1)
END`;

/**
 * A transfer or availability alert's line (T-1032, D-166): "Transfer: " or
 * "Availability: " and the headline of the story's promoted original, in the
 * language its publisher writes in, newest version -- read at render rather
 * than copied, so a corrected headline shows corrected. Null when the story
 * is gone, and the kind's fallback text is shown instead. The report is the
 * one the member is shown in the language they chose (D-178), so a source
 * shown only to readers of its language never lends another reader its words.
 */
const STORY_TYPE_HEADLINE = `CASE WHEN n.kind IN ('transfer_news', 'availability_news')
                                  AND n.subject_id ~ '^[0-9a-f-]{36}$' THEN
  (SELECT CASE n.kind WHEN 'transfer_news' THEN 'Transfer: ' ELSE 'Availability: ' END || v.headline
     FROM story st
     JOIN article a ON a.id = story_shown_article(
            st.id, st.promoted_article_id,
            (SELECT preferred_language FROM user_account WHERE id = n.user_id))
     JOIN news_source src ON src.id = a.source_id
     JOIN article_version v ON v.article_id = a.id AND v.language = src.language
                           AND v.origin = 'publisher'
    WHERE st.id = CASE WHEN n.subject_id ~ '^[0-9a-f-]{36}$' THEN n.subject_id::uuid END
    ORDER BY v.version_number DESC LIMIT 1)
END`;

@Injectable()
export class PostgresNotificationsStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Write one, unless it is a duplicate.
   *
   * `ON CONFLICT DO NOTHING` rather than a lookup first: two events racing would
   * both pass a lookup and only one should write, and the partial unique index
   * on `dedupe_key` is what decides. Returns `false` when nothing was written,
   * so a caller can tell "already sent" from "sent" without asking again.
   */
  async write(entry: NewNotification): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `INSERT INTO notification
         (user_id, kind, subject_type, subject_id, source_id, dedupe_key, deliver_after, held_reason)
       VALUES ($1, $2, $3, $4, $5, $6, coalesce($7::timestamptz, now()), $8)
       ON CONFLICT DO NOTHING`,
      [
        entry.userId,
        entry.kind,
        entry.subjectType,
        entry.subjectId,
        entry.sourceId ?? null,
        entry.dedupeKey ?? null,
        entry.deliverAfter ?? null,
        entry.heldReason ?? null,
      ],
    );
    return rowCount === 1;
  }

  /**
   * One notification to each of many members, in one statement (T-835): an
   * `INSERT ... SELECT` over the audience with every rule `emit` applies one
   * member at a time, as conditions of the SELECT:
   *
   * - **the switch:** the member's own row for the kind, else the default;
   * - **the category mute;**
   * - **the team and competition mutes,** asked of `notification_muted_for`,
   *   the one copy of that rule;
   * - **quiet hours delay, never drop:** `deliver_after` is when the
   *   member's window ends (`quiet_hours_end`), the reason says so;
   * - **once:** the dedupe key's unique index, `ON CONFLICT DO NOTHING`;
   * - **people only (D-610):** the database takes a robot's row back without a
   *   word, and this answer would still name it as written.
   *
   * Sourceless only, and the caller refuses a kind with an hourly cap (both
   * are `emit`'s): the block guard can refuse only a row with a source, and
   * one refusal would abort the whole statement. Returns who was written,
   * and whether each may leave now or waits for their quiet hours.
   */
  async writeForAudience(entry: {
    userIds: string[];
    kind: string;
    category: string;
    wantedByDefault: boolean;
    subjectType: string;
    subjectId: string;
    dedupeKey: string | null;
    /** False for a kind quiet hours never hold (`QUIET_HOURS_EXEMPT`). */
    quietHoursHold: boolean;
  }): Promise<{ userId: string; now: boolean }[]> {
    if (entry.userIds.length === 0) return [];
    const { rows } = await this.pool.query<{ user_id: string; now: boolean }>(
      `WITH audience AS (
         SELECT DISTINCT a.user_id,
                CASE WHEN $8::boolean THEN quiet_hours_end(a.user_id, now()) END AS quiet_until
           FROM unnest($1::uuid[]) AS a (user_id)
           JOIN person_account u ON u.id = a.user_id
          WHERE coalesce((SELECT p.in_product FROM notification_preference p
                           WHERE p.user_id = a.user_id AND p.kind = $2), $4::boolean)
            AND NOT EXISTS (SELECT 1 FROM notification_mute m
                             WHERE m.user_id = a.user_id AND m.scope = 'category' AND m.target = $3)
            AND notification_muted_for(a.user_id, $5, $6) IS NULL
       )
       INSERT INTO notification
         (user_id, kind, subject_type, subject_id, dedupe_key, deliver_after, held_reason)
       SELECT user_id, $2, $5, $6, $7, coalesce(quiet_until, now()),
              CASE WHEN quiet_until IS NOT NULL THEN 'your quiet hours' END
         FROM audience
       ON CONFLICT DO NOTHING
       RETURNING user_id, deliver_after <= now() AS now`,
      [
        entry.userIds,
        entry.kind,
        entry.category,
        entry.wantedByDefault,
        entry.subjectType,
        entry.subjectId,
        entry.dedupeKey,
        entry.quietHoursHold,
      ],
    );
    return rows.map((row) => ({ userId: row.user_id, now: row.now }));
  }

  /**
   * Which kinds this member has turned off.
   *
   * Only the departures, because that is all the table holds (T-270). The
   * defaults are overlaid in the service, where `NOTIFICATION_DEFAULTS` lives.
   */
  async mutedKinds(userId: string): Promise<Set<string>> {
    const { rows } = await this.pool.query<{ kind: string }>(
      `SELECT kind FROM notification_preference WHERE user_id = $1 AND in_product = false`,
      [userId],
    );
    return new Set(rows.map((row) => row.kind));
  }

  /** The member's own choice for one kind, or null when they never made one (the default applies). */
  async preference(userId: string, kind: string): Promise<boolean | null> {
    const { rows } = await this.pool.query<{ in_product: boolean }>(
      `SELECT in_product FROM notification_preference WHERE user_id = $1 AND kind = $2`,
      [userId, kind],
    );
    return rows[0]?.in_product ?? null;
  }

  // --- mutes (T-331) ----------------------------------------------------

  /** The categories the member silenced as one. */
  async mutedCategories(userId: string): Promise<Set<string>> {
    const { rows } = await this.pool.query<{ target: string }>(
      `SELECT target FROM notification_mute WHERE user_id = $1 AND scope = 'category'`,
      [userId],
    );
    return new Set(rows.map((row) => row.target));
  }

  /**
   * The scope that silences what a notification is about -- `team` or
   * `competition` -- or null. Asked of the database, which knows which match
   * a subject points at; a friend request is about nobody's team and passes.
   */
  async mutedFor(userId: string, subjectType: string, subjectId: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ scope: string | null }>(
      `SELECT notification_muted_for($1, $2, $3) AS scope`,
      [userId, subjectType, subjectId],
    );
    return rows[0]?.scope ?? null;
  }

  /** Every mute, with the team's or competition's name for the page. */
  async mutes(userId: string): Promise<MuteRow[]> {
    const { rows } = await this.pool.query<MuteRow>(
      `SELECT m.scope, m.target, m.created_at,
              CASE m.scope
                WHEN 'team' THEN (SELECT name FROM team WHERE id = m.target::uuid)
                WHEN 'competition' THEN (SELECT name FROM competition WHERE id = m.target::uuid)
              END AS label
         FROM notification_mute m
        WHERE m.user_id = $1
        ORDER BY m.scope, label NULLS LAST, m.target`,
      [userId],
    );
    return rows;
  }

  /** Silences a target; `unknown` when it is not a team, competition or category. */
  async mute(userId: string, scope: string, target: string): Promise<'muted' | 'unknown'> {
    try {
      await this.pool.query(
        `INSERT INTO notification_mute (user_id, scope, target) VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [userId, scope, target],
      );
      return 'muted';
    } catch (error: unknown) {
      const code = (error as { code?: string }).code;
      // foreign_key_violation from the trigger, check_violation from the shape,
      // invalid_text_representation should a cast ever run first.
      if (code === '23503' || code === '23514' || code === '22P02') return 'unknown';
      throw error;
    }
  }

  async unmute(userId: string, scope: string, target: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `DELETE FROM notification_mute WHERE user_id = $1 AND scope = $2 AND target = $3`,
      [userId, scope, target],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * When this member's quiet window ends, or null when it is not quiet (T-273).
   *
   * Asked of the database rather than computed here, because the window is in
   * the member's own timezone and the wrap-around is the kind of three lines
   * that is wrong the second time somebody writes it.
   */
  async quietUntil(userId: string): Promise<Date | null> {
    const { rows } = await this.pool.query<{ ends: Date | null }>(
      `SELECT quiet_hours_end($1, now()) AS ends`,
      [userId],
    );
    return rows[0]?.ends ?? null;
  }

  /**
   * How many of one kind this member has been sent since the hour began, and
   * the newest of them.
   *
   * The same fixed window `rate_limit` uses (T-213), and the same cost stated
   * the same way: somebody who fills their allowance at the end of one hour and
   * again at the start of the next gets twice the ceiling across that boundary.
   * A sliding window needs every event kept; this needs one count.
   *
   * `at` names the hour; null is the database's `now()` (T-2055).
   */
  async sentThisHour(
    userId: string,
    kind: string,
    at: Date | null = null,
  ): Promise<{ count: number; newest: string | null }> {
    const { rows } = await this.pool.query<{ count: string; newest: string | null }>(
      `SELECT count(*)::text AS count,
              (SELECT id FROM notification
                WHERE user_id = $1 AND kind = $2 AND created_at >= date_trunc('hour', COALESCE($3::timestamptz, now()))
                ORDER BY created_at DESC LIMIT 1) AS newest
         FROM notification
        WHERE user_id = $1 AND kind = $2 AND created_at >= date_trunc('hour', COALESCE($3::timestamptz, now()))`,
      [userId, kind, at],
    );
    return { count: Number(rows[0]?.count ?? '0'), newest: rows[0]?.newest ?? null };
  }

  /**
   * Count one more as held behind an existing notification, and say so.
   *
   * The alternative was a row per suppressed event, which is the flood again
   * with a note attached. One row saying "and fourteen more" is what a member
   * can actually read.
   *
   * The count is incremented in SQL rather than read and written back: two
   * suppressions racing would otherwise both read the same number and one of
   * them would be lost, which is the failure this counter exists to prevent.
   */
  async noteHeldBehind(notificationId: string): Promise<void> {
    await this.pool.query(
      `UPDATE notification
          SET held_count = held_count + 1,
              held_reason = (held_count + 1)::text || ' more like this were held back this hour'
        WHERE id = $1`,
      [notificationId],
    );
  }

  /** Which kinds this member has an opinion about at all, either way. */
  async chosenKinds(userId: string): Promise<Set<string>> {
    const { rows } = await this.pool.query<{ kind: string }>(
      `SELECT kind FROM notification_preference WHERE user_id = $1`,
      [userId],
    );
    return new Set(rows.map((row) => row.kind));
  }

  /** Set or change one. Idempotent: the end state is what was asked for. */
  async setPreference(userId: string, kind: string, inProduct: boolean): Promise<void> {
    await this.pool.query(
      `INSERT INTO notification_preference (user_id, kind, in_product)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, kind) DO UPDATE SET in_product = EXCLUDED.in_product`,
      [userId, kind, inProduct],
    );
  }

  /** The member's quiet window, as they set it, or null. */
  async quietHours(userId: string): Promise<{ starts_at: string; ends_at: string } | null> {
    const { rows } = await this.pool.query<{ starts_at: string; ends_at: string }>(
      // `to_char` rather than the raw `time`, which pg renders as `23:00:00`.
      // The contract says `HH:MM` and the seconds were never asked for.
      `SELECT to_char(starts_at, 'HH24:MI') AS starts_at, to_char(ends_at, 'HH24:MI') AS ends_at
         FROM quiet_hours WHERE user_id = $1`,
      [userId],
    );
    return rows[0] ?? null;
  }

  async setQuietHours(userId: string, starts: string, ends: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO quiet_hours (user_id, starts_at, ends_at)
       VALUES ($1, $2::time, $3::time)
       ON CONFLICT (user_id) DO UPDATE SET starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at`,
      [userId, starts, ends],
    );
  }

  async clearQuietHours(userId: string): Promise<void> {
    await this.pool.query(`DELETE FROM quiet_hours WHERE user_id = $1`, [userId]);
  }

  /** One member's inbox, newest first, only what is deliverable now (T-272). */
  async inbox(userId: string, limit: number): Promise<NotificationRow[]> {
    const { rows } = await this.pool.query<NotificationRow>(
      // The handle the client routes by, resolved here because only the
      // database can (T-272). A member is reached at `/u/{username}` and a group
      // at `/groups/{slug}`, while `subject_id` is the canonical UUID (rule 1) --
      // so the pair alone cannot open two of the four things the criterion
      // names. Left null when the subject no longer resolves, and a client
      // without a label renders no link rather than a broken one.
      `SELECT n.id,
              n.kind,
              n.subject_type,
              n.subject_id,
              CASE n.subject_type
                WHEN 'member' THEN subject_member.username
                WHEN 'group' THEN subject_group.slug
                WHEN 'campaign' THEN subject_campaign.path
                ELSE NULL
              END AS subject_label,
              coalesce(subject_campaign.title, ${WATCHDOG_HEADLINE}, subject_match_alert.line,
                       ${ELIGIBLE_HEADLINE}, ${BREAKING_HEADLINE},
                       ${STORY_TYPE_HEADLINE}) AS headline,
              source.username AS source,
              n.created_at,
              n.read_at,
              n.held_reason
         FROM notification n
         LEFT JOIN user_account source ON source.id = n.source_id
         -- Joined on a cast rather than a foreign key, because the subject is
         -- one of several tables chosen by its type (T-270), and a subject_id
         -- that is not a uuid must not fail the whole query.
         LEFT JOIN user_account subject_member
                ON n.subject_type = 'member'
               AND n.subject_id ~ '^[0-9a-f-]{36}$'
               AND subject_member.id = CASE WHEN n.subject_id ~ '^[0-9a-f-]{36}$' THEN n.subject_id::uuid END
         LEFT JOIN user_group subject_group
                ON n.subject_type = 'group'
               AND n.subject_id ~ '^[0-9a-f-]{36}$'
               AND subject_group.id = CASE WHEN n.subject_id ~ '^[0-9a-f-]{36}$' THEN n.subject_id::uuid END
         LEFT JOIN campaign subject_campaign
                ON n.subject_type = 'campaign'
               AND n.subject_id ~ '^[0-9a-f-]{36}$'
               AND subject_campaign.id = CASE WHEN n.subject_id ~ '^[0-9a-f-]{36}$' THEN n.subject_id::uuid END
         LEFT JOIN watchdog_event subject_alert
                ON n.subject_type = 'watchdog_event'
               AND n.subject_id ~ '^[0-9]{1,18}$'
               AND subject_alert.id = CASE WHEN n.subject_id ~ '^[0-9]{1,18}$' THEN n.subject_id::bigint END
         -- A match alert's line (T-830), through the key it was deduplicated on.
         LEFT JOIN match_alert subject_match_alert
                ON n.subject_type = 'fixture'
               AND subject_match_alert.event_key = n.dedupe_key
        WHERE n.user_id = $1 AND n.deliver_after <= now()
        ORDER BY n.created_at DESC
        LIMIT $2`,
      [userId, limit],
    );
    return rows;
  }

  /** How many are unread across the whole inbox, not just a page. */
  async unreadCount(userId: string): Promise<number> {
    const { rows } = await this.pool.query<{ unread: string }>(
      `SELECT count(*)::text AS unread
         FROM notification
        WHERE user_id = $1 AND read_at IS NULL AND deliver_after <= now()`,
      [userId],
    );
    return Number(rows[0]?.unread ?? '0');
  }

  /** Mark everything deliverable as read. Returns how many changed. */
  async readAll(userId: string): Promise<number> {
    const { rowCount } = await this.pool.query(
      `UPDATE notification SET read_at = now()
        WHERE user_id = $1 AND read_at IS NULL AND deliver_after <= now()`,
      [userId],
    );
    return rowCount ?? 0;
  }

  /** Mark one as read. `false` when it is not theirs, which is also 404 above. */
  async read(notificationId: string, userId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE notification SET read_at = now()
        WHERE id = $1 AND user_id = $2 AND read_at IS NULL`,
      [notificationId, userId],
    );
    return rowCount === 1;
  }

  // --- carrying outward (T-330, T-432) ------------------------------------

  /**
   * Claims a page of the notifications that may leave the building now, in
   * one statement (T-901, D-106), and returns the page with what this carrier
   * won.
   *
   * **Due** is: past their hold (quiet hours delay, and this respects the
   * delay), **created within the last day**, and with no delivery claim yet.
   * The day is the difference between a channel arriving and a flood: the
   * first carrier after a provider is configured must not send a member
   * everything they were told last month. Oldest first, a page at a time, with
   * the label and the source resolved as the inbox resolves them, because the
   * route and the sentence need them.
   *
   * **Scoped to members, a page is whole members** (T-836): ordered by member
   * first, so a member's batch is cut by a page boundary at most once per
   * page rather than wherever their rows fall in time -- a burst to thousands
   * of members is one push each, not two or three.
   *
   * **The claim is the same row it always was**, `notification_delivery`'s
   * key, written for the whole page before anything is sent. A second carrier
   * that read the same page waits on those keys and wins none of them, so a
   * notification still leaves at most once. `due` is the page's size, so a
   * drain can tell a short page (nothing left) from a page someone else held.
   */
  async claimDue(
    limit = 100,
    userIds: string[] | null = null,
  ): Promise<{ due: number; claimed: DueNotification[] }> {
    // **The plan is pinned** (T-901, D-106). A burst is planned on
    // statistics that have not seen it: autovacuum has not analysed the
    // thousands of rows written a second ago, so the planner expects a few
    // dozen candidates and a small claim table, and chose a nested loop that
    // scanned the whole claim table once per candidate -- 3 to 12 seconds a
    // page at a kick-off of 38,000, most of the kick-off's minute. So "no
    // claim yet" is a probe of the claim's key per candidate (a scalar
    // subquery, never flattened into a join), and within this one
    // transaction sequential scans are priced out, so the probe is always
    // the primary key's index and the candidates come from `notification`'s
    // indexes. The page carries the columns the rest of the statement reads,
    // so nothing joins `notification` back to it.
    const client = await this.pool.connect();
    let rows: (DueNotification & { claimed: boolean })[];
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL enable_seqscan = off');
      ({ rows } = await client.query<DueNotification & { claimed: boolean }>(
        `WITH page AS (
         SELECT n.id, n.user_id, n.kind, n.subject_type, n.subject_id, n.source_id,
                n.dedupe_key, n.deliver_after, n.created_at
           FROM notification n
          WHERE n.deliver_after <= now()
            AND n.created_at >= now() - interval '1 day'
            AND (SELECT 1 FROM notification_delivery d WHERE d.notification_id = n.id) IS NULL
            AND ($2::uuid[] IS NULL OR n.user_id = ANY($2::uuid[]))
          ORDER BY CASE WHEN $2::uuid[] IS NULL THEN NULL ELSE n.user_id END, n.deliver_after, n.created_at
          LIMIT $1
       ),
       won AS (
         INSERT INTO notification_delivery (notification_id)
         SELECT id FROM page
         ON CONFLICT DO NOTHING
         RETURNING notification_id
       )
       SELECT n.id,
              (won.notification_id IS NOT NULL) AS claimed,
              n.user_id,
              n.kind,
              n.subject_type,
              n.subject_id,
              CASE n.subject_type
                WHEN 'member' THEN subject_member.username
                WHEN 'group' THEN subject_group.slug
                WHEN 'campaign' THEN subject_campaign.path
                ELSE NULL
              END AS subject_label,
              coalesce(subject_campaign.title, ${WATCHDOG_HEADLINE}, subject_match_alert.line,
                       ${ELIGIBLE_HEADLINE}, ${BREAKING_HEADLINE},
                       ${STORY_TYPE_HEADLINE}) AS headline,
              source.username AS source,
              u.email,
              -- A held language (T-1163, D-155) is not offered, so its links
              -- are made in the default one instead.
              CASE WHEN EXISTS (SELECT 1 FROM locale_hold lh
                                 WHERE lh.locale = u.preferred_language
                                   AND lh.released_at IS NULL)
                   THEN 'en' ELSE u.preferred_language END AS locale
         FROM page n
         LEFT JOIN won ON won.notification_id = n.id
         JOIN user_account u ON u.id = n.user_id
         LEFT JOIN user_account source ON source.id = n.source_id
         LEFT JOIN user_account subject_member
                ON n.subject_type = 'member'
               AND n.subject_id ~ '^[0-9a-f-]{36}$'
               AND subject_member.id = CASE WHEN n.subject_id ~ '^[0-9a-f-]{36}$' THEN n.subject_id::uuid END
         LEFT JOIN user_group subject_group
                ON n.subject_type = 'group'
               AND n.subject_id ~ '^[0-9a-f-]{36}$'
               AND subject_group.id = CASE WHEN n.subject_id ~ '^[0-9a-f-]{36}$' THEN n.subject_id::uuid END
         LEFT JOIN campaign subject_campaign
                ON n.subject_type = 'campaign'
               AND n.subject_id ~ '^[0-9a-f-]{36}$'
               AND subject_campaign.id = CASE WHEN n.subject_id ~ '^[0-9a-f-]{36}$' THEN n.subject_id::uuid END
         LEFT JOIN watchdog_event subject_alert
                ON n.subject_type = 'watchdog_event'
               AND n.subject_id ~ '^[0-9]{1,18}$'
               AND subject_alert.id = CASE WHEN n.subject_id ~ '^[0-9]{1,18}$' THEN n.subject_id::bigint END
         -- A match alert's line (T-830), through the key it was deduplicated on.
         LEFT JOIN match_alert subject_match_alert
                ON n.subject_type = 'fixture'
               AND subject_match_alert.event_key = n.dedupe_key
        ORDER BY CASE WHEN $2::uuid[] IS NULL THEN NULL ELSE n.user_id END, n.deliver_after, n.created_at`,
        [limit, userIds],
      ));
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    return {
      due: rows.length,
      claimed: rows.filter((row) => row.claimed).map(({ claimed: _claimed, ...due }) => due),
    };
  }

  /**
   * Where the notifications of one kind about each subject went (T-802): how
   * many were written, and per channel how many were sent, failed, skipped
   * (no device), absent (no channel), or not carried yet. Subjects with no
   * notification are absent from the map.
   */
  async outcomesFor(kind: string, subjectIds: string[]): Promise<Map<string, SubjectOutcomes>> {
    if (subjectIds.length === 0) return new Map();
    const { rows } = await this.pool.query<Record<string, string>>(
      `SELECT n.subject_id,
              count(*)::text AS written,
              count(*) FILTER (WHERE d.carried_at IS NULL)::text AS pending,
              count(*) FILTER (WHERE d.push = 'sent')::text AS push_sent,
              count(*) FILTER (WHERE d.push = 'failed')::text AS push_failed,
              count(*) FILTER (WHERE d.push = 'skipped')::text AS push_skipped,
              count(*) FILTER (WHERE d.push = 'absent')::text AS push_absent,
              count(*) FILTER (WHERE d.email = 'sent')::text AS email_sent,
              count(*) FILTER (WHERE d.email = 'failed')::text AS email_failed,
              count(*) FILTER (WHERE d.email = 'skipped')::text AS email_skipped,
              count(*) FILTER (WHERE d.email = 'absent')::text AS email_absent
         FROM notification n
         LEFT JOIN notification_delivery d ON d.notification_id = n.id
        WHERE n.kind = $1 AND n.subject_id = ANY($2::text[])
        GROUP BY n.subject_id`,
      [kind, subjectIds],
    );
    const n = (value: string | undefined): number => Number(value ?? '0');
    return new Map(
      rows.map((row) => [
        row.subject_id ?? '',
        {
          written: n(row.written),
          push: {
            sent: n(row.push_sent),
            failed: n(row.push_failed),
            skipped: n(row.push_skipped),
            absent: n(row.push_absent),
            pending: n(row.pending),
          },
          email: {
            sent: n(row.email_sent),
            failed: n(row.email_failed),
            skipped: n(row.email_skipped),
            absent: n(row.email_absent),
            pending: n(row.pending),
          },
        },
      ]),
    );
  }

  /**
   * The outcomes of a page, one statement (T-901, D-106): each notification
   * with what each channel did, written once; the trigger refuses a second.
   * A batch sent as one message has one outcome on every row it carried.
   */
  async recordOutcomes(records: CarriedRecord[]): Promise<void> {
    if (records.length === 0) return;
    await this.pool.query(
      // Never before the claim, even when the database's clock steps back
      // between the two statements (a virtual machine resyncing its clock):
      // the check refuses it, and one refused record stopped a whole
      // Saturday's carry in the T-835 load run.
      `UPDATE notification_delivery d
          SET email = r.email, push = r.push, carried_at = greatest(now(), d.claimed_at)
         FROM unnest($1::uuid[], $2::text[], $3::text[]) AS r(id, email, push)
        WHERE d.notification_id = r.id`,
      [
        records.map((record) => record.id),
        records.map((record) => record.outcome.email),
        records.map((record) => record.outcome.push),
      ],
    );
  }
}
