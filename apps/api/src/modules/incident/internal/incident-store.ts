import { Inject, Injectable } from '@nestjs/common';
import {
  type ConsoleSiteStory,
  type HiddenStoryRecord,
  INCIDENT_SWITCHES,
  type IncidentSwitchName,
  type IncidentSwitchRecord,
} from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';

/** `stale`: the change it takes back is no longer the one in force. */
export type SwitchOutcome = 'changed' | 'unchanged' | 'stale';
export type HideOutcome = 'hidden' | 'already' | 'no_story';
export type ShowOutcome = 'shown' | 'not_hidden' | 'stale';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The incident switches' SQL (T-2016, D-488): `incident_switch` and
 * `story_hidden`. Every change writes its `audit_log` row (actor, reason,
 * previous and next; rule 10) in the same transaction, and a change that
 * would change nothing writes nothing and says so. The changes themselves are
 * the functions below the class, so the agents console can make one inside a
 * transaction of its own (T-2302, D-591).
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

  /** Stories hidden now, newest first, with the headline each carried. */
  hiddenStoryViews(): Promise<ConsoleSiteStory[]> {
    return this.views(`h.story_id IS NOT NULL ORDER BY h.hidden_at DESC LIMIT 200`, []);
  }

  /** These stories as they stand, shown or hidden, in the order asked for; an unknown id is left out. */
  storyViews(ids: readonly string[]): Promise<ConsoleSiteStory[]> {
    const known = ids.filter((id) => UUID.test(id)).map((id) => id.toLowerCase());
    if (known.length === 0) return Promise.resolve([]);
    return this.views(`s.id = ANY($1::uuid[]) ORDER BY array_position($1::uuid[], s.id)`, [known]);
  }

  private async views(which: string, values: unknown[]): Promise<ConsoleSiteStory[]> {
    const { rows } = await this.pool.query<{
      id: string;
      headline: string | null;
      source: string | null;
      published_at: Date | null;
      hidden_by: string | null;
      hidden_at: Date | null;
      reason: string | null;
    }>(
      `SELECT s.id, shown.headline, shown.source, shown.published_at,
              u.username AS hidden_by, h.hidden_at, h.reason
         FROM story s
         LEFT JOIN story_hidden h ON h.story_id = s.id
         LEFT JOIN user_account u ON u.id = h.hidden_by
         LEFT JOIN LATERAL (
           SELECT v.headline, n.name AS source, v.published_at
             FROM article a
             JOIN news_source n ON n.id = a.source_id
             JOIN article_version v ON v.article_id = a.id
            WHERE a.story_id = s.id OR a.id = s.promoted_article_id
            ORDER BY (a.id = s.promoted_article_id) DESC NULLS LAST,
                     a.fetched_at DESC, v.version_number DESC, v.id
            LIMIT 1
         ) shown ON TRUE
        WHERE ${which}`,
      values,
    );
    return rows.map((r) => ({
      id: r.id,
      headline: r.headline,
      source: r.source,
      published_at: r.published_at?.toISOString() ?? null,
      hidden:
        r.hidden_at === null
          ? null
          : { by: r.hidden_by ?? '', at: r.hidden_at.toISOString(), reason: r.reason ?? '' },
    }));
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
  setSwitch(
    name: IncidentSwitchName,
    paused: boolean,
    actorId: string,
    reason: string,
  ): Promise<SwitchOutcome> {
    return this.transaction((client) => changeSwitch(client, name, paused, actorId, reason));
  }

  /** Hides a story from every reader. */
  hideStory(storyId: string, actorId: string, reason: string): Promise<HideOutcome> {
    return this.transaction((client) => hideStory(client, storyId, actorId, reason));
  }

  /** Shows a hidden story again; false when it was not hidden. */
  async showStory(storyId: string, actorId: string, reason: string): Promise<boolean> {
    const outcome = await this.transaction((client) => showStory(client, storyId, actorId, reason));
    return outcome === 'shown';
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

/**
 * One switch set inside the caller's transaction. Whoever sets it waits for
 * whoever is setting it, the first time too, when there is no row to lock:
 * the second is then told how it stands. `seen` is the `changed_at` the caller
 * showed, for a switch opened again.
 */
export async function changeSwitch(
  client: PoolClient,
  name: IncidentSwitchName,
  paused: boolean,
  actorId: string,
  reason: string,
  seen?: string,
): Promise<SwitchOutcome> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('incident_switch:' || $1::text))`, [
    name,
  ]);
  const { rows } = await client.query<{ paused: boolean; reason: string; changed_at: Date }>(
    `SELECT paused, reason, changed_at FROM incident_switch WHERE name = $1 FOR UPDATE`,
    [name],
  );
  const before = rows[0];
  if ((before?.paused ?? false) === paused) return 'unchanged';
  if (seen !== undefined && before?.changed_at.toISOString() !== seen) return 'stale';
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
}

/** A story taken from every reader, inside the caller's transaction. */
export async function hideStory(
  client: PoolClient,
  storyId: string,
  actorId: string,
  reason: string,
): Promise<HideOutcome> {
  if (!UUID.test(storyId)) return 'no_story';
  const id = storyId.toLowerCase();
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
}

/**
 * A hidden story shown again, inside the caller's transaction. `seen` is the
 * `hidden_at` the caller showed: a story hidden anew since then stays hidden.
 */
export async function showStory(
  client: PoolClient,
  storyId: string,
  actorId: string,
  reason: string,
  seen?: string,
): Promise<ShowOutcome> {
  if (!UUID.test(storyId)) return 'not_hidden';
  const id = storyId.toLowerCase();
  const { rows } = await client.query<{ reason: string; hidden_by: string; hidden_at: Date }>(
    `SELECT reason, hidden_by, hidden_at FROM story_hidden WHERE story_id = $1 FOR UPDATE`,
    [id],
  );
  const was = rows[0];
  if (was === undefined) return 'not_hidden';
  if (seen !== undefined && was.hidden_at.toISOString() !== seen) return 'stale';
  await client.query(`DELETE FROM story_hidden WHERE story_id = $1`, [id]);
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
  return 'shown';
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
