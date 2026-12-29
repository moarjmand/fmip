import { Inject, Injectable } from '@nestjs/common';
import type { FavouriteIds, FollowedEntity, FollowedEntityType } from '@fmip/contracts';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';

/** Which catalog table backs each followable type. An allow-list; never from input. */
const ENTITY_TABLE: Record<FollowedEntityType, string> = {
  team: 'team',
  competition: 'competition',
  person: 'person',
  fixture: 'fixture',
};

/** Whether a match can be followed now (D-116): it exists, and its window is open. */
export type FixtureFollowState = 'open' | 'ended' | 'unknown';

interface FollowRow {
  entity_type: FollowedEntityType;
  entity_id: string;
  name: string;
  favourite: boolean;
  place: number | null;
  created_at: Date;
}

@Injectable()
export class PostgresFollowingStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async entityExists(type: FollowedEntityType, id: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `SELECT 1 FROM ${ENTITY_TABLE[type]} WHERE id = $1`,
      [id],
    );
    return (rowCount ?? 0) > 0;
  }

  /** A match's follow window (D-116), read through the one copy of the rule. */
  async fixtureFollowState(id: string): Promise<FixtureFollowState> {
    const { rows } = await this.pool.query<{ open: boolean }>(
      `SELECT fixture_follow_open(id) AS open FROM fixture WHERE id = $1`,
      [id],
    );
    const row = rows[0];
    return row === undefined ? 'unknown' : row.open ? 'open' : 'ended';
  }

  /**
   * Everything the member follows, with the entity's current name joined per
   * type. A follow whose target has since vanished joins to nothing and is
   * left out rather than shown nameless, and so is a match whose follow has
   * ended (D-116): it follows nothing any more.
   */
  async list(userId: string): Promise<FollowedEntity[]> {
    const { rows } = await this.pool.query<FollowRow>(
      `SELECT f.entity_type, f.entity_id, f.favourite, f.place, f.created_at,
              COALESCE(t.name, c.name, p.known_as, p.full_name, m.name) AS name
         FROM followed_entity f
         LEFT JOIN team t        ON f.entity_type = 'team'        AND t.id = f.entity_id
         LEFT JOIN competition c ON f.entity_type = 'competition' AND c.id = f.entity_id
         LEFT JOIN person p      ON f.entity_type = 'person'      AND p.id = f.entity_id
         LEFT JOIN LATERAL (
           SELECT fx.id,
                  (SELECT string_agg(tm.name, ' v ' ORDER BY fp.side DESC)
                     FROM fixture_participant fp JOIN team tm ON tm.id = fp.team_id
                    WHERE fp.fixture_id = fx.id) AS name
             FROM fixture fx
            WHERE f.entity_type = 'fixture' AND fx.id = f.entity_id
              AND fixture_follow_open(fx.id)
         ) m ON true
        WHERE f.user_id = $1
          AND COALESCE(t.id, c.id, p.id, m.id) IS NOT NULL
          AND COALESCE(t.name, c.name, p.known_as, p.full_name, m.name) IS NOT NULL
        ORDER BY f.favourite DESC, name, f.created_at`,
      [userId],
    );

    return rows.map((row) => ({
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      name: row.name,
      favourite: row.favourite,
      ...(row.place === null ? {} : { place: row.place }),
      followed_at: row.created_at.toISOString(),
    }));
  }

  /**
   * Follow if not already; set the favourite flag when asked. Idempotent.
   * Following a match first removes the member's match follows whose window
   * has closed (D-116), so an ended follow does not stay behind as a row.
   */
  async upsert(
    userId: string,
    type: FollowedEntityType,
    id: string,
    favourite: boolean | undefined,
  ): Promise<void> {
    if (type === 'fixture') {
      await this.pool.query(
        `DELETE FROM followed_entity
          WHERE user_id = $1 AND entity_type = 'fixture' AND NOT fixture_follow_open(entity_id)`,
        [userId],
      );
    }
    await this.pool.query(
      `INSERT INTO followed_entity (user_id, entity_type, entity_id, favourite)
         VALUES ($1, $2, $3, COALESCE($4, false))
         ON CONFLICT (user_id, entity_type, entity_id) DO UPDATE
           SET favourite = COALESCE($4, followed_entity.favourite)`,
      [userId, type, id, favourite ?? null],
    );
  }

  /** Returns whether a row was removed. */
  async remove(userId: string, type: FollowedEntityType, id: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `DELETE FROM followed_entity WHERE user_id = $1 AND entity_type = $2 AND entity_id = $3`,
      [userId, type, id],
    );
    return (rowCount ?? 0) > 0;
  }

  /**
   * Replaces the member's order of competitions (T-2423). All or nothing: one id
   * they do not follow, and nothing is written. The member's rows are locked, so
   * two tabs saving at once leave one whole order.
   */
  async setCompetitionOrder(userId: string, ids: readonly string[]): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ entity_id: string }>(
        `SELECT entity_id FROM followed_entity
          WHERE user_id = $1 AND entity_type = 'competition'
          ORDER BY entity_id FOR UPDATE`,
        [userId],
      );
      const followed = new Set(rows.map((r) => r.entity_id));
      if (!ids.every((id) => followed.has(id))) {
        await client.query('ROLLBACK');
        return false;
      }
      // Cleared first: two places are never the same, not even half-way.
      await client.query(
        `UPDATE followed_entity SET place = NULL WHERE user_id = $1 AND place IS NOT NULL`,
        [userId],
      );
      await client.query(
        `UPDATE followed_entity f SET place = o.place
           FROM unnest($2::uuid[]) WITH ORDINALITY AS o (id, place)
          WHERE f.user_id = $1 AND f.entity_type = 'competition' AND f.entity_id = o.id`,
        [userId, ids],
      );
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** The id sets a personalised view sorts with. */
  async favouriteIds(userId: string): Promise<FavouriteIds> {
    const { rows } = await this.pool.query<{
      entity_type: FollowedEntityType;
      entity_id: string;
      favourite: boolean;
      place: number | null;
    }>(
      `SELECT entity_type, entity_id, favourite, place FROM followed_entity
        WHERE user_id = $1 ORDER BY place NULLS LAST, created_at, id`,
      [userId],
    );

    const pick = (type: FollowedEntityType, onlyFavourites: boolean): string[] =>
      rows
        .filter((r) => r.entity_type === type && (!onlyFavourites || r.favourite))
        .map((r) => r.entity_id);

    return {
      team_ids: pick('team', true),
      competition_ids: pick('competition', true),
      person_ids: pick('person', true),
      followed_team_ids: pick('team', false),
      followed_competition_ids: pick('competition', false),
      competition_order: rows.filter((r) => r.place !== null).map((r) => r.entity_id),
    };
  }

  async favouriteTeamNames(userId: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ name: string }>(
      `SELECT t.name
         FROM followed_entity f JOIN team t ON t.id = f.entity_id
        WHERE f.user_id = $1 AND f.entity_type = 'team' AND f.favourite
        ORDER BY t.name`,
      [userId],
    );
    return rows.map((r) => r.name);
  }
}
