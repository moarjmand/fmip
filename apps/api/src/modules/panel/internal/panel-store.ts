import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import type { PanelLinkRequest } from '@fmip/contracts';
import { PG_POOL } from '../../../database/database.module';

/**
 * The SQL for the public match panel (T-251). All of it, and nothing else.
 *
 * The gate is not here. Whether a member may post is decided by the three
 * triggers on `panel_post` — approval, sanction, ceiling — and this file writes
 * the row and lets them refuse it. A permission check in front of the INSERT
 * would be a second copy of a safety rule, and the copy that is wrong is always
 * the one somebody reads (`moderation-store.ts` makes the same argument).
 *
 * The permission endpoint above *does* ask, and that is not the same thing: it
 * is telling a member what would happen, not deciding what does.
 */

export interface PanelPostRow {
  id: string;
  username: string;
  display_name: string;
  rating: string | null;
  body: string | null;
  created_at: Date;
  /**
   * `created_at` as Postgres renders it, to microseconds.
   *
   * The cursor is built from this and never from `created_at`, because a
   * `timestamptz` arrives in JavaScript as a `Date` and a `Date` holds
   * milliseconds. Rounding the microseconds off makes the cursor sort *before*
   * the row it points at, so the last post of every page comes back again at
   * the top of the next one -- a duplicate nobody would call a bug report, and
   * exactly the kind of paging fault that survives review.
   */
  created_text: string;
  removed_kind: string | null;
  /** Whether the author holds a live grant **now**, not when they wrote it. */
  approved: boolean;
}

/** One post's link and what its target says now (T-1030). */
export interface PanelLinkRow {
  post_id: string;
  author_id: string;
  author_username: string;
  link_kind: 'incident' | 'player' | 'prediction' | 'statistic';
  /** What the incident said, or the statistic's value, when the post was written. */
  link_snapshot: Record<string, unknown> | null;
  /** Null when the feed no longer has the incident. */
  incident_id: string | null;
  incident_kind: string | null;
  minute: number | null;
  added_time: number | null;
  incident_participant_id: string | null;
  incident_side: 'home' | 'away' | null;
  incident_person_id: string | null;
  incident_person_name: string | null;
  incident_related_id: string | null;
  incident_related_name: string | null;
  incident_detail: string | null;
  player_id: string | null;
  player_name: string | null;
  /** Null when the player is in neither line-up now. */
  player_side: 'home' | 'away' | null;
  outcome: 'home' | 'draw' | 'away' | null;
  home_goals: number | null;
  away_goals: number | null;
  confidence: number | null;
  submitted_at: Date | null;
  revised_since: boolean;
  stat_side: 'home' | 'away' | null;
  stat_metric: string | null;
  /** Numeric as text; null when no longer supplied. */
  stat_current: string | null;
}

export interface PanelPage {
  rows: PanelPostRow[];
  /** Every post by people on this panel, removed ones included, and beside it the robots'. */
  total: number;
  robotTotal: number;
}

/**
 * A page position: the `created_at` and `id` of the last post returned.
 *
 * Opaque to the client on purpose. A numeric offset would skip or repeat a post
 * whenever one was written between two requests, and a bare timestamp would tie
 * two posts written in the same millisecond.
 */
export interface PanelCursor {
  at: string;
  id: string;
}

export function encodeCursor(at: string, id: string): string {
  return Buffer.from(`${at}|${id}`, 'utf8').toString('base64url');
}

/** Null for anything that is not a cursor this server wrote. */
export function decodeCursor(raw: string | undefined): PanelCursor | null {
  if (raw === undefined || raw === '') return null;
  const text = Buffer.from(raw, 'base64url').toString('utf8');
  const [at, id] = text.split('|');
  if (at === undefined || id === undefined) return null;
  if (Number.isNaN(Date.parse(at))) return null;
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  return { at, id };
}

/** The posts of `pp` by `ua`: people's, and beside them the robots' (T-2447, D-658). */
const POSTS_IN_TWO_NUMBERS = `count(*) FILTER (WHERE ua.kind = 'person')::int AS people,
              count(*) FILTER (WHERE ua.kind <> 'person')::int AS robots`;

/** Of the newest posts shown for a match, how many may be robots'. */
const LATEST_BY_ROBOTS = 2;

@Injectable()
export class PostgresPanelStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * One page, oldest first, with the author's standing as it is now.
   *
   * Removed posts are **returned**, as tombstones. A panel that silently
   * dropped them would leave a conversation with holes in it, and a reply to
   * something that is no longer there reads as a non sequitur rather than as a
   * reply to something taken down (rule 3).
   */
  async page(fixtureId: string, after: PanelCursor | null, limit: number): Promise<PanelPage> {
    const { rows } = await this.pool.query<PanelPostRow>(
      `SELECT p.id,
              u.username,
              u.display_name,
              r.rating,
              p.body,
              p.created_at,
              p.created_at::text AS created_text,
              p.removed_kind,
              member_may_contribute(p.author_id) AS approved
         FROM panel_post p
         JOIN user_account u ON u.id = p.author_id
         LEFT JOIN LATERAL (
           SELECT s.rating FROM rating_snapshot s
            WHERE s.user_id = p.author_id
            ORDER BY s.computed_at DESC, s.id DESC
            LIMIT 1
         ) r ON true
        WHERE p.fixture_id = $1
          AND ($2::timestamptz IS NULL
               OR (p.created_at, p.id) > ($2::timestamptz, $3::uuid))
        ORDER BY p.created_at, p.id
        LIMIT $4`,
      [fixtureId, after?.at ?? null, after?.id ?? null, limit],
    );
    const counted = await this.pool.query<{ people: number; robots: number }>(
      `SELECT ${POSTS_IN_TWO_NUMBERS}
         FROM panel_post pp JOIN user_account ua ON ua.id = pp.author_id
        WHERE pp.fixture_id = $1`,
      [fixtureId],
    );
    return {
      rows,
      total: counted.rows[0]?.people ?? 0,
      robotTotal: counted.rows[0]?.robots ?? 0,
    };
  }

  /**
   * The newest `perFixture` posts that still stand on each of `fixtureIds`'
   * panels, newest first, with every panel's state and total (T-942). Three
   * queries for the whole list, never one per match.
   *
   * Of robots at most one post each and `LATEST_BY_ROBOTS` in all, or a crew
   * that writes last would be the whole list (T-2447, D-658).
   */
  async latest(
    fixtureIds: string[],
    perFixture: number,
  ): Promise<{
    known: Set<string>;
    states: Map<string, 'open' | 'closed'>;
    totals: Map<string, { people: number; robots: number }>;
    rows: (PanelPostRow & { fixture_id: string })[];
  }> {
    const [fixtures, panels, posts] = await Promise.all([
      this.pool.query<{ id: string }>(`SELECT id FROM fixture WHERE id = ANY($1::uuid[])`, [
        fixtureIds,
      ]),
      this.pool.query<{ fixture_id: string; closed: boolean; people: number; robots: number }>(
        `SELECT mp.fixture_id, (mp.closed_at IS NOT NULL) AS closed, counted.people, counted.robots
           FROM match_panel mp
          CROSS JOIN LATERAL (
            SELECT ${POSTS_IN_TWO_NUMBERS}
              FROM panel_post pp JOIN user_account ua ON ua.id = pp.author_id
             WHERE pp.fixture_id = mp.fixture_id
          ) counted
          WHERE mp.fixture_id = ANY($1::uuid[])`,
        [fixtureIds],
      ),
      this.pool.query<PanelPostRow & { fixture_id: string }>(
        `SELECT p.fixture_id,
                p.id,
                u.username,
                u.display_name,
                r.rating,
                p.body,
                p.created_at,
                p.created_at::text AS created_text,
                p.removed_kind,
                member_may_contribute(p.author_id) AS approved
           FROM (
             SELECT said.*, row_number() OVER (
                      PARTITION BY said.fixture_id ORDER BY said.created_at DESC, said.id DESC) AS n
               FROM (
                 SELECT own.*, row_number() OVER (
                          PARTITION BY own.fixture_id, own.robot
                          ORDER BY own.created_at DESC, own.id DESC) AS of_kind
                   FROM (
                     SELECT pp.*, ua.kind <> 'person' AS robot, row_number() OVER (
                              PARTITION BY pp.fixture_id, pp.author_id
                              ORDER BY pp.created_at DESC, pp.id DESC) AS of_author
                       FROM panel_post pp JOIN user_account ua ON ua.id = pp.author_id
                      WHERE pp.fixture_id = ANY($1::uuid[]) AND pp.removed_kind IS NULL
                   ) own
                  WHERE NOT own.robot OR own.of_author = 1
               ) said
              WHERE NOT said.robot OR said.of_kind <= $3
           ) p
           JOIN user_account u ON u.id = p.author_id
           LEFT JOIN LATERAL (
             SELECT s.rating FROM rating_snapshot s
              WHERE s.user_id = p.author_id
              ORDER BY s.computed_at DESC, s.id DESC
              LIMIT 1
           ) r ON true
          WHERE p.n <= $2
          ORDER BY p.fixture_id, p.created_at DESC, p.id DESC`,
        [fixtureIds, perFixture, LATEST_BY_ROBOTS],
      ),
    ]);
    return {
      known: new Set(fixtures.rows.map((row) => row.id)),
      states: new Map(panels.rows.map((row) => [row.fixture_id, row.closed ? 'closed' : 'open'])),
      totals: new Map(
        panels.rows.map((row) => [row.fixture_id, { people: row.people, robots: row.robots }]),
      ),
      rows: posts.rows,
    };
  }

  /**
   * Whether a `post` sanction is in force on this member.
   *
   * Specifically `post`, and not "any sanction": a contact restriction stops
   * friend requests and nothing else. Blueprint 10.4's ladder is per behaviour,
   * and a scope that leaked into every surface would be a permanent ban issued
   * by accident.
   */
  async postSanctioned(userId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ yes: boolean }>(
      `SELECT member_sanctioned($1, 'post') AS yes`,
      [userId],
    );
    return rows[0]?.yes ?? false;
  }

  /** Whether the fixture exists at all, so an unknown match is a 404 and not an empty panel. */
  async fixtureExists(fixtureId: string): Promise<boolean> {
    const { rows } = await this.pool.query(`SELECT 1 FROM fixture WHERE id = $1`, [fixtureId]);
    return rows.length === 1;
  }

  /**
   * Whether this match has a discussion, and whether it is still open (T-253).
   *
   * Three answers, not two. "Nobody opened one" and "one was opened and nobody
   * has spoken" are different facts, and a reader can act on the second (rule
   * 3). `null` here means the first.
   */
  async panelState(fixtureId: string): Promise<'none' | 'open' | 'closed'> {
    const { rows } = await this.pool.query<{ closed: boolean }>(
      `SELECT (closed_at IS NOT NULL) AS closed FROM match_panel WHERE fixture_id = $1`,
      [fixtureId],
    );
    const row = rows[0];
    if (row === undefined) return 'none';
    return row.closed ? 'closed' : 'open';
  }

  /**
   * Writes the post, with its link if any, and lets the triggers refuse it.
   *
   * The link's target is not checked here: `panel_post_with_link_guard`
   * refuses anything outside this match (`PL020`, T-1030). A statistic is
   * named by side and resolved to the side's participant in the same INSERT;
   * a side with no participant leaves the column null and the CHECK refuses.
   */
  async write(
    fixtureId: string,
    authorId: string,
    body: string,
    link: PanelLinkRequest | null = null,
  ): Promise<PanelPostRow> {
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO panel_post
         (fixture_id, author_id, body, link_kind, link_incident_id, link_person_id,
          link_participant_id, link_metric)
       VALUES ($1, $2, $3, $4, $5, $6,
               (SELECT id FROM fixture_participant WHERE fixture_id = $1 AND side = $7),
               $8)
       RETURNING id`,
      [
        fixtureId,
        authorId,
        body,
        link?.kind ?? null,
        link?.kind === 'incident' ? link.incident_id : null,
        link?.kind === 'player' ? link.person_id : null,
        link?.kind === 'statistic' ? link.side : null,
        link?.kind === 'statistic' ? link.metric : null,
      ],
    );
    const written = await this.byId(rows[0]?.id ?? '');
    if (written === null) throw new Error('the post was written and then could not be read back');
    return written;
  }

  async byId(postId: string): Promise<PanelPostRow | null> {
    const { rows } = await this.pool.query<PanelPostRow>(
      `SELECT p.id, u.username, u.display_name, r.rating, p.body, p.created_at,
              p.created_at::text AS created_text, p.removed_kind,
              member_may_contribute(p.author_id) AS approved
         FROM panel_post p
         JOIN user_account u ON u.id = p.author_id
         LEFT JOIN LATERAL (
           SELECT s.rating FROM rating_snapshot s
            WHERE s.user_id = p.author_id
            ORDER BY s.computed_at DESC, s.id DESC
            LIMIT 1
         ) r ON true
        WHERE p.id = $1`,
      [postId],
    );
    return rows[0] ?? null;
  }

  /**
   * Every standing post's link, resolved against what the feed says now
   * (T-1030): for posts `postIds`, or for every post on `fixtureId`. One query
   * for the whole set. A removed post's link is not returned -- the card goes
   * with the words.
   */
  async links(filter: { postIds: string[] } | { fixtureId: string }): Promise<PanelLinkRow[]> {
    const byPosts = 'postIds' in filter;
    if (byPosts && filter.postIds.length === 0) return [];
    const { rows } = await this.pool.query<PanelLinkRow>(
      `SELECT p.id AS post_id, p.author_id, u.username AS author_username,
              p.link_kind, p.link_snapshot,
              i.id AS incident_id, i.kind AS incident_kind, i.minute, i.added_time,
              i.participant_id AS incident_participant_id, ifp.side AS incident_side,
              i.person_id AS incident_person_id,
              COALESCE(ip.known_as, ip.full_name) AS incident_person_name,
              i.related_person_id AS incident_related_id,
              COALESCE(iq.known_as, iq.full_name) AS incident_related_name,
              i.detail AS incident_detail,
              -- The survivor when the post links a merged-away duplicate
              -- (T-1865a, D-446 point 7); the post itself is never rewritten.
              pp.id AS player_id,
              COALESCE(pp.known_as, pp.full_name) AS player_name,
              pl.side AS player_side,
              pv.outcome, pv.home_goals, pv.away_goals, pv.confidence, pv.submitted_at,
              EXISTS (SELECT 1 FROM prediction_version nv
                       WHERE nv.prediction_id = pv.prediction_id
                         AND nv.version_number > pv.version_number) AS revised_since,
              sfp.side AS stat_side, p.link_metric AS stat_metric,
              cs.value::text AS stat_current
         FROM panel_post p
         JOIN user_account u ON u.id = p.author_id
         LEFT JOIN incident i ON p.link_kind = 'incident' AND i.id = p.link_incident_id
         LEFT JOIN fixture_participant ifp ON ifp.id = i.participant_id
         LEFT JOIN person ip ON ip.id = i.person_id
         LEFT JOIN person iq ON iq.id = i.related_person_id
         LEFT JOIN person pp
                ON pp.id = coalesce(person_merged_into(p.link_person_id), p.link_person_id)
         LEFT JOIN LATERAL (
           SELECT fp.side FROM lineup l
             JOIN fixture_participant fp ON fp.id = l.participant_id
            WHERE fp.fixture_id = p.fixture_id AND l.person_id = pp.id
            LIMIT 1
         ) pl ON p.link_kind = 'player'
         LEFT JOIN prediction_version pv ON pv.id = p.link_prediction_version_id
         LEFT JOIN fixture_participant sfp ON sfp.id = p.link_participant_id
         LEFT JOIN fixture_stat cs
                ON cs.participant_id = p.link_participant_id AND cs.metric = p.link_metric
        WHERE p.link_kind IS NOT NULL AND p.removed_at IS NULL
          AND ${byPosts ? 'p.id = ANY($1::uuid[])' : 'p.fixture_id = $1'}`,
      [byPosts ? filter.postIds : filter.fixtureId],
    );
    return rows;
  }

  /**
   * The author taking their own post down.
   *
   * `author_id = $2` in the WHERE rather than a read-then-check: two taps on
   * different machines would both pass a check and only one should write, and
   * the row that is not theirs must not be found at all.
   */
  async removeOwn(postId: string, authorId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE panel_post
          SET removed_at = now(), removed_by = $2, removed_kind = 'author', body = NULL
        WHERE id = $1 AND author_id = $2 AND removed_at IS NULL`,
      [postId, authorId],
    );
    return rowCount === 1;
  }
}
