import { Inject, Injectable } from '@nestjs/common';
import type { CompetitorPageKind, ConsoleMe } from '@fmip/contracts';
import {
  COMPETITOR_STORAGE_MAX_BYTES,
  CONSOLE_REQUEST_TITLE_MAX,
  competitorKeepDays,
} from '@fmip/contracts/console';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import type { ProcessedImage } from '../../../pictures/upload';
import type { FiledRequest } from '../../agents-console/console-request-events.service';
import { ConsoleAudit } from '../../agents-console/console-audit.service';
import { ConsoleRequests } from '../../agents-console/console-requests.service';
import { overCeiling } from '../../console-acting/console-acting.service';
import type {
  ComparisonInput,
  CompetitorInput,
  NoteInput,
  PageChanges,
  PageInput,
  PictureInput,
} from './competitor-rules';
import { addDays } from './competitor-rules';

export const CHANGE_CEILING = 'console_competitor';
export const PICTURE_CEILING = 'console_competitor_picture';

/** Each write's name in the console's audit. A picture added counts under its own ceiling. */
const ADDED = 'competitor.picture_added';
const CHANGES = [
  'competitor.added',
  'competitor.changed',
  'competitor.page_added',
  'competitor.page_changed',
  'competitor.picture_asked',
  'competitor.picture_removed',
  'competitor.note_added',
  'competitor.note_changed',
  'competitor.note_removed',
  'competitor.compared',
  'competitor.comparison_changed',
  'competitor.comparison_removed',
] as const;
type Change = (typeof CHANGES)[number] | typeof ADDED;

/** Where nobody is asked why: the page says what it does, and the row before is kept. */
const PLAIN = 'From the competitors page.';

/** The refusals, as sentences the page words in both its languages. */
export const REFUSED = {
  nameTaken: 'Another competitor has this name.',
  addressTaken: 'This competitor already has this address under the same subject.',
  ours: 'Our own site stays.',
  otherKind: 'This address belongs to another kind of page: add it as a new one.',
  holdsPictures: 'This page still holds pictures: take them away first.',
  linkOnly: 'Only a link is kept for this page, so it takes no picture.',
  putAway: 'This page is put away.',
  rivalAway: 'This competitor is put away: bring it back first.',
  same: 'This very picture is already here.',
  full: 'The room for pictures is full: take some away first.',
  gone: 'This picture is gone already.',
  requested: 'This idea is a request already.',
} as const;

export type Outcome<T> =
  { kind: 'done'; value: T } | { kind: 'missing' } | { kind: 'refused'; reason: string } | Limited;

type Limited = { kind: 'limited'; ceiling: string; retryAfterSeconds: number };

type Step<T> =
  | {
      kind: 'done';
      value: T;
      target: string;
      previous: unknown;
      next?: unknown;
      reason?: string;
    }
  | Not;

/** Why a write is not made. */
type Not = { kind: 'missing' } | { kind: 'refused'; reason: string } | Limited;

const refused = (reason: string): Not => ({ kind: 'refused', reason });

/** A constraint that says the same as one of the sentences. */
const CONSTRAINTS: Record<string, string> = {
  competitor_name_once: REFUSED.nameTaken,
  competitor_page_url_once: REFUSED.addressTaken,
  competitor_us_stays: REFUSED.ours,
  competitor_picture_link_only: REFUSED.linkOnly,
  competitor_page_link_only: REFUSED.holdsPictures,
  competitor_picture_once: REFUSED.same,
};

interface PageRow {
  id: string;
  competitor_id: string;
  kind: CompetitorPageKind;
  mode: string;
  asked_at: Date | null;
  archived_at: Date | null;
}

/**
 * What a console person changes on the competitors page (T-2372 to T-2374,
 * D-620). Every write is one transaction: its ceiling counted, the row read
 * under a lock, the change made and its `console_audit` row written with what
 * was there before (rule 10).
 */
@Injectable()
export class CompetitorWrites {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly audit: ConsoleAudit,
    private readonly requests: ConsoleRequests,
  ) {}

  addCompetitor(input: CompetitorInput, by: ConsoleMe): Promise<Outcome<string>> {
    return this.write<string>('competitor.added', by, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO competitor (name, name_fa, field, summary, main, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [input.name, input.name_fa, input.field, input.summary, input.main, by.id],
      );
      const id = rows[0]!.id;
      return { kind: 'done', value: id, target: id, previous: null, next: input };
    });
  }

  changeCompetitor(
    id: string,
    changes: Partial<CompetitorInput> & { archived?: boolean },
    by: ConsoleMe,
  ): Promise<Outcome<string>> {
    return this.write<string>('competitor.changed', by, async (client) => {
      const { archived, ...columns } = changes;
      const before = await this.locked(client, 'competitor', id);
      if (before === null) return { kind: 'missing' };
      if (archived === true && before['is_us'] === true) return refused(REFUSED.ours);
      const values: Record<string, unknown> = { ...columns };
      // An English sentence that came with the page says something else once the other is rewritten.
      if (columns.summary !== undefined && columns.summary !== before['summary'])
        values['summary_en'] = null;
      if (archived !== undefined) values['archived_at'] = archived ? new Date() : null;
      await this.update(client, 'competitor', id, values);
      return done(id, before, values);
    });
  }

  addPage(competitorId: string, input: PageInput, by: ConsoleMe): Promise<Outcome<string>> {
    return this.write<string>('competitor.page_added', by, async (client) => {
      const owner = await this.locked(client, 'competitor', competitorId);
      if (owner === null) return { kind: 'missing' };
      if (owner['archived_at'] !== null) return refused(REFUSED.rivalAway);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO competitor_page (competitor_id, kind, topic, label, url, mode, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [competitorId, input.kind, input.topic, input.label, input.url, input.mode, by.id],
      );
      const id = rows[0]!.id;
      return { kind: 'done', value: id, target: id, previous: null, next: input };
    });
  }

  changePage(id: string, changes: PageChanges, by: ConsoleMe): Promise<Outcome<string>> {
    return this.write<string>('competitor.page_changed', by, async (client) => {
      const { archived, terms_read: termsRead, ...columns } = changes;
      const before = await this.locked(client, 'competitor_page', id);
      if (before === null) return { kind: 'missing' };
      // The kind decides how long its pictures are kept, so it does not change under them.
      if (columns.kind !== undefined && columns.kind !== before['kind'])
        return refused(REFUSED.otherKind);
      const values: Record<string, unknown> = { ...columns };
      if (termsRead !== undefined) {
        values['terms_read_on'] = termsRead ? new Date().toISOString().slice(0, 10) : null;
        values['terms_read_by'] = termsRead ? by.id : null;
      }
      if (archived !== undefined) values['archived_at'] = archived ? new Date() : null;
      if (columns.mode === 'link_only' || archived === true) {
        values['asked_at'] = null;
        values['asked_by'] = null;
      }
      await this.update(client, 'competitor_page', id, values);
      return done(id, before, values);
    });
  }

  /** Asks for a new picture of a page, or takes the ask back; the next picture ends it. */
  ask(id: string, asked: boolean, by: ConsoleMe): Promise<Outcome<string>> {
    return this.write<string>('competitor.picture_asked', by, async (client) => {
      const { page, not } = await this.openPage(client, id);
      if (page === null) return not;
      await client.query(`UPDATE competitor_page SET asked_at = $2, asked_by = $3 WHERE id = $1`, [
        id,
        asked ? new Date() : null,
        asked ? by.id : null,
      ]);
      return done(id, { asked: page.asked_at !== null }, { asked });
    });
  }

  /**
   * Whether a page takes one more picture of this person now, asked before a
   * byte of it is read: the page and its kind, or why not.
   */
  async room(id: string, by: ConsoleMe): Promise<Outcome<CompetitorPageKind>> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // The person first and the page unlocked: every write locks in that order,
      // so two pictures added at once wait for each other and never cross.
      const wait = await overCeiling(client, by, PICTURE_CEILING, [ADDED]);
      if (wait !== null) {
        // The refusal is counted (T-811), so this much is kept.
        await client.query('COMMIT');
        return { kind: 'limited', ceiling: PICTURE_CEILING, retryAfterSeconds: wait };
      }
      const { rows } = await client.query<PageRow>(`SELECT * FROM competitor_page WHERE id = $1`, [
        id,
      ]);
      const { page, not } = await this.opened(client, rows[0] ?? null);
      if (page === null) return not;
      if ((await this.stored(client)) >= COMPETITOR_STORAGE_MAX_BYTES) return refused(REFUSED.full);
      return { kind: 'done', value: page.kind };
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  }

  /** The row of a picture whose files are written already. */
  addPicture(
    pageId: string,
    pictureId: string,
    input: PictureInput,
    { full, thumb }: ProcessedImage,
    by: ConsoleMe,
  ): Promise<Outcome<string>> {
    return this.write<string>(ADDED, by, async (client) => {
      const { page, not } = await this.openPage(client, pageId);
      if (page === null) return not;
      // Two pictures at once are counted one after the other, so neither slips past the room.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('competitor_picture_storage'))`);
      const bytes = full.bytes.length + thumb.bytes.length;
      if ((await this.stored(client)) + bytes > COMPETITOR_STORAGE_MAX_BYTES)
        return refused(REFUSED.full);
      await client.query(
        `INSERT INTO competitor_picture
           (id, page_id, device, seen_on, note, added_by, expires_on, byte_size, width, height,
            sha256, thumb_byte_size, thumb_width, thumb_height)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          pictureId,
          pageId,
          input.device,
          input.seen_on,
          input.note,
          by.id,
          addDays(input.seen_on, competitorKeepDays(page.kind)),
          full.bytes.length,
          full.width,
          full.height,
          full.sha256,
          thumb.bytes.length,
          thumb.width,
          thumb.height,
        ],
      );
      await client.query(
        `UPDATE competitor_page SET asked_at = NULL, asked_by = NULL WHERE id = $1`,
        [pageId],
      );
      return {
        kind: 'done',
        value: pictureId,
        target: pictureId,
        previous: null,
        next: { page_id: pageId, ...input, bytes },
      };
    });
  }

  /** Takes a picture away: its files go after this has committed. */
  removePicture(id: string, reason: string, by: ConsoleMe): Promise<Outcome<{ pageId: string }>> {
    return this.write<{ pageId: string }>('competitor.picture_removed', by, async (client) => {
      const before = await this.locked(client, 'competitor_picture', id);
      if (before === null) return { kind: 'missing' };
      if (before['removed_at'] !== null) return refused(REFUSED.gone);
      await client.query(
        `UPDATE competitor_picture SET removed_at = now(), removed_by = $2, removed_why = $3
          WHERE id = $1`,
        [id, by.id, reason],
      );
      return {
        kind: 'done',
        value: { pageId: before['page_id'] as string },
        target: id,
        previous: { page_id: before['page_id'], note: before['note'], sha256: before['sha256'] },
        reason,
      };
    });
  }

  addNote(pictureId: string, input: NoteInput, by: ConsoleMe): Promise<Outcome<string>> {
    return this.write<string>('competitor.note_added', by, async (client) => {
      if ((await this.locked(client, 'competitor_picture', pictureId)) === null)
        return { kind: 'missing' };
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO competitor_note
           (picture_id, kind, body, area_x, area_y, area_w, area_h, written_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          pictureId,
          input.kind,
          input.body,
          input.area?.x ?? null,
          input.area?.y ?? null,
          input.area?.w ?? null,
          input.area?.h ?? null,
          by.id,
        ],
      );
      const id = rows[0]!.id;
      return { kind: 'done', value: id, target: id, previous: null, next: input };
    });
  }

  /**
   * An idea becomes a teammate request, once: the request and the note's name
   * for it are one transaction, so a refusal leaves neither, and a second press
   * (or the other person's open list) is told that it is one already.
   */
  async requestFrom(id: string, seen: string, by: ConsoleMe): Promise<Outcome<string>> {
    let filed: FiledRequest | null = null;
    const outcome = await this.write<string>('competitor.note_changed', by, async (client) => {
      const note = await this.locked(client, 'competitor_note', id);
      if (note === null) return { kind: 'missing' };
      if (note['request_id'] !== null) return refused(REFUSED.requested);
      const body = note['body'] as string;
      const made = await this.requests.file(
        client,
        {
          title: [...body].slice(0, CONSOLE_REQUEST_TITLE_MAX).join(''),
          body: `${body}\n\n${seen}`,
          priority: 'normal',
        },
        by,
      );
      if (made.kind === 'limited') return made;
      filed = made.request;
      await this.update(client, 'competitor_note', id, { request_id: made.request.id });
      return {
        kind: 'done',
        value: made.request.id,
        target: id,
        previous: { request_id: null },
        next: { request_id: made.request.id },
      };
    });
    if (outcome.kind === 'done' && filed !== null) this.requests.told(filed);
    return outcome;
  }

  removeNote(id: string, by: ConsoleMe): Promise<Outcome<string>> {
    return this.removeRow('competitor.note_removed', 'competitor_note', id, by);
  }

  compare(input: ComparisonInput, by: ConsoleMe): Promise<Outcome<string>> {
    return this.write<string>('competitor.compared', by, async (client) => {
      const known = await client.query(
        `SELECT 1 FROM competitor_picture
          WHERE id = ANY($1::uuid[]) AND removed_at IS NULL
            AND expires_on > (now() AT TIME ZONE 'UTC')::date`,
        [input.pictures],
      );
      if (known.rowCount !== input.pictures.length) return refused(REFUSED.gone);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO competitor_comparison (title, conclusion, created_by)
         VALUES ($1, $2, $3) RETURNING id`,
        [input.title, input.conclusion, by.id],
      );
      const id = rows[0]!.id;
      await client.query(
        `INSERT INTO competitor_comparison_picture (comparison_id, position, picture_id)
         SELECT $1, t.position, t.id FROM unnest($2::uuid[]) WITH ORDINALITY AS t (id, position)`,
        [id, input.pictures],
      );
      return { kind: 'done', value: id, target: id, previous: null, next: input };
    });
  }

  changeComparison(
    id: string,
    changes: { title?: string; conclusion?: string | null },
    by: ConsoleMe,
  ): Promise<Outcome<string>> {
    return this.write<string>('competitor.comparison_changed', by, async (client) => {
      const before = await this.locked(client, 'competitor_comparison', id);
      if (before === null) return { kind: 'missing' };
      await this.update(client, 'competitor_comparison', id, changes);
      return done(id, before, changes);
    });
  }

  removeComparison(id: string, by: ConsoleMe): Promise<Outcome<string>> {
    return this.removeRow('competitor.comparison_removed', 'competitor_comparison', id, by);
  }

  /**
   * Marks the pictures past their day, and answers which files may stay: the
   * daily pass deletes the rest. No person did it, so the audit names the job.
   */
  async expire(now: Date): Promise<{ expired: number; keep: { id: string; page_id: string }[] }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ id: string }>(
        `UPDATE competitor_picture SET removed_at = $1::timestamptz, removed_why = 'expired'
          WHERE removed_at IS NULL AND expires_on <= ($1::timestamptz AT TIME ZONE 'UTC')::date
          RETURNING id`,
        [now],
      );
      if (rows.length > 0)
        await this.audit.write(client, {
          actorId: null,
          actorName: 'automation',
          action: 'competitor.pictures_expired',
          targetType: 'competitor_picture',
          targetId: rows[0]!.id,
          reason: 'Past the day the pictures are kept to (D-620).',
          previous: { pictures: rows.map((row) => row.id) },
        });
      const kept = await client.query<{ id: string; page_id: string }>(
        `SELECT id, page_id FROM competitor_picture WHERE removed_at IS NULL`,
      );
      await client.query('COMMIT');
      return { expired: rows.length, keep: kept.rows };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  // --- The parts ---------------------------------------------------------------

  private async write<T>(
    action: Change,
    by: ConsoleMe,
    step: (client: PoolClient) => Promise<Step<T>>,
  ): Promise<Outcome<T>> {
    const [ceiling, counted] =
      action === ADDED ? [PICTURE_CEILING, [ADDED]] : [CHANGE_CEILING, CHANGES];
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const wait = await overCeiling(client, by, ceiling, counted);
      if (wait !== null) {
        await client.query('COMMIT');
        return { kind: 'limited', ceiling, retryAfterSeconds: wait };
      }
      const outcome = await step(client);
      if (outcome.kind !== 'done') {
        // Nothing is written before a refusal but the count of an hour's ceiling.
        await client.query(outcome.kind === 'limited' ? 'COMMIT' : 'ROLLBACK');
        return outcome;
      }
      await this.audit.write(client, {
        actorId: by.id,
        actorName: by.username,
        action,
        targetType: TARGETS[action],
        targetId: outcome.target,
        reason: outcome.reason ?? PLAIN,
        previous: outcome.previous,
        ...(outcome.next === undefined ? {} : { next: outcome.next }),
      });
      await client.query('COMMIT');
      return { kind: 'done', value: outcome.value };
    } catch (error) {
      await client.query('ROLLBACK');
      const constraint = (error as { constraint?: string }).constraint;
      const sentence = constraint === undefined ? undefined : CONSTRAINTS[constraint];
      if (sentence !== undefined) return refused(sentence);
      throw error;
    } finally {
      client.release();
    }
  }

  private async locked(
    client: PoolClient,
    table: Table,
    id: string,
  ): Promise<Record<string, unknown> | null> {
    const { rows } = await client.query<Record<string, unknown>>(
      `SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`,
      [id],
    );
    return rows[0] ?? null;
  }

  /** Columns come from the checks' own names, never from a body's. */
  private async update(
    client: PoolClient,
    table: Table,
    id: string,
    values: Record<string, unknown>,
  ): Promise<void> {
    const names = Object.keys(values);
    await client.query(
      `UPDATE ${table} SET ${names.map((name, i) => `${name} = $${i + 2}`).join(', ')} WHERE id = $1`,
      [id, ...Object.values(values)],
    );
  }

  /** A page that takes pictures, locked; or why it does not. */
  private async openPage(client: PoolClient, id: string): Promise<Opened> {
    return this.opened(
      client,
      (await this.locked(client, 'competitor_page', id)) as PageRow | null,
    );
  }

  /** Whether a page takes pictures now, or why it does not. */
  private async opened(client: PoolClient, page: PageRow | null): Promise<Opened> {
    const not = (why: Not): Opened => ({ page: null, not: why });
    if (page === null) return not({ kind: 'missing' });
    if (page.archived_at !== null) return not(refused(REFUSED.putAway));
    if (page.mode === 'link_only') return not(refused(REFUSED.linkOnly));
    if (await this.away(client, page.competitor_id)) return not(refused(REFUSED.rivalAway));
    return { page, not: null };
  }

  private async away(client: PoolClient, competitorId: string): Promise<boolean> {
    const { rows } = await client.query<{ away: boolean }>(
      `SELECT archived_at IS NOT NULL AS away FROM competitor WHERE id = $1`,
      [competitorId],
    );
    return rows[0]?.away === true;
  }

  private async stored(client: PoolClient): Promise<number> {
    const { rows } = await client.query<{ bytes: string }>(
      `SELECT coalesce(sum(byte_size + thumb_byte_size), 0)::text AS bytes
         FROM competitor_picture WHERE removed_at IS NULL`,
    );
    return Number(rows[0]!.bytes);
  }

  private removeRow(
    action: Change,
    table: 'competitor_note' | 'competitor_comparison',
    id: string,
    by: ConsoleMe,
  ): Promise<Outcome<string>> {
    return this.write<string>(action, by, async (client) => {
      const before = await this.locked(client, table, id);
      if (before === null) return { kind: 'missing' };
      // What a comparison held goes with it, so the record names the pictures.
      const pictures =
        table === 'competitor_comparison'
          ? (
              await client.query<{ picture_id: string }>(
                `SELECT picture_id FROM competitor_comparison_picture
                  WHERE comparison_id = $1 ORDER BY position`,
                [id],
              )
            ).rows.map((row) => row.picture_id)
          : undefined;
      await client.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
      return {
        kind: 'done',
        value: id,
        target: id,
        previous: pictures === undefined ? before : { ...before, pictures },
      };
    });
  }
}

type Opened = { page: PageRow; not: null } | { page: null; not: Not };

type Table =
  | 'competitor'
  | 'competitor_page'
  | 'competitor_picture'
  | 'competitor_note'
  | 'competitor_comparison';

const TARGETS: Record<Change, Table> = {
  'competitor.added': 'competitor',
  'competitor.changed': 'competitor',
  'competitor.page_added': 'competitor_page',
  'competitor.page_changed': 'competitor_page',
  'competitor.picture_asked': 'competitor_page',
  'competitor.picture_added': 'competitor_picture',
  'competitor.picture_removed': 'competitor_picture',
  'competitor.note_added': 'competitor_note',
  'competitor.note_changed': 'competitor_note',
  'competitor.note_removed': 'competitor_note',
  'competitor.compared': 'competitor_comparison',
  'competitor.comparison_changed': 'competitor_comparison',
  'competitor.comparison_removed': 'competitor_comparison',
};

/** A change of an existing row: what it said before, of the columns that changed. */
function done(
  id: string,
  before: Record<string, unknown>,
  values: Record<string, unknown>,
): Step<string> {
  return {
    kind: 'done',
    value: id,
    target: id,
    previous: Object.fromEntries(Object.keys(values).map((name) => [name, before[name] ?? null])),
    next: values,
  };
}
