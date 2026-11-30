/**
 * The pre-launch checklist's Postgres store (T-1840, D-428): sections, items,
 * notes and each item's history, every change a person makes with its
 * `console_audit` row and previous value in the same transaction (rule 10).
 * T-1994 (D-475): the agents' team writes through the same steps from the
 * server's command line (`applyAgentsPlan`), as `agents (server)` with the
 * operator's reason, a whole plan in one transaction; a row whose section,
 * item or note is already there (or was, for an item a person removed) is
 * skipped and named, so a plan run again writes only what is new.
 */
import { Inject, Injectable } from '@nestjs/common';
import type {
  ConsoleChecklist,
  ConsoleChecklistAssignee,
  ConsoleChecklistAuthorKind,
  ConsoleChecklistEvent,
  ConsoleChecklistItem,
  ConsoleChecklistItemPatch,
  ConsoleChecklistList,
  ConsoleChecklistNote,
  ConsoleChecklistPerson,
  ConsoleChecklistSection,
  ConsoleChecklistStatus,
  ConsoleMe,
} from '@fmip/contracts';
import {
  CONSOLE_CHECKLIST_AGENTS,
  CONSOLE_CHECKLIST_AGENTS_LIST,
  CONSOLE_CHECKLIST_LISTS,
} from '@fmip/contracts/console';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import {
  CHECKLIST_CEILING,
  type ChecklistPlanRow,
  type ItemChange,
  type ItemState,
  type PlanTarget,
  changesOf,
  textKey,
} from './checklist-rules';
import { writeConsoleAudit } from './console-store';

export type ChecklistOutcome =
  | { kind: 'ok'; item: ConsoleChecklistItem }
  | { kind: 'missing' }
  | { kind: 'refused'; reason: string }
  | { kind: 'limited'; retryAfterSeconds: number };

type RemoveOutcome = { kind: 'ok' } | Exclude<ChecklistOutcome, { kind: 'ok' }>;

/**
 * Who writes: a console account through the routes, or the agents' team from
 * the server's command line with the operator's reason (D-475).
 */
type ChecklistActor =
  { kind: 'person'; me: ConsoleMe } | { kind: 'agents'; reason: string; by: string | null };

/** The audit trail's name for the agents' team at the server's command line (cf. `set-owner (server)`). */
export const AGENTS_AUDIT_NAME = 'agents (server)';

/** With `--by`, which session or agent ran the command: `agents/<by> (server)`. */
export const agentsAuditName = (by: string | null): string =>
  by === null ? AGENTS_AUDIT_NAME : `agents/${by} (server)`;

/** What one row of an agents' plan did: the section or item, and what it wrote. */
export interface PlanStep {
  row: number;
  op: ChecklistPlanRow['op'];
  id: string;
  ref: string | null;
  /**
   * `section`, `created`, `status`, `assigned`, `note` for what it wrote;
   * `already` when the row's section or item is there (nothing written, `id`
   * is the one there), `already_removed` when a person removed that item,
   * `item_removed` for a `set` on a removed item, `note_already` when a note
   * from the agents on the item already says it; empty when nothing changed.
   */
  wrote: string[];
  /** A skipped row: what it carried (`status`, `assignee`, `note`) that the item does not show. */
  not_applied?: string[];
}

/** The item an `add-item` row finds already in its section. */
interface ThereItem {
  id: string;
  removed: boolean;
  status: ConsoleChecklistStatus;
  assignee_id: string | null;
  assigned_agents: boolean;
}

export type PlanOutcome =
  | { kind: 'ok'; dryRun: boolean; steps: PlanStep[] }
  | { kind: 'refused'; row: number; reason: string };

type StepOutcome =
  { kind: 'ok'; step: Omit<PlanStep, 'row'> } | { kind: 'refused'; reason: string };

interface ItemRow {
  id: string;
  section_id: string;
  position: number;
  title: string;
  status: ConsoleChecklistStatus;
  assignee_id: string | null;
  assigned_agents: boolean;
  updated_at: Date;
  updated_by: string | null;
  updated_by_agents: boolean;
}

const ITEM_COLUMNS = `i.id, i.section_id, i.position, i.title, i.status, i.assignee_id,
  i.assigned_agents, i.updated_at, u.display_name AS updated_by, i.updated_by_agents`;
const ITEM_FROM = 'console_checklist_item i LEFT JOIN console_user u ON u.id = i.updated_by';

const assigneeOf = (
  row: Pick<ItemRow, 'assignee_id' | 'assigned_agents'>,
): ConsoleChecklistAssignee => (row.assigned_agents ? CONSOLE_CHECKLIST_AGENTS : row.assignee_id);

const stateOf = (row: ItemRow): ItemState => ({
  title: row.title,
  section_id: row.section_id,
  status: row.status,
  assignee: assigneeOf(row),
});

/** The audit row's picture of an item: what a person can change, never bookkeeping. */
const auditOf = (row: ItemRow) => ({ ...stateOf(row), position: row.position });

/** A note's or event's author as the page shows it: the account's name, or `agents`. */
const byOf = (
  agents: boolean,
  name: string | null,
): { kind: ConsoleChecklistAuthorKind; name: string } =>
  agents
    ? { kind: 'agents', name: CONSOLE_CHECKLIST_AGENTS }
    : { kind: 'person', name: name ?? '?' };

const actorIdOf = (actor: ChecklistActor): string | null =>
  actor.kind === 'person' ? actor.me.id : null;

/** The audit row's actor and reason: the person and the change's own words, or the agents and the operator's reason. */
const auditBy = (actor: ChecklistActor, reason: string) =>
  actor.kind === 'person'
    ? { actorId: actor.me.id, actorName: actor.me.username, reason }
    : { actorId: null, actorName: agentsAuditName(actor.by), reason: actor.reason };

@Injectable()
export class PostgresChecklistStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** The three lists: sections in order, their live items with notes and history, and the people. */
  async checklist(): Promise<ConsoleChecklist> {
    const [sections, items, people] = await Promise.all([
      this.pool.query<{ id: string; list: ConsoleChecklistList; position: number; title: string }>(
        `SELECT id, list, position, title FROM console_checklist_section ORDER BY list, position`,
      ),
      this.pool.query<ItemRow>(
        `SELECT ${ITEM_COLUMNS} FROM ${ITEM_FROM}
          WHERE i.deleted_at IS NULL ORDER BY i.section_id, i.position, i.created_at, i.id`,
      ),
      this.pool.query<ConsoleChecklistPerson>(
        `SELECT id, username, display_name, owner, disabled_at IS NULL AS enabled
           FROM console_user ORDER BY owner DESC, created_at, username`,
      ),
    ]);
    const full = await this.withDetail(this.pool, items.rows);
    const bySection = new Map<string, ConsoleChecklistItem[]>();
    for (const item of full) {
      const list = bySection.get(item.section_id) ?? [];
      list.push(item);
      bySection.set(item.section_id, list);
    }
    const order = (list: ConsoleChecklistList) => CONSOLE_CHECKLIST_LISTS.indexOf(list);
    const result: ConsoleChecklistSection[] = sections.rows
      .sort((a, b) => order(a.list) - order(b.list) || a.position - b.position)
      .map((s) => ({ ...s, items: bySection.get(s.id) ?? [] }));
    return { sections: result, people: people.rows };
  }

  /** A new item at the end of its section. */
  async createItem(
    input: { section_id: string; title: string },
    me: ConsoleMe,
  ): Promise<ChecklistOutcome> {
    const actor: ChecklistActor = { kind: 'person', me };
    return this.transaction(async (client) => {
      const limited = await this.overCeiling(client, me);
      if (limited !== null) return limited;
      if (!(await this.sectionList(client, input.section_id))) return { kind: 'missing' };
      const id = await this.insertItem(client, input, actor);
      return { kind: 'ok', item: await this.itemById(client, id) };
    });
  }

  /**
   * Changes an item's text, section, status or assignee: one history row per
   * field that really changes, one audit row with the whole before and after.
   * A patch that changes nothing writes nothing.
   */
  async patchItem(
    id: string,
    patch: ConsoleChecklistItemPatch,
    me: ConsoleMe,
  ): Promise<ChecklistOutcome> {
    return this.transaction(async (client) => {
      const limited = await this.overCeiling(client, me);
      if (limited !== null) return limited;
      const outcome = await this.applyPatch(client, id, patch, { kind: 'person', me });
      if (outcome.kind !== 'ok') return outcome;
      return { kind: 'ok', item: await this.itemById(client, id) };
    });
  }

  /** Swaps an item with its neighbour in its section; at either end nothing moves. */
  async moveItem(id: string, direction: 'up' | 'down', me: ConsoleMe): Promise<ChecklistOutcome> {
    const actor: ChecklistActor = { kind: 'person', me };
    return this.transaction(async (client) => {
      const limited = await this.overCeiling(client, me);
      if (limited !== null) return limited;
      const before = await this.liveForUpdate(client, id);
      if (before === null) return { kind: 'missing' };
      // Every live item of the section in its order, locked, numbered again
      // from 1 so two items with one position (an old add) still move.
      const { rows } = await client.query<{ id: string }>(
        `SELECT id FROM console_checklist_item
          WHERE section_id = $1 AND deleted_at IS NULL
          ORDER BY position, created_at, id FOR UPDATE`,
        [before.section_id],
      );
      const ids = rows.map((r) => r.id);
      const at = ids.indexOf(id);
      const to = direction === 'up' ? at - 1 : at + 1;
      if (at < 0 || to < 0 || to >= ids.length)
        return { kind: 'ok', item: await this.itemById(client, id) };
      [ids[at], ids[to]] = [ids[to]!, ids[at]!];
      await client.query(
        `UPDATE console_checklist_item i SET position = o.n
           FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, n)
          WHERE i.id = o.id AND i.position IS DISTINCT FROM o.n::int`,
        [ids],
      );
      await this.touch(client, id, actor);
      await this.event(client, id, actor, 'moved', String(at + 1), String(to + 1));
      await writeConsoleAudit(client, {
        ...auditBy(actor, `moved ${direction}`),
        action: 'checklist.item_moved',
        targetType: 'checklist_item',
        targetId: id,
        previous: { section_id: before.section_id, place: at + 1 },
        next: { section_id: before.section_id, place: to + 1 },
      });
      return { kind: 'ok', item: await this.itemById(client, id) };
    });
  }

  /** Removes an item from the lists; its row, notes and history stay for the audit trail. */
  async removeItem(id: string, reason: string, me: ConsoleMe): Promise<RemoveOutcome> {
    const actor: ChecklistActor = { kind: 'person', me };
    return this.transaction(async (client) => {
      const limited = await this.overCeiling(client, me);
      if (limited !== null) return limited;
      const before = await this.liveForUpdate(client, id);
      if (before === null) return { kind: 'missing' };
      await client.query(`UPDATE console_checklist_item SET deleted_at = now() WHERE id = $1`, [
        id,
      ]);
      await this.touch(client, id, actor);
      await this.event(client, id, actor, 'removed', before.title, reason);
      await writeConsoleAudit(client, {
        ...auditBy(actor, reason),
        action: 'checklist.item_removed',
        targetType: 'checklist_item',
        targetId: id,
        previous: auditOf(before),
      });
      return { kind: 'ok' };
    });
  }

  /** Adds a note to a live item, with its author and time. */
  async addNote(id: string, body: string, me: ConsoleMe): Promise<ChecklistOutcome> {
    return this.transaction(async (client) => {
      const limited = await this.overCeiling(client, me);
      if (limited !== null) return limited;
      if (!(await this.insertNote(client, id, body, { kind: 'person', me })))
        return { kind: 'missing' };
      return { kind: 'ok', item: await this.itemById(client, id) };
    });
  }

  /**
   * The agents' team's plan (T-1994, D-475), from the server's command line:
   * every row in one transaction through the same steps as the routes, each
   * change with its history row and its `console_audit` row as
   * `agents (server)` with the row's reason. Sections are added only to
   * `readiness` and items only into a `readiness` section. One row refused
   * refuses the whole plan and nothing is written; `dryRun` runs every row
   * and rolls back, so the database's own checks are part of the dry run.
   *
   * A re-run is safe (D-475 point 3), compared on `textKey` (spacing, line
   * ends, NFC, Arabic letters, zero-width marks): under the plan's lock an
   * `add-section` whose heading a `readiness` section has is skipped
   * (`already`); an `add-item` whose text an item of that section has or had
   * when it was created is skipped (`already`, or `already_removed` when a
   * person removed it: a re-run never brings it back), and what the row
   * carried that the item does not show is named in `not_applied`; a `set`
   * on a removed item is skipped (`item_removed`); a note any note from the
   * agents on that item already says is not written again (`note_already`).
   * Later rows' refs point at the id that is there. `by` names the session or
   * agent in the audit's actor. Not held to the `console_checklist` ceiling,
   * which counts a console account's writes through the routes (D-475 point 4).
   */
  async applyAgentsPlan(
    rows: readonly ChecklistPlanRow[],
    dryRun: boolean,
    by: string | null = null,
  ): Promise<PlanOutcome> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // One plan at a time: a section's place is the list's last plus one,
      // and what a row finds already there cannot change under it.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('console_checklist_agents'))`);
      const refs = new Map<string, string>();
      const steps: PlanStep[] = [];
      for (const [index, row] of rows.entries()) {
        const outcome = await this.agentsRow(client, row, refs, by);
        if (outcome.kind === 'refused') {
          await client.query('ROLLBACK');
          return { kind: 'refused', row: index + 1, reason: outcome.reason };
        }
        if (outcome.step.ref !== null) refs.set(outcome.step.ref, outcome.step.id);
        steps.push({ row: index + 1, ...outcome.step });
      }
      await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
      return { kind: 'ok', dryRun, steps };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async agentsRow(
    client: PoolClient,
    row: ChecklistPlanRow,
    refs: ReadonlyMap<string, string>,
    by: string | null,
  ): Promise<StepOutcome> {
    const actor: ChecklistActor = { kind: 'agents', reason: row.reason, by };
    const target = (t: PlanTarget): string | null => ('id' in t ? t.id : (refs.get(t.ref) ?? null));

    if (row.op === 'add-section') {
      const key = textKey(row.title);
      const { rows: sections } = await client.query<{ id: string; title: string }>(
        `SELECT id, title FROM console_checklist_section WHERE list = $1 ORDER BY position`,
        [CONSOLE_CHECKLIST_AGENTS_LIST],
      );
      const there = sections.find((s) => textKey(s.title) === key);
      if (there !== undefined)
        return { kind: 'ok', step: { op: row.op, id: there.id, ref: row.ref, wrote: ['already'] } };
      const id = await this.insertSection(client, row.title, actor);
      return { kind: 'ok', step: { op: row.op, id, ref: row.ref, wrote: ['section'] } };
    }

    if (row.op === 'add-item') {
      const sectionId = target(row.section);
      const list = sectionId === null ? null : await this.sectionList(client, sectionId);
      if (sectionId === null || list === null)
        return { kind: 'refused', reason: 'No such section.' };
      if (list !== CONSOLE_CHECKLIST_AGENTS_LIST)
        return {
          kind: 'refused',
          reason: `The agents add items only to a ${CONSOLE_CHECKLIST_AGENTS_LIST} section; this one is in ${list}.`,
        };
      const there = await this.itemThere(client, sectionId, row.title);
      if (there !== null) {
        const notApplied = await this.notApplied(client, row, there);
        return {
          kind: 'ok',
          step: {
            op: row.op,
            id: there.id,
            ref: row.ref,
            wrote: [there.removed ? 'already_removed' : 'already'],
            ...(notApplied.length > 0 ? { not_applied: notApplied } : {}),
          },
        };
      }
      let assignee: ConsoleChecklistAssignee | undefined;
      if (row.assignee.kind === 'agents') assignee = CONSOLE_CHECKLIST_AGENTS;
      if (row.assignee.kind === 'person') {
        const id = await this.enabledUser(client, row.assignee.username);
        if (id === null)
          return {
            kind: 'refused',
            reason: `No enabled console account ${row.assignee.username}.`,
          };
        assignee = id;
      }
      const id = await this.insertItem(client, { section_id: sectionId, title: row.title }, actor);
      const wrote = ['created'];
      const patch: ConsoleChecklistItemPatch = {};
      if (row.status !== null) patch.status = row.status;
      if (assignee !== undefined) patch.assignee = assignee;
      if (Object.keys(patch).length > 0) {
        const patched = await this.applyPatch(client, id, patch, actor);
        if (patched.kind === 'refused') return patched;
        if (patched.kind === 'missing') return { kind: 'refused', reason: 'The new item is gone.' };
        wrote.push(...patched.changes.map((c) => c.kind));
      }
      if (row.note !== null) {
        await this.insertNote(client, id, row.note, actor);
        wrote.push('note');
      }
      return { kind: 'ok', step: { op: row.op, id, ref: row.ref, wrote } };
    }

    const id = target(row.item);
    const found =
      id === null
        ? undefined
        : (
            await client.query<{ removed: boolean }>(
              `SELECT deleted_at IS NOT NULL AS removed FROM console_checklist_item WHERE id = $1`,
              [id],
            )
          ).rows[0];
    if (id === null || found === undefined)
      return { kind: 'refused', reason: 'No such checklist item.' };
    if (found.removed) {
      // A person removed it since: what the row carried is named, never written.
      const carried = [
        ...(row.status !== null ? ['status'] : []),
        ...(row.note !== null ? ['note'] : []),
      ];
      return {
        kind: 'ok',
        step: { op: row.op, id, ref: null, wrote: ['item_removed'], not_applied: carried },
      };
    }
    const wrote: string[] = [];
    if (row.status !== null) {
      const patched = await this.applyPatch(client, id, { status: row.status }, actor);
      if (patched.kind === 'missing')
        return { kind: 'refused', reason: `No live checklist item ${id}.` };
      if (patched.kind === 'refused') return patched;
      wrote.push(...patched.changes.map((c) => c.kind));
    }
    if (row.note !== null) {
      if (await this.agentsNoteThere(client, id, row.note)) wrote.push('note_already');
      else if (!(await this.insertNote(client, id, row.note, actor)))
        return { kind: 'refused', reason: `No live checklist item ${id}.` };
      else wrote.push('note');
    }
    return { kind: 'ok', step: { op: row.op, id, ref: null, wrote } };
  }

  /**
   * The item of a section an `add-item` row names, live or removed: by its
   * text now or the text it was created with (a person's retitle does not
   * make a re-run add the old text again), compared on `textKey`. A live one
   * wins over a removed one.
   */
  private async itemThere(
    client: PoolClient,
    sectionId: string,
    title: string,
  ): Promise<ThereItem | null> {
    const key = textKey(title);
    const { rows } = await client.query<ThereItem & { title: string; created: string | null }>(
      `SELECT i.id, i.title, i.deleted_at IS NOT NULL AS removed, i.status, i.assignee_id,
              i.assigned_agents,
              (SELECT e.next FROM console_checklist_event e
                WHERE e.item_id = i.id AND e.kind = 'created'
                ORDER BY e.created_at, e.id LIMIT 1) AS created
         FROM console_checklist_item i
        WHERE i.section_id = $1
        ORDER BY i.deleted_at IS NOT NULL, i.position, i.created_at, i.id`,
      [sectionId],
    );
    return (
      rows.find(
        (r) => textKey(r.title) === key || (r.created !== null && textKey(r.created) === key),
      ) ?? null
    );
  }

  /** What a skipped `add-item` row carried that the item there does not show. */
  private async notApplied(
    client: PoolClient,
    row: Extract<ChecklistPlanRow, { op: 'add-item' }>,
    there: ThereItem,
  ): Promise<string[]> {
    const fields: string[] = [];
    if (row.status !== null && (there.removed || there.status !== row.status))
      fields.push('status');
    if (row.assignee.kind !== 'nobody') {
      const wanted =
        row.assignee.kind === 'agents'
          ? CONSOLE_CHECKLIST_AGENTS
          : await this.enabledUser(client, row.assignee.username);
      if (there.removed || wanted === null || wanted !== assigneeOf(there)) fields.push('assignee');
    }
    if (
      row.note !== null &&
      (there.removed || !(await this.agentsNoteThere(client, there.id, row.note)))
    )
      fields.push('note');
    return fields;
  }

  /** Whether any note from the agents on the item already says this, compared on `textKey`. */
  private async agentsNoteThere(
    client: PoolClient,
    itemId: string,
    body: string,
  ): Promise<boolean> {
    const key = textKey(body);
    const { rows } = await client.query<{ body: string }>(
      `SELECT body FROM console_checklist_note WHERE item_id = $1 AND author_agents`,
      [itemId],
    );
    return rows.some((r) => textKey(r.body) === key);
  }

  private async enabledUser(client: PoolClient, username: string): Promise<string | null> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM console_user WHERE username = $1 AND disabled_at IS NULL`,
      [username],
    );
    return rows[0]?.id ?? null;
  }

  // --- Reading ---------------------------------------------------------------

  private async itemById(db: Pool | PoolClient, id: string): Promise<ConsoleChecklistItem> {
    const { rows } = await db.query<ItemRow>(
      `SELECT ${ITEM_COLUMNS} FROM ${ITEM_FROM} WHERE i.id = $1`,
      [id],
    );
    return (await this.withDetail(db, rows))[0]!;
  }

  /** Items with their notes and history, oldest first, each by its author's display name or the agents. */
  private async withDetail(
    db: Pool | PoolClient,
    rows: readonly ItemRow[],
  ): Promise<ConsoleChecklistItem[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [notes, events] = await Promise.all([
      db.query<{
        id: string;
        item_id: string;
        author_agents: boolean;
        author: string | null;
        body: string;
        created_at: Date;
      }>(
        `SELECT n.id, n.item_id, n.author_agents, u.display_name AS author, n.body, n.created_at
           FROM console_checklist_note n LEFT JOIN console_user u ON u.id = n.author_id
          WHERE n.item_id = ANY($1::uuid[]) ORDER BY n.created_at, n.id`,
        [ids],
      ),
      db.query<{
        item_id: string;
        kind: ConsoleChecklistEvent['kind'];
        actor_agents: boolean;
        actor: string | null;
        previous: string | null;
        next: string | null;
        created_at: Date;
      }>(
        `SELECT e.item_id, e.kind, e.actor_agents, u.display_name AS actor, e.previous, e.next,
                e.created_at
           FROM console_checklist_event e LEFT JOIN console_user u ON u.id = e.actor_id
          WHERE e.item_id = ANY($1::uuid[]) ORDER BY e.created_at, e.id`,
        [ids],
      ),
    ]);
    const notesOf = new Map<string, ConsoleChecklistNote[]>();
    for (const n of notes.rows) {
      const by = byOf(n.author_agents, n.author);
      const list = notesOf.get(n.item_id) ?? [];
      list.push({
        id: n.id,
        author_kind: by.kind,
        author: by.name,
        body: n.body,
        created_at: n.created_at.toISOString(),
      });
      notesOf.set(n.item_id, list);
    }
    const historyOf = new Map<string, ConsoleChecklistEvent[]>();
    for (const e of events.rows) {
      const by = byOf(e.actor_agents, e.actor);
      const list = historyOf.get(e.item_id) ?? [];
      list.push({
        kind: e.kind,
        actor_kind: by.kind,
        actor: by.name,
        previous: e.previous,
        next: e.next,
        created_at: e.created_at.toISOString(),
      });
      historyOf.set(e.item_id, list);
    }
    return rows.map((row) => ({
      id: row.id,
      section_id: row.section_id,
      position: row.position,
      title: row.title,
      status: row.status,
      assignee: assigneeOf(row),
      updated_at: row.updated_at.toISOString(),
      updated_by: row.updated_by_agents ? CONSOLE_CHECKLIST_AGENTS : row.updated_by,
      updated_by_kind: row.updated_by_agents ? 'agents' : row.updated_by === null ? null : 'person',
      notes: notesOf.get(row.id) ?? [],
      history: historyOf.get(row.id) ?? [],
    }));
  }

  // --- Writing ---------------------------------------------------------------

  /** A new section at the end of the agents' list, with its audit row (D-475: `readiness` only). */
  private async insertSection(
    client: PoolClient,
    title: string,
    actor: ChecklistActor,
  ): Promise<string> {
    const list = CONSOLE_CHECKLIST_AGENTS_LIST;
    const { rows } = await client.query<{ id: string; position: number }>(
      `INSERT INTO console_checklist_section (list, position, title, created_by_agents)
       SELECT $1, coalesce(max(position), 0) + 1, $2, $3
         FROM console_checklist_section WHERE list = $1
       RETURNING id, position`,
      [list, title, actor.kind === 'agents'],
    );
    const { id, position } = rows[0]!;
    await writeConsoleAudit(client, {
      ...auditBy(actor, 'section added'),
      action: 'checklist.section_created',
      targetType: 'checklist_section',
      targetId: id,
      next: { list, position, title },
    });
    return id;
  }

  /** A new item at the end of its section, its `created` history row and its audit row. */
  private async insertItem(
    client: PoolClient,
    input: { section_id: string; title: string },
    actor: ChecklistActor,
  ): Promise<string> {
    const position = await this.nextPosition(client, input.section_id);
    const agents = actor.kind === 'agents';
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO console_checklist_item
         (section_id, position, title, created_by, updated_by, created_by_agents, updated_by_agents)
       VALUES ($1, $2, $3, $4, $4, $5, $5) RETURNING id`,
      [input.section_id, position, input.title, actorIdOf(actor), agents],
    );
    const id = rows[0]!.id;
    await this.event(client, id, actor, 'created', null, input.title);
    await writeConsoleAudit(client, {
      ...auditBy(actor, 'item added'),
      action: 'checklist.item_created',
      targetType: 'checklist_item',
      targetId: id,
      next: { ...input, position },
    });
    return id;
  }

  /** The patch's steps inside the caller's transaction: what really changed, or why not. */
  private async applyPatch(
    client: PoolClient,
    id: string,
    patch: ConsoleChecklistItemPatch,
    actor: ChecklistActor,
  ): Promise<
    | { kind: 'ok'; changes: ItemChange[] }
    | { kind: 'missing' }
    | { kind: 'refused'; reason: string }
  > {
    const before = await this.liveForUpdate(client, id);
    if (before === null) return { kind: 'missing' };
    const changes = changesOf(stateOf(before), patch);
    if (changes.length === 0) return { kind: 'ok', changes };

    let position = before.position;
    for (const change of changes) {
      if (change.kind === 'sectioned') {
        if ((await this.sectionList(client, change.next!)) === null)
          return { kind: 'refused', reason: 'No such section.' };
        position = await this.nextPosition(client, change.next!);
      }
      if (
        change.kind === 'assigned' &&
        change.next !== null &&
        change.next !== CONSOLE_CHECKLIST_AGENTS
      ) {
        const { rowCount } = await client.query(
          `SELECT 1 FROM console_user WHERE id = $1 AND disabled_at IS NULL`,
          [change.next],
        );
        if (rowCount === 0) return { kind: 'refused', reason: 'No such console account.' };
      }
    }
    const after = { ...stateOf(before), ...patch };
    await client.query(
      `UPDATE console_checklist_item
          SET title = $1, section_id = $2, position = $3, status = $4,
              assignee_id = $5, assigned_agents = $6
        WHERE id = $7`,
      [
        after.title,
        after.section_id,
        position,
        after.status,
        after.assignee === CONSOLE_CHECKLIST_AGENTS ? null : after.assignee,
        after.assignee === CONSOLE_CHECKLIST_AGENTS,
        id,
      ],
    );
    await this.touch(client, id, actor);
    for (const change of changes)
      await this.event(client, id, actor, change.kind, change.previous, change.next);
    await writeConsoleAudit(client, {
      ...auditBy(actor, `changed ${changes.map((c) => c.kind).join(', ')}`),
      action: 'checklist.item_changed',
      targetType: 'checklist_item',
      targetId: id,
      previous: auditOf(before),
      next: { ...after, position },
    });
    return { kind: 'ok', changes };
  }

  /** A note on a live item and its audit row; false when there is no such item. */
  private async insertNote(
    client: PoolClient,
    id: string,
    body: string,
    actor: ChecklistActor,
  ): Promise<boolean> {
    const before = await this.liveForUpdate(client, id);
    if (before === null) return false;
    const { rows } = await client.query<{ id: string }>(
      // clock_timestamp(), as the history: two notes of one plan keep their order.
      `INSERT INTO console_checklist_note (item_id, author_id, author_agents, body, created_at)
       VALUES ($1, $2, $3, $4, clock_timestamp()) RETURNING id`,
      [id, actorIdOf(actor), actor.kind === 'agents', body],
    );
    await writeConsoleAudit(client, {
      ...auditBy(actor, 'note added'),
      action: 'checklist.note_added',
      targetType: 'checklist_item',
      targetId: id,
      ...(actor.kind === 'agents' ? { previous: auditOf(before) } : {}),
      next: { note_id: rows[0]!.id, body },
    });
    return true;
  }

  /** Who changed the item last: the account, or the agents (never both, a CHECK). */
  private async touch(client: PoolClient, id: string, actor: ChecklistActor): Promise<void> {
    await client.query(
      `UPDATE console_checklist_item SET updated_by = $2, updated_by_agents = $3 WHERE id = $1`,
      [id, actorIdOf(actor), actor.kind === 'agents'],
    );
  }

  private async liveForUpdate(client: PoolClient, id: string): Promise<ItemRow | null> {
    const { rows } = await client.query<ItemRow>(
      `SELECT ${ITEM_COLUMNS} FROM ${ITEM_FROM}
        WHERE i.id = $1 AND i.deleted_at IS NULL FOR UPDATE OF i`,
      [id],
    );
    return rows[0] ?? null;
  }

  /** The list a section is in, or null when there is no such section. */
  private async sectionList(client: PoolClient, id: string): Promise<ConsoleChecklistList | null> {
    const { rows } = await client.query<{ list: ConsoleChecklistList }>(
      `SELECT list FROM console_checklist_section WHERE id = $1`,
      [id],
    );
    return rows[0]?.list ?? null;
  }

  private async nextPosition(client: PoolClient, sectionId: string): Promise<number> {
    const { rows } = await client.query<{ next: number }>(
      `SELECT coalesce(max(position), 0) + 1 AS next FROM console_checklist_item
        WHERE section_id = $1 AND deleted_at IS NULL`,
      [sectionId],
    );
    return rows[0]!.next;
  }

  private async event(
    client: PoolClient,
    itemId: string,
    actor: ChecklistActor,
    kind: ConsoleChecklistEvent['kind'],
    previous: string | null,
    next: string | null,
  ): Promise<void> {
    await client.query(
      // clock_timestamp(), not now(): the rows of one change keep the order they were written in.
      `INSERT INTO console_checklist_event (item_id, actor_id, actor_agents, kind, previous, next, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp())`,
      [itemId, actorIdOf(actor), actor.kind === 'agents', kind, previous, next],
    );
  }

  /**
   * The `console_checklist` ceiling: the person's changes and notes in the
   * current clock hour, with the person's row locked so two writes at once
   * count one after the other; a refusal is counted in `rate_refusal`
   * (T-811). A missing `rate_limit` row means no ceiling.
   */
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
              ((SELECT count(*) FROM console_checklist_event
                 WHERE actor_id = $1 AND created_at >= date_trunc('hour', now()))
               + (SELECT count(*) FROM console_checklist_note
                   WHERE author_id = $1 AND created_at >= date_trunc('hour', now())))::int AS used,
              ceil(extract(epoch FROM date_trunc('hour', now()) + interval '1 hour' - now()))::int
                AS retry_after
         FROM (SELECT 1) AS one LEFT JOIN rate_limit l ON l.action = $2`,
      [me.id, CHECKLIST_CEILING],
    );
    const row = rows[0];
    if (row === undefined || row.per_hour === null || row.used < row.per_hour) return null;
    await client.query(
      `INSERT INTO rate_refusal (action, day, count) VALUES ($1, $2::date, 1)
       ON CONFLICT (action, day) DO UPDATE SET count = rate_refusal.count + 1`,
      [CHECKLIST_CEILING, new Date().toISOString().slice(0, 10)],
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
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
