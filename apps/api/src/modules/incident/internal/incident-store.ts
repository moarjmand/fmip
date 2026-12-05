import { Inject, Injectable } from '@nestjs/common';
import {
  type HiddenStoryRecord,
  INCIDENT_SWITCHES,
  type IncidentSwitchName,
  type IncidentSwitchRecord,
} from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';

export type SwitchOutcome = 'changed' | 'unchanged';
export type HideOutcome = 'hidden' | 'already' | 'no_story';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The incident switches' SQL (T-2016, D-488): `incident_switch` and
 * `story_hidden`. Every change writes its `audit_log` row (actor, reason,
 * previous and next; rule 10) in the same transaction, and a change that
 * would change nothing writes nothing and says so.
 */
@Injectable()
export class PostgresIncidentStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Every switch, paused or not; a switch never set reads as not paused. */
  async switches(): Promise<IncidentSwitchRecord[]> {
    const { rows } = await this.pool.query<{
      name: IncidentSwitchName;
      paused: boolean;
      reason: string;
      changed_by: string | null;
      changed_at: Date;
    }>(
      `SELECT s.name, s.paused, s.reason, u.username AS changed_by, s.changed_at
         FROM incident_switch s
         LEFT JOIN user_account u ON u.id = s.changed_by`,
    );
    const byName = new Map(rows.map((row) => [row.name, row]));
    return INCIDENT_SWITCHES.map((name) => {
      const row = byName.get(name);
      return row === undefined
        ? { name, paused: false, reason: null, changed_by: null, changed_at: null }
        : {
            name,
            paused: row.paused,
            reason: row.reason,
            changed_by: row.changed_by,
            changed_at: row.changed_at.toISOString(),
          };
    });
  }

  async hiddenStories(): Promise<HiddenStoryRecord[]> {
    const { rows } = await this.pool.query<{
      story_id: string;
      reason: string;
      hidden_by: string;
      hidden_at: Date;
    }>(
      `SELECT h.story_id, h.reason, u.username AS hidden_by, h.hidden_at
         FROM story_hidden h
         JOIN user_account u ON u.id = h.hidden_by
        ORDER BY h.hidden_at DESC
        LIMIT 200`,
    );
    return rows.map((r) => ({ ...r, hidden_at: r.hidden_at.toISOString() }));
  }

  /** The id of the active administrator with this username, or null. */
  async administrator(username: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT u.id FROM user_account u
        WHERE u.username = $1 AND u.status = 'active'
          AND EXISTS (SELECT 1 FROM user_role r WHERE r.user_id = u.id AND r.role = 'admin')`,
      [username],
    );
    return rows[0]?.id ?? null;
  }

  /** Pauses or resumes one switch; `unchanged` when it already was so. */
  async setSwitch(
    name: IncidentSwitchName,
    paused: boolean,
    actorId: string,
    reason: string,
  ): Promise<SwitchOutcome> {
    return this.transaction(async (client) => {
      // Two administrators flipping the same switch at once are ordered by
      // the row's lock; a first write by the primary key's.
      const { rows } = await client.query<{ paused: boolean; reason: string; changed_at: Date }>(
        `SELECT paused, reason, changed_at FROM incident_switch WHERE name = $1 FOR UPDATE`,
        [name],
      );
      const before = rows[0];
      if ((before?.paused ?? false) === paused) return 'unchanged';
      await client.query(
        `INSERT INTO incident_switch (name, paused, reason, changed_by, changed_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (name) DO UPDATE
           SET paused = EXCLUDED.paused, reason = EXCLUDED.reason,
               changed_by = EXCLUDED.changed_by, changed_at = EXCLUDED.changed_at`,
        [name, paused, reason, actorId],
      );
      await audit(client, {
        actorId,
        action: paused ? 'incident.pause' : 'incident.resume',
        targetType: 'incident_switch',
        targetId: name,
        reason,
        previous:
          before === undefined
            ? { paused: false }
            : {
                paused: before.paused,
                reason: before.reason,
                changed_at: before.changed_at.toISOString(),
              },
        next: { paused },
      });
      return 'changed';
    });
  }

  /** Hides a story from every reader. */
  async hideStory(storyId: string, actorId: string, reason: string): Promise<HideOutcome> {
    if (!UUID.test(storyId)) return 'no_story';
    const id = storyId.toLowerCase();
    return this.transaction(async (client) => {
      const story = await client.query(`SELECT 1 FROM story WHERE id = $1 FOR UPDATE`, [id]);
      if (story.rowCount === 0) return 'no_story';
      const inserted = await client.query<{ hidden_at: Date }>(
        `INSERT INTO story_hidden (story_id, hidden_by, reason) VALUES ($1, $2, $3)
         ON CONFLICT (story_id) DO NOTHING
         RETURNING hidden_at`,
        [id, actorId, reason],
      );
      const row = inserted.rows[0];
      if (row === undefined) return 'already';
      await audit(client, {
        actorId,
        action: 'story.hide',
        targetType: 'story',
        targetId: id,
        reason,
        previous: { hidden: false },
        next: { hidden: true, hidden_at: row.hidden_at.toISOString() },
      });
      return 'hidden';
    });
  }

  /** Shows a hidden story again; false when it was not hidden. */
  async showStory(storyId: string, actorId: string, reason: string): Promise<boolean> {
    if (!UUID.test(storyId)) return false;
    const id = storyId.toLowerCase();
    return this.transaction(async (client) => {
      const { rows } = await client.query<{ reason: string; hidden_by: string; hidden_at: Date }>(
        `DELETE FROM story_hidden WHERE story_id = $1 RETURNING reason, hidden_by, hidden_at`,
        [id],
      );
      const was = rows[0];
      if (was === undefined) return false;
      await audit(client, {
        actorId,
        action: 'story.unhide',
        targetType: 'story',
        targetId: id,
        reason,
        previous: {
          hidden: true,
          reason: was.reason,
          hidden_by: was.hidden_by,
          hidden_at: was.hidden_at.toISOString(),
        },
        next: { hidden: false },
      });
      return true;
    });
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

async function audit(
  client: PoolClient,
  entry: {
    actorId: string;
    action: string;
    targetType: string;
    targetId: string;
    reason: string;
    previous: Record<string, unknown>;
    next: Record<string, unknown>;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
    [
      entry.actorId,
      entry.action,
      entry.targetType,
      entry.targetId,
      entry.reason,
      JSON.stringify(entry.previous),
      JSON.stringify(entry.next),
    ],
  );
}
