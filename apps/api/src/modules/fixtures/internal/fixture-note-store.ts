import { Inject, Injectable } from '@nestjs/common';
import type { FixtureNote, FixtureNoteCause, FixtureNoteKind } from '@fmip/contracts';
import { FIXTURE_NOTE_LIMIT } from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';

/** What an editor states: everything a note holds but who and when. */
export interface NoteFields {
  kind: FixtureNoteKind;
  cause: FixtureNoteCause;
  minute: number | null;
  duration_minutes: number | null;
  source_name: string;
  source_url: string;
}

export interface NoteListRow {
  id: string;
  fixture_id: string;
  home: string;
  away: string;
  kickoff_at: Date;
  kind: FixtureNoteKind;
  cause: FixtureNoteCause;
  minute: number | null;
  duration_minutes: number | null;
  source_name: string;
  source_url: string;
  created_at: Date;
  updated_at: Date | null;
  noted_by: string;
  edited_by: string | null;
  withdrawn_by: string | null;
  withdraw_reason: string | null;
  withdrawn_at: Date | null;
}

export type NoteWriteOutcome =
  | { kind: 'written'; id: string }
  | { kind: 'no_fixture' }
  | { kind: 'no_note' }
  | { kind: 'not_started'; status: string }
  | { kind: 'full' }
  | { kind: 'unchanged' }
  | { kind: 'kind_changed'; was: FixtureNoteKind };

interface StoredNote extends NoteFields {
  id: string;
  created_at: Date;
  updated_at: Date | null;
}

/**
 * A stop is told only of a match that has begun: one still to be played (or
 * put off, or called off before a ball was kicked) cannot have been stopped.
 * A moved ground or an empty stand can be announced before kick-off.
 */
const NOT_STARTED = ['scheduled', 'postponed', 'cancelled'];

const COLUMNS = `id, kind, cause, minute, duration_minutes, source_name, source_url, created_at, updated_at`;

/** The note as the audit row keeps it, before or after (rule 10). */
const audited = (note: NoteFields & { id: string }): Record<string, unknown> => ({
  note_id: note.id,
  kind: note.kind,
  cause: note.cause,
  minute: note.minute,
  duration_minutes: note.duration_minutes,
  source_name: note.source_name,
  source_url: note.source_url,
});

const same = (a: NoteFields, b: NoteFields): boolean =>
  a.kind === b.kind &&
  a.cause === b.cause &&
  a.minute === b.minute &&
  a.duration_minutes === b.duration_minutes &&
  a.source_name === b.source_name &&
  a.source_url === b.source_url;

/**
 * An editor's sourced notes on a match (T-1987, D-473). Every write, edit and
 * withdrawal is one transaction with its `audit_log` row (target `fixture`,
 * the note before and after, the editor's reason; rule 10), under the match's
 * row lock so two editors cannot pass `FIXTURE_NOTE_LIMIT` together. A
 * withdrawn note keeps its row and is never shown again.
 */
@Injectable()
export class PostgresFixtureNoteStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** The notes in force on a match, oldest first: what the match centre carries. */
  async shown(fixtureId: string): Promise<FixtureNote[]> {
    const { rows } = await this.pool.query<StoredNote>(
      `SELECT ${COLUMNS} FROM fixture_note
        WHERE fixture_id = $1 AND withdrawn_at IS NULL
        ORDER BY created_at, id`,
      [fixtureId],
    );
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      cause: row.cause,
      minute: row.minute,
      duration_minutes: row.duration_minutes,
      source: { name: row.source_name, url: row.source_url },
      noted_at: row.created_at.toISOString(),
      edited_at: row.updated_at?.toISOString() ?? null,
    }));
  }

  async write(
    fixtureId: string,
    actorId: string,
    fields: NoteFields,
    reason: string,
  ): Promise<NoteWriteOutcome> {
    return this.transaction(async (client) => {
      const refused = await lockFixture(client, fixtureId, fields.kind);
      if (refused !== null) return refused;
      const shown = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM fixture_note
          WHERE fixture_id = $1 AND withdrawn_at IS NULL`,
        [fixtureId],
      );
      if ((shown.rows[0]?.n ?? 0) >= FIXTURE_NOTE_LIMIT) return { kind: 'full' };
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO fixture_note
           (fixture_id, kind, cause, minute, duration_minutes, source_name, source_url, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [
          fixtureId,
          fields.kind,
          fields.cause,
          fields.minute,
          fields.duration_minutes,
          fields.source_name,
          fields.source_url,
          actorId,
        ],
      );
      const id = rows[0]!.id;
      await audit(client, {
        actorId,
        action: 'fixture_note.write',
        fixtureId,
        reason,
        previous: null,
        next: audited({ id, ...fields }),
      });
      return { kind: 'written', id };
    });
  }

  async edit(
    fixtureId: string,
    noteId: string,
    actorId: string,
    fields: NoteFields,
    reason: string,
  ): Promise<NoteWriteOutcome> {
    return this.transaction(async (client) => {
      const refused = await lockFixture(client, fixtureId, fields.kind);
      if (refused !== null) return refused;
      const before = await client.query<StoredNote>(
        `SELECT ${COLUMNS} FROM fixture_note
          WHERE id = $1 AND fixture_id = $2 AND withdrawn_at IS NULL
          FOR UPDATE`,
        [noteId, fixtureId],
      );
      const previous = before.rows[0];
      if (previous === undefined) return { kind: 'no_note' };
      // An edit corrects the details of the same statement; another kind of
      // fact is another note (withdraw this one, write that one).
      if (previous.kind !== fields.kind) return { kind: 'kind_changed', was: previous.kind };
      if (same(previous, fields)) return { kind: 'unchanged' };
      await client.query(
        `UPDATE fixture_note
            SET cause = $2, minute = $3, duration_minutes = $4,
                source_name = $5, source_url = $6, updated_by = $7, updated_at = now()
          WHERE id = $1`,
        [
          noteId,
          fields.cause,
          fields.minute,
          fields.duration_minutes,
          fields.source_name,
          fields.source_url,
          actorId,
        ],
      );
      await audit(client, {
        actorId,
        action: 'fixture_note.edit',
        fixtureId,
        reason,
        previous: audited(previous),
        next: audited({ id: noteId, ...fields }),
      });
      return { kind: 'written', id: noteId };
    });
  }

  /** Withdraws a note in force; false when there is none by that id on that match. */
  async withdraw(
    fixtureId: string,
    noteId: string,
    actorId: string,
    reason: string,
  ): Promise<boolean> {
    return this.transaction(async (client) => {
      const { rows } = await client.query<StoredNote>(
        `UPDATE fixture_note
            SET withdrawn_at = now(), withdrawn_by = $3, withdraw_reason = $4
          WHERE id = $1 AND fixture_id = $2 AND withdrawn_at IS NULL
          RETURNING ${COLUMNS}`,
        [noteId, fixtureId, actorId, reason],
      );
      const withdrawn = rows[0];
      if (withdrawn === undefined) return false;
      await audit(client, {
        actorId,
        action: 'fixture_note.withdraw',
        fixtureId,
        reason,
        previous: audited(withdrawn),
        next: { note_id: noteId, withdrawn: true },
      });
      return true;
    });
  }

  /**
   * The editors' list: the notes in force, or the withdrawn ones, newest
   * first, up to `limit`. Apart, so withdrawn notes never push a note still
   * shown out of the list.
   */
  async list(state: 'shown' | 'withdrawn', limit: number): Promise<NoteListRow[]> {
    const { rows } = await this.pool.query<NoteListRow>(
      `SELECT n.id, n.fixture_id,
              COALESCE(home.name, 'unknown') AS home,
              COALESCE(away.name, 'unknown') AS away,
              f.kickoff_at, n.kind, n.cause, n.minute, n.duration_minutes,
              n.source_name, n.source_url, n.created_at, n.updated_at,
              who.username AS noted_by, ed.username AS edited_by,
              wd.username AS withdrawn_by, n.withdraw_reason, n.withdrawn_at
         FROM fixture_note n
         JOIN fixture f ON f.id = n.fixture_id
         JOIN user_account who ON who.id = n.created_by
         LEFT JOIN user_account ed ON ed.id = n.updated_by
         LEFT JOIN user_account wd ON wd.id = n.withdrawn_by
         LEFT JOIN fixture_participant hp ON hp.fixture_id = f.id AND hp.side = 'home'
         LEFT JOIN team home ON home.id = hp.team_id
         LEFT JOIN fixture_participant ap ON ap.fixture_id = f.id AND ap.side = 'away'
         LEFT JOIN team away ON away.id = ap.team_id
        WHERE (n.withdrawn_at IS NULL) = ($2 = 'shown')
        ORDER BY n.created_at DESC, n.id
        LIMIT $1`,
      [limit, state],
    );
    return rows;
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
 * Locks the match's row; a refusal when there is none or a stop is told of a
 * match not begun. `FOR NO KEY UPDATE` serialises two editors on one match
 * without holding up the foreign-key checks of rows written under it.
 */
async function lockFixture(
  client: PoolClient,
  fixtureId: string,
  kind: FixtureNoteKind,
): Promise<NoteWriteOutcome | null> {
  const fixture = await client.query<{ status: string }>(
    `SELECT status FROM fixture WHERE id = $1 FOR NO KEY UPDATE`,
    [fixtureId],
  );
  const status = fixture.rows[0]?.status;
  if (status === undefined) return { kind: 'no_fixture' };
  if (kind === 'play_stopped' && NOT_STARTED.includes(status))
    return { kind: 'not_started', status };
  return null;
}

async function audit(
  client: PoolClient,
  entry: {
    actorId: string;
    action: string;
    fixtureId: string;
    reason: string;
    previous: Record<string, unknown> | null;
    next: Record<string, unknown>;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
     VALUES ($1, $2, 'fixture', $3, $4, $5::jsonb, $6::jsonb)`,
    [
      entry.actorId,
      entry.action,
      entry.fixtureId,
      entry.reason,
      entry.previous === null ? null : JSON.stringify(entry.previous),
      JSON.stringify(entry.next),
    ],
  );
}
