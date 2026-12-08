import { Inject, Injectable } from '@nestjs/common';
import type { AchievementKind, RatingComponents, RatingTier } from '@fmip/contracts';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';

export interface SnapshotRow {
  id: string;
  formulaVersion: string;
  settledCount: number;
  rating: number;
  components: RatingComponents;
  provisional: boolean;
  established: boolean;
  inputsHash: string;
  /** The `rating_threshold_version` the flags were computed under (T-1160). */
  thresholdVersion: number;
  computedAt: string;
}

export interface NewSnapshot {
  userId: string;
  formulaVersion: string;
  settledCount: number;
  rating: number;
  components: RatingComponents;
  provisional: boolean;
  established: boolean;
  inputsHash: string;
  thresholdVersion: number;
}

export interface BoardRow {
  rank: number;
  username: string;
  rating: number;
  settledCount: number;
  provisional: boolean;
  established: boolean;
  formulaVersion: string;
  computedAt: string;
}

export interface BoardPage {
  total: number;
  rows: BoardRow[];
}

/**
 * The all-time board's recency condition (T-2061, D-500) as one SQL
 * predicate: the member has a prediction whose current settlement -- the
 * newest row, as the rating reads it (`settledRows` in the settlement store)
 * -- is `settled` and was settled at or after `since`. Read only; the rows
 * are the predictions module's, written by it alone.
 *
 * The choice of the current row is duplicated from `settledRows`
 * (`predictions/internal/settlement-store.ts`, its `JOIN LATERAL`), which
 * carries a comment pointing back here: change both together, or the board
 * and the rating disagree about which settlement counts.
 */
const RECENTLY_SETTLED = (user: string, since: string): string => `EXISTS (
  SELECT 1
    FROM user_prediction p
    JOIN LATERAL (
      SELECT st.status, st.settled_at FROM settlement st
       WHERE st.prediction_id = p.id ORDER BY st.settled_at DESC, st.id DESC LIMIT 1
    ) cur ON true
   WHERE p.user_id = ${user} AND cur.status = 'settled'
     AND cur.settled_at >= ${since}::timestamptz)`;

/** SQL for rating snapshots (D-025). Insert-only; the newest per user is current. */
@Injectable()
export class PostgresRatingStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async latest(userId: string): Promise<SnapshotRow | null> {
    const { rows } = await this.pool.query<{
      id: string;
      formula_version: string;
      settled_count: number;
      rating: string;
      components: RatingComponents;
      provisional: boolean;
      established: boolean;
      inputs_hash: string;
      threshold_version: number;
      computed_at: Date;
    }>(
      `SELECT id, formula_version, settled_count, rating, components, provisional, established,
              inputs_hash, threshold_version, computed_at
         FROM rating_snapshot WHERE user_id = $1
        ORDER BY computed_at DESC, id DESC LIMIT 1`,
      [userId],
    );
    const r = rows[0];
    if (r === undefined) return null;
    return {
      id: r.id,
      formulaVersion: r.formula_version,
      settledCount: r.settled_count,
      rating: Number(r.rating),
      components: r.components,
      provisional: r.provisional,
      established: r.established,
      inputsHash: r.inputs_hash,
      thresholdVersion: r.threshold_version,
      computedAt: r.computed_at.toISOString(),
    };
  }

  async insert(snapshot: NewSnapshot): Promise<SnapshotRow> {
    const { rows } = await this.pool.query<{ id: string; computed_at: Date }>(
      `INSERT INTO rating_snapshot
         (user_id, formula_version, settled_count, rating, components, provisional, established,
          inputs_hash, threshold_version)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)
       RETURNING id, computed_at`,
      [
        snapshot.userId,
        snapshot.formulaVersion,
        snapshot.settledCount,
        snapshot.rating,
        JSON.stringify(snapshot.components),
        snapshot.provisional,
        snapshot.established,
        snapshot.inputsHash,
        snapshot.thresholdVersion,
      ],
    );
    const r = rows[0];
    if (r === undefined) throw new Error('rating_snapshot insert returned no row');
    return {
      id: r.id,
      formulaVersion: snapshot.formulaVersion,
      settledCount: snapshot.settledCount,
      rating: snapshot.rating,
      components: snapshot.components,
      provisional: snapshot.provisional,
      established: snapshot.established,
      inputsHash: snapshot.inputsHash,
      thresholdVersion: snapshot.thresholdVersion,
      computedAt: r.computed_at.toISOString(),
    };
  }

  /**
   * The current snapshot of every active member with at least `minSettled`
   * settled predictions, ranked by rating, then sample, then name. `total`
   * counts the whole board under the filter; the page is `limit` from
   * `offset`. Ranks are computed before paging, so page two starts where page
   * one ended.
   *
   * `among`, when it is not null, is the set of members the board is drawn
   * from -- a group (T-243), and the friends-only board blueprint 9.3 also
   * lists, the same way when it is built. **Nothing else changes.** The filter,
   * the ordering, the tie-breaks and the floor are the ones above; the rating
   * is the same number it is everywhere. What is scoped is the population, and
   * therefore the rank, which is computed inside the scope because a board
   * showing rank 4,891 of 12,300 would not be a board.
   *
   * A set of ids rather than a join, so this module never learns what a group
   * is: it is handed the members and ranks them.
   *
   * `activeSince` (T-2061, D-500, `leaderboard@1.1.0`): only members with a
   * current `settled` settlement settled at or after it are listed -- the
   * same current row per prediction the rating is computed from, read from
   * the stored settlements (rule 8), so the board is reproducible from them
   * and the caller's clock. It narrows the population before the rank, like
   * the floor. The snapshot, and so the profile's rating, is untouched.
   */
  async board(
    minSettled: number,
    limit: number,
    offset: number,
    among: string[] | null,
    activeSince: Date,
  ): Promise<BoardPage> {
    const { rows } = await this.pool.query<{
      rank: string;
      username: string;
      rating: string;
      settled_count: number;
      provisional: boolean;
      established: boolean;
      formula_version: string;
      computed_at: Date;
      total: string;
    }>(
      `WITH latest AS (
         SELECT DISTINCT ON (s.user_id)
                s.user_id, s.rating, s.settled_count, s.provisional, s.established,
                s.formula_version, s.computed_at
           FROM rating_snapshot s
          ORDER BY s.user_id, s.computed_at DESC, s.id DESC
       ), ranked AS (
         SELECT l.rating, l.settled_count, l.provisional, l.established, l.formula_version,
                l.computed_at, u.username,
                rank() OVER (ORDER BY l.rating DESC, l.settled_count DESC, u.username ASC) AS rank
           FROM latest l
           JOIN user_account u ON u.id = l.user_id
          WHERE l.settled_count >= $1 AND u.status = 'active'
            AND ($4::uuid[] IS NULL OR l.user_id = ANY($4::uuid[]))
            AND ${RECENTLY_SETTLED('l.user_id', '$5')}
       )
       SELECT rank::text, username, rating, settled_count, provisional, established,
              formula_version, computed_at, count(*) OVER ()::text AS total
         FROM ranked
        ORDER BY rank
        LIMIT $2 OFFSET $3`,
      [minSettled, limit, offset, among, activeSince.toISOString()],
    );
    let total = Number(rows[0]?.total ?? 0);
    if (rows.length === 0 && offset > 0) {
      // Past the end: the window count is gone with the rows, so count again.
      const counted = await this.pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM (
           SELECT DISTINCT ON (s.user_id) s.user_id, s.settled_count
             FROM rating_snapshot s ORDER BY s.user_id, s.computed_at DESC, s.id DESC
         ) l JOIN user_account u ON u.id = l.user_id
         WHERE l.settled_count >= $1 AND u.status = 'active'
           AND ($2::uuid[] IS NULL OR l.user_id = ANY($2::uuid[]))
           AND ${RECENTLY_SETTLED('l.user_id', '$3')}`,
        [minSettled, among, activeSince.toISOString()],
      );
      total = Number(counted.rows[0]?.n ?? 0);
    }
    return {
      total,
      rows: rows.map((r) => ({
        rank: Number(r.rank),
        username: r.username,
        rating: Number(r.rating),
        settledCount: r.settled_count,
        provisional: r.provisional,
        established: r.established,
        formulaVersion: r.formula_version,
        computedAt: r.computed_at.toISOString(),
      })),
    };
  }

  /**
   * Whether the member has a current `settled` settlement settled at or after
   * `since` (T-2061): the all-time board's recency rule, asked for one member
   * so a rating response can say why a rated member is not listed (rule 3).
   */
  async recentlySettled(userId: string, since: Date): Promise<boolean> {
    const { rows } = await this.pool.query<{ yes: boolean }>(
      `SELECT ${RECENTLY_SETTLED('$1::uuid', '$2')} AS yes`,
      [userId, since.toISOString()],
    );
    return rows[0]?.yes === true;
  }

  /** How many snapshots a member has: the history of real rating changes. */
  async count(userId: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM rating_snapshot WHERE user_id = $1`,
      [userId],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** The achievements already recorded for a member (T-946, D-117). */
  async unlockedKinds(userId: string): Promise<Set<AchievementKind>> {
    const { rows } = await this.pool.query<{ kind: AchievementKind }>(
      `SELECT kind FROM achievement_unlocked WHERE user_id = $1`,
      [userId],
    );
    return new Set(rows.map((r) => r.kind));
  }

  /**
   * Records each unlock once (the primary key; a racing recompute writes
   * nothing) and returns the kinds this call recorded to be told. A deleted
   * account records nothing, so it is never told.
   */
  async recordUnlocks(
    userId: string,
    rulesVersion: string,
    unlocks: readonly { kind: AchievementKind; earnedAt: string; tell: boolean }[],
  ): Promise<AchievementKind[]> {
    if (unlocks.length === 0) return [];
    const { rows } = await this.pool.query<{ kind: AchievementKind; told: boolean }>(
      `INSERT INTO achievement_unlocked (user_id, kind, earned_at, rules_version, told)
       SELECT u.id, x.kind, x.earned_at, $2, x.told
         FROM user_account u
        CROSS JOIN unnest($3::text[], $4::timestamptz[], $5::boolean[]) AS x (kind, earned_at, told)
        WHERE u.id = $1 AND u.status <> 'deleted'
       ON CONFLICT (user_id, kind) DO NOTHING
       RETURNING kind, told`,
      [
        userId,
        rulesVersion,
        unlocks.map((u) => u.kind),
        unlocks.map((u) => u.earnedAt),
        unlocks.map((u) => u.tell),
      ],
    );
    return rows.filter((r) => r.told).map((r) => r.kind);
  }
}

export type { RatingTier };
