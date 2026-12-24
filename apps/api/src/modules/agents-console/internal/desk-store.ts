import { Inject, Injectable } from '@nestjs/common';
import type {
  ConsoleDecision,
  ConsoleDesk,
  ConsoleDeskItemKind,
  ConsoleDeskMove,
  ConsoleDeskMoveRequest,
  ConsoleFinding,
  ConsoleMe,
} from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { writeConsoleAudit } from './console-store';
import {
  DESK_MOVE_CEILING,
  type DeskMoveRow,
  type DeskMoves,
  type DeskPlace,
  movesOf,
  needsDecision,
  placeOfDecision,
  placeOfFinding,
} from './desk-rules';

export type DeskMoveOutcome =
  | { kind: 'ok'; move: ConsoleDeskMove }
  /** It is on that desk already: somebody moved it first. */
  | { kind: 'there' }
  /** An answer or a triage waits for the computer: it is decided, not to be handed over. */
  | { kind: 'answered' }
  | { kind: 'limited'; retryAfterSeconds: number };

interface MoveRow {
  item_kind: ConsoleDeskItemKind;
  item_id: string;
  from_desk: ConsoleDesk;
  to_desk: ConsoleDesk;
  note: string | null;
  moved_by: string;
  moved_at: Date;
}

const moveOf = (row: MoveRow): DeskMoveRow => ({
  kind: row.item_kind,
  target: row.item_id,
  from: row.from_desk,
  to: row.to_desk,
  by: row.moved_by,
  at: row.moved_at.toISOString(),
  note: row.note,
});

/** The commands that answer an item and have not come back from the computer. */
const ANSWERED = `(kind = 'decision.answer' OR kind LIKE 'finding.%') AND status IN ('queued', 'taken')`;

/** The moves between the two decision desks (T-2229, D-542): `console_desk_move`. */
@Injectable()
export class PostgresDeskStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** The newest move of every item ever moved, or of one item. */
  async moves(
    item?: { kind: ConsoleDeskItemKind; target: string },
    db: Pool | PoolClient = this.pool,
  ): Promise<DeskMoves> {
    const { rows } = await db.query<MoveRow>(
      `SELECT DISTINCT ON (m.item_kind, m.item_id)
              m.item_kind, m.item_id, m.from_desk, m.to_desk, m.note,
              u.username AS moved_by, m.moved_at
         FROM console_desk_move m JOIN console_user u ON u.id = m.moved_by
        WHERE $1::text IS NULL OR (m.item_kind = $1 AND m.item_id = $2)
        ORDER BY m.item_kind, m.item_id, m.id DESC`,
      [item?.kind ?? null, item?.target ?? null],
    );
    return movesOf(rows.map(moveOf));
  }

  /**
   * Hands an item to the other desk, audited. Under a lock on the item, so
   * two people moving it at once write one row; past the person's hourly
   * ceiling nothing is written.
   */
  async move(
    request: Required<ConsoleDeskMoveRequest>,
    place: (moves: DeskMoves) => DeskPlace,
    actor: ConsoleMe,
  ): Promise<DeskMoveOutcome> {
    return this.transaction(async (client) => {
      const limited = await this.overCeiling(client, actor);
      if (limited !== null) return limited;
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `console_desk_move:${request.kind}:${request.target}`,
      ]);
      const answered = await client.query(
        `SELECT 1 FROM console_command
          WHERE target = $1 AND ${ANSWERED}
            AND (kind = 'decision.answer') = ($2 = 'decision') LIMIT 1`,
        [request.target, request.kind],
      );
      if ((answered.rowCount ?? 0) > 0) return { kind: 'answered' };
      const { desk: from } = place(await this.moves(request, client));
      if (from === request.to) return { kind: 'there' };
      const note = request.note === '' ? null : request.note;
      const { rows } = await client.query<{ moved_at: Date }>(
        `INSERT INTO console_desk_move (item_kind, item_id, from_desk, to_desk, note, moved_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING moved_at`,
        [request.kind, request.target, from, request.to, note, actor.id],
      );
      await writeConsoleAudit(client, {
        actorId: actor.id,
        actorName: actor.username,
        action: 'desk.moved',
        targetType: request.kind,
        targetId: request.target,
        reason: note ?? 'moved to the other desk',
        previous: { desk: from },
        next: { desk: request.to },
      });
      return {
        kind: 'ok',
        move: {
          from,
          to: request.to,
          by: actor.username,
          at: rows[0]!.moved_at.toISOString(),
          note,
        },
      };
    });
  }

  /**
   * What waits on each desk, for the menu (T-2229): the open questions and
   * the undecided critical and major findings with no answer in the queue.
   * Only the few fields the rule reads leave the database, never the whole
   * snapshot; `null` when it cannot be counted (rule 3).
   */
  async waiting(): Promise<Record<ConsoleDesk, number> | null> {
    try {
      const [{ rows }, moves] = await Promise.all([
        this.pool.query<{
          kind: ConsoleDeskItemKind;
          item: ConsoleDecision & ConsoleFinding;
        }>(
          `WITH latest AS (
             SELECT payload FROM console_snapshot ORDER BY generated_at DESC, loaded_at DESC LIMIT 1
           ), items AS (
             SELECT 'decision' AS kind, d AS item
               FROM latest, jsonb_array_elements(
                 CASE WHEN jsonb_typeof(payload -> 'decisions') = 'array'
                      THEN payload -> 'decisions' ELSE '[]'::jsonb END) AS d
              WHERE d ->> 'status' = 'open'
             UNION ALL
             SELECT 'finding', f
               FROM latest, jsonb_array_elements(
                 CASE WHEN jsonb_typeof(payload -> 'findings') = 'array'
                      THEN payload -> 'findings' ELSE '[]'::jsonb END) AS f
              WHERE f ->> 'severity' IN ('critical', 'major')
           )
           SELECT kind, jsonb_build_object(
                    'id', item -> 'id', 'topic', item -> 'topic', 'subject', item -> 'subject',
                    'from', item -> 'from', 'agent', item -> 'agent', 'status', item -> 'status'
                  ) AS item
             FROM items
            WHERE NOT EXISTS (
              SELECT 1 FROM console_command c
               WHERE c.target = item ->> 'id' AND c.status IN ('queued', 'taken')
                 AND CASE items.kind WHEN 'decision' THEN c.kind = 'decision.answer'
                                     ELSE c.kind LIKE 'finding.%' END
            )`,
        ),
        this.moves(),
      ]);
      const waiting: Record<ConsoleDesk, number> = { mostafa: 0, mohammad: 0 };
      for (const { kind, item } of rows) {
        if (kind === 'finding' && !needsDecision(item)) continue;
        const { desk } =
          kind === 'decision' ? placeOfDecision(item, moves) : placeOfFinding(item, moves);
        waiting[desk] += 1;
      }
      return waiting;
    } catch {
      return null;
    }
  }

  private async overCeiling(
    client: PoolClient,
    me: ConsoleMe,
  ): Promise<{ kind: 'limited'; retryAfterSeconds: number } | null> {
    await client.query(`SELECT 1 FROM console_user WHERE id = $1 FOR UPDATE`, [me.id]);
    const { rows } = await client.query<{
      per_hour: number | null;
      used: number;
      retry_after: number;
    }>(
      `SELECT l.per_hour,
              (SELECT count(*) FROM console_desk_move
                WHERE moved_by = $1 AND moved_at >= date_trunc('hour', now()))::int AS used,
              ceil(extract(epoch FROM date_trunc('hour', now()) + interval '1 hour' - now()))::int
                AS retry_after
         FROM (SELECT 1) AS one LEFT JOIN rate_limit l ON l.action = $2`,
      [me.id, DESK_MOVE_CEILING],
    );
    const row = rows[0];
    if (row === undefined || row.per_hour === null || row.used < row.per_hour) return null;
    await client.query(
      `INSERT INTO rate_refusal (action, day, count) VALUES ($1, $2::date, 1)
       ON CONFLICT (action, day) DO UPDATE SET count = rate_refusal.count + 1`,
      [DESK_MOVE_CEILING, new Date().toISOString().slice(0, 10)],
    );
    return { kind: 'limited', retryAfterSeconds: Math.max(1, row.retry_after) };
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
