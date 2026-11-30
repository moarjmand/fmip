import type {
  ConsoleChecklist,
  ConsoleChecklistAssignee,
  ConsoleChecklistAuthorKind,
  ConsoleChecklistEventKind,
  ConsoleChecklistItemPatch,
  ConsoleChecklistList,
  ConsoleChecklistStatus,
} from '@fmip/contracts';
import {
  CONSOLE_CHECKLIST_AGENTS,
  CONSOLE_CHECKLIST_AGENTS_LIST,
  CONSOLE_CHECKLIST_LISTS,
  CONSOLE_CHECKLIST_NOTE_MAX,
  CONSOLE_CHECKLIST_REASON_MAX,
  CONSOLE_CHECKLIST_SECTION_TITLE_MAX,
  CONSOLE_CHECKLIST_STATUSES,
  CONSOLE_CHECKLIST_TITLE_MAX,
} from '@fmip/contracts/console';
import { isConsoleUsername } from './console-rules';

/**
 * The pre-launch checklist's pure part (T-1840, D-428): what a person may
 * write -- a new item, a change, a note, a move, a removal with its reason --
 * and which changes a patch makes to an item, as the history records them.
 * T-1994 (D-475): what the agents' team may write from the server's command
 * line -- a plan of sections and items for the `readiness` list, and status
 * changes and notes on any item, each row with its reason -- and the export
 * it reads first. Nothing here touches the database.
 */

export const CHECKLIST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The `rate_limit` row of every checklist write (D-103). */
export const CHECKLIST_CEILING = 'console_checklist';

export type Checked<T> = { ok: true; value: T } | { ok: false; reason: string };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isStatus = (value: unknown): value is ConsoleChecklistStatus =>
  (CONSOLE_CHECKLIST_STATUSES as readonly unknown[]).includes(value);

/** Text trimmed, never rewritten; `null` when it is not text or blank. */
const text = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/** An item's text: trimmed, at most `CONSOLE_CHECKLIST_TITLE_MAX` characters. */
export function checkTitle(value: unknown): Checked<string> {
  const title = text(value);
  if (title === null) return { ok: false, reason: 'An item needs its text.' };
  if (title.length > CONSOLE_CHECKLIST_TITLE_MAX)
    return {
      ok: false,
      reason: `An item's text is at most ${CONSOLE_CHECKLIST_TITLE_MAX} characters.`,
    };
  return { ok: true, value: title };
}

function checkSection(value: unknown): Checked<string> {
  return typeof value === 'string' && CHECKLIST_ID.test(value)
    ? { ok: true, value }
    : { ok: false, reason: 'section_id is a section of the checklist.' };
}

/** A new item: its section and its text. */
export function checkNewItem(body: unknown): Checked<{ section_id: string; title: string }> {
  if (!isObject(body)) return { ok: false, reason: 'An item is an object.' };
  const section = checkSection(body.section_id);
  if (!section.ok) return section;
  const title = checkTitle(body.title);
  if (!title.ok) return title;
  return { ok: true, value: { section_id: section.value, title: title.value } };
}

/**
 * A change to an item: any of its text, section, status and assignee, at
 * least one. The assignee is a console account's id, `'agents'`, or `null`
 * for nobody; whether the account exists is the store's to check.
 */
export function checkItemPatch(body: unknown): Checked<ConsoleChecklistItemPatch> {
  if (!isObject(body)) return { ok: false, reason: 'A change is an object.' };
  const patch: ConsoleChecklistItemPatch = {};
  if (body.title !== undefined) {
    const title = checkTitle(body.title);
    if (!title.ok) return title;
    patch.title = title.value;
  }
  if (body.section_id !== undefined) {
    const section = checkSection(body.section_id);
    if (!section.ok) return section;
    patch.section_id = section.value;
  }
  if (body.status !== undefined) {
    if (!isStatus(body.status))
      return {
        ok: false,
        reason: `status is one of ${CONSOLE_CHECKLIST_STATUSES.join(', ')}.`,
      };
    patch.status = body.status;
  }
  if (body.assignee !== undefined) {
    const assignee = body.assignee;
    if (!(
      assignee === null ||
      assignee === CONSOLE_CHECKLIST_AGENTS ||
      (typeof assignee === 'string' && CHECKLIST_ID.test(assignee))
    ))
      return { ok: false, reason: 'assignee is a console account, agents, or null.' };
    patch.assignee = assignee as ConsoleChecklistAssignee;
  }
  if (Object.keys(patch).length === 0) return { ok: false, reason: 'Nothing to change.' };
  return { ok: true, value: patch };
}

/** A note: its text. */
export function checkNote(body: unknown): Checked<string> {
  if (!isObject(body)) return { ok: false, reason: 'A note is an object.' };
  const note = text(body.body);
  if (note === null) return { ok: false, reason: 'A note needs its text.' };
  if (note.length > CONSOLE_CHECKLIST_NOTE_MAX)
    return { ok: false, reason: `A note is at most ${CONSOLE_CHECKLIST_NOTE_MAX} characters.` };
  return { ok: true, value: note };
}

/** A move one place up or down inside the item's section. */
export function checkMove(body: unknown): Checked<'up' | 'down'> {
  if (!isObject(body) || (body.direction !== 'up' && body.direction !== 'down'))
    return { ok: false, reason: 'direction is up or down.' };
  return { ok: true, value: body.direction };
}

/** A removal says why (rule 10): the reason goes to the audit row and the item's history. */
export function checkRemoval(body: unknown): Checked<string> {
  const reason = isObject(body) ? text(body.reason) : null;
  if (reason === null) return { ok: false, reason: 'Say why the item is removed.' };
  if (reason.length > CONSOLE_CHECKLIST_REASON_MAX)
    return {
      ok: false,
      reason: `A reason is at most ${CONSOLE_CHECKLIST_REASON_MAX} characters.`,
    };
  return { ok: true, value: reason };
}

/** The fields of an item a patch can change, as stored. */
export interface ItemState {
  title: string;
  section_id: string;
  status: ConsoleChecklistStatus;
  assignee: ConsoleChecklistAssignee;
}

export interface ItemChange {
  kind: Extract<ConsoleChecklistEventKind, 'retitled' | 'sectioned' | 'status' | 'assigned'>;
  previous: string | null;
  next: string | null;
}

/** What a patch really changes, one history row per field; a value sent unchanged is no change. */
export function changesOf(before: ItemState, patch: ConsoleChecklistItemPatch): ItemChange[] {
  const changes: ItemChange[] = [];
  if (patch.title !== undefined && patch.title !== before.title)
    changes.push({ kind: 'retitled', previous: before.title, next: patch.title });
  if (patch.section_id !== undefined && patch.section_id !== before.section_id)
    changes.push({ kind: 'sectioned', previous: before.section_id, next: patch.section_id });
  if (patch.status !== undefined && patch.status !== before.status)
    changes.push({ kind: 'status', previous: before.status, next: patch.status });
  if (patch.assignee !== undefined && patch.assignee !== before.assignee)
    changes.push({ kind: 'assigned', previous: before.assignee, next: patch.assignee });
  return changes;
}

// --- The agents' team, from the server's command line (T-1994, D-475) -------

/** The most rows one `checklist-apply` plan holds: a list's import, not a flood. */
export const CHECKLIST_PLAN_MAX = 500;
/** A plan's own name for a section or item it adds, so a later row can point at it. */
const PLAN_REF = /^[a-z0-9][a-z0-9_.-]{0,39}$/i;

/** A section or item named by its id, or by the `ref` an earlier row of the plan gave it. */
export type PlanTarget = { id: string } | { ref: string };
/** Who a new item is for: nobody, the agents' team, or a console account by its username. */
export type PlanAssignee =
  { kind: 'nobody' } | { kind: 'agents' } | { kind: 'person'; username: string };

/** One checked row of a plan; every row carries the reason its audit row keeps. */
export type ChecklistPlanRow =
  | { op: 'add-section'; ref: string | null; title: string; reason: string }
  | {
      op: 'add-item';
      ref: string | null;
      section: PlanTarget;
      title: string;
      assignee: PlanAssignee;
      status: ConsoleChecklistStatus | null;
      note: string | null;
      reason: string;
    }
  | {
      op: 'set';
      item: PlanTarget;
      status: ConsoleChecklistStatus | null;
      note: string | null;
      reason: string;
    };

const ROW_KEYS: Record<ChecklistPlanRow['op'], readonly string[]> = {
  'add-section': ['op', 'ref', 'list', 'title', 'reason'],
  'add-item': ['op', 'ref', 'section', 'title', 'agents', 'assignee', 'status', 'note', 'reason'],
  set: ['op', 'item', 'status', 'note', 'reason'],
};

/** A reason the audit row keeps (rule 10): required, trimmed, at most the removal's length. */
export function checkReason(value: unknown): Checked<string> {
  const reason = text(value);
  if (reason === null) return { ok: false, reason: 'Say why (--reason).' };
  if (reason.length > CONSOLE_CHECKLIST_REASON_MAX)
    return {
      ok: false,
      reason: `A reason is at most ${CONSOLE_CHECKLIST_REASON_MAX} characters.`,
    };
  return { ok: true, value: reason };
}

/** A section's heading: trimmed, at most the column's 200 characters. */
export function checkSectionTitle(value: unknown): Checked<string> {
  const title = text(value);
  if (title === null) return { ok: false, reason: 'A section needs its heading.' };
  if (title.length > CONSOLE_CHECKLIST_SECTION_TITLE_MAX)
    return {
      ok: false,
      reason: `A section's heading is at most ${CONSOLE_CHECKLIST_SECTION_TITLE_MAX} characters.`,
    };
  return { ok: true, value: title };
}

/** The Arabic letters a Persian text is often typed with, as Persian writes them. */
const PERSIAN_LETTERS: Readonly<Record<string, string>> = { ي: 'ی', ى: 'ی', ك: 'ک' };

/**
 * What a re-run of an agents' plan compares a heading, an item's text or a
 * note on (D-475 point 3); the stored text is never rewritten. Two texts a
 * reader cannot tell apart are one: Unicode NFC; the Arabic ي ى ك as the
 * Persian ی ک; the zero-width non-joiner (نیم‌فاصله) as a space, since
 * «می‌شود» and «می شود» are the same words written by two hands; the
 * invisible marks (zero-width space and joiner, the direction marks and
 * isolates, the byte-order mark, the tatweel) dropped; and every run of
 * spaces, no-break spaces, tabs and line ends (CRLF or LF) as one space,
 * trimmed. Letter case, digits and punctuation still count. Pure.
 */
export function textKey(value: string): string {
  return value
    .normalize('NFC')
    .replace(/[\u064A\u0649\u0643]/g, (letter) => PERSIAN_LETTERS[letter]!)
    .replace(/[\u200B\u200D-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u061C\u0640]/g, '')
    .replace(/\u200C/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A status as the command line gives it; absent is no change. */
export function checkStatus(value: unknown): Checked<ConsoleChecklistStatus | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  return isStatus(value)
    ? { ok: true, value }
    : { ok: false, reason: `status is one of ${CONSOLE_CHECKLIST_STATUSES.join(', ')}.` };
}

function checkPlanNote(value: unknown): Checked<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  return checkNote({ body: value });
}

/**
 * A plan for the agents' team (`checklist-apply`, and each single command as
 * a plan of one row): a JSON list of rows, each `add-section` (to `readiness`
 * only), `add-item` (into a section by id, or by the `ref` of an earlier
 * `add-section`) or `set` (an item's status and/or a note). Unknown fields
 * are refused, so a misspelt one is never silently dropped; a row without its
 * own `reason` takes `fallback` (the command's `--reason`). Whether a section
 * is a `readiness` one, an item is live and a username an enabled account is
 * the store's to check, inside the plan's one transaction.
 */
export function checkPlan(raw: unknown, fallback: string | null): Checked<ChecklistPlanRow[]> {
  if (!Array.isArray(raw)) return { ok: false, reason: 'A plan is a JSON list of rows.' };
  if (raw.length === 0) return { ok: false, reason: 'The plan has no rows.' };
  if (raw.length > CHECKLIST_PLAN_MAX)
    return { ok: false, reason: `A plan is at most ${CHECKLIST_PLAN_MAX} rows.` };
  const refs = new Map<string, ChecklistPlanRow['op']>();
  const rows: ChecklistPlanRow[] = [];
  for (const [index, value] of raw.entries()) {
    const checked = checkPlanRow(value, fallback, refs);
    if (!checked.ok) return { ok: false, reason: `row ${index + 1}: ${checked.reason}` };
    const row = checked.value;
    if (row.op !== 'set' && row.ref !== null) refs.set(row.ref, row.op);
    rows.push(row);
  }
  return { ok: true, value: rows };
}

function checkTarget(
  value: unknown,
  field: string,
  wanted: ChecklistPlanRow['op'],
  refs: ReadonlyMap<string, ChecklistPlanRow['op']>,
): Checked<PlanTarget> {
  if (typeof value === 'string' && CHECKLIST_ID.test(value))
    return { ok: true, value: { id: value } };
  if (typeof value === 'string' && refs.get(value) === wanted)
    return { ok: true, value: { ref: value } };
  return {
    ok: false,
    reason: `${field} is an id, or the ref of an earlier ${wanted} row of this plan.`,
  };
}

function checkPlanRow(
  value: unknown,
  fallback: string | null,
  refs: ReadonlyMap<string, ChecklistPlanRow['op']>,
): Checked<ChecklistPlanRow> {
  if (!isObject(value)) return { ok: false, reason: 'A row is an object.' };
  const op = value.op;
  if (op !== 'add-section' && op !== 'add-item' && op !== 'set')
    return { ok: false, reason: 'op is add-section, add-item or set.' };
  const unknown = Object.keys(value).filter((key) => !ROW_KEYS[op].includes(key));
  if (unknown.length > 0) return { ok: false, reason: `${op} has no field ${unknown.join(', ')}.` };
  const reason = checkReason(value.reason ?? fallback);
  if (!reason.ok) return reason;

  let ref: string | null = null;
  if (op !== 'set' && value.ref !== undefined) {
    if (typeof value.ref !== 'string' || !PLAN_REF.test(value.ref) || CHECKLIST_ID.test(value.ref))
      return { ok: false, reason: 'ref is a short name: letters, digits, . _ -, not an id.' };
    if (refs.has(value.ref)) return { ok: false, reason: `ref ${value.ref} is used twice.` };
    ref = value.ref;
  }

  if (op === 'add-section') {
    if (value.list !== undefined && value.list !== CONSOLE_CHECKLIST_AGENTS_LIST)
      return {
        ok: false,
        reason: `The agents add sections only to the ${CONSOLE_CHECKLIST_AGENTS_LIST} list.`,
      };
    const title = checkSectionTitle(value.title);
    if (!title.ok) return title;
    return { ok: true, value: { op, ref, title: title.value, reason: reason.value } };
  }

  const status = checkStatus(value.status);
  if (!status.ok) return status;
  const note = checkPlanNote(value.note);
  if (!note.ok) return note;

  if (op === 'set') {
    const item = checkTarget(value.item, 'item', 'add-item', refs);
    if (!item.ok) return item;
    if (status.value === null && note.value === null)
      return { ok: false, reason: 'set changes the status, adds a note, or both.' };
    return {
      ok: true,
      value: { op, item: item.value, status: status.value, note: note.value, reason: reason.value },
    };
  }

  const section = checkTarget(value.section, 'section', 'add-section', refs);
  if (!section.ok) return section;
  const title = checkTitle(value.title);
  if (!title.ok) return title;
  if (value.agents !== undefined && typeof value.agents !== 'boolean')
    return { ok: false, reason: 'agents is true or false.' };
  if (value.agents === true && value.assignee !== undefined)
    return { ok: false, reason: 'An item is for the agents or for a person, never both.' };
  let assignee: PlanAssignee = { kind: 'nobody' };
  if (value.agents === true) assignee = { kind: 'agents' };
  else if (value.assignee !== undefined) {
    const username = typeof value.assignee === 'string' ? value.assignee.trim().toLowerCase() : '';
    if (!isConsoleUsername(username))
      return { ok: false, reason: "assignee is a console account's username." };
    assignee = { kind: 'person', username };
  }
  return {
    ok: true,
    value: {
      op,
      ref,
      section: section.value,
      title: title.value,
      assignee,
      status: status.value,
      note: note.value,
      reason: reason.value,
    },
  };
}

/** `checklist-export`: what the agents read before they write, every list in the page's order. */
export interface ChecklistExport {
  lists: {
    list: ConsoleChecklistList;
    sections: {
      id: string;
      position: number;
      title: string;
      items: {
        id: string;
        position: number;
        title: string;
        status: ConsoleChecklistStatus;
        /** The console account's username; null for the agents' team or nobody. */
        assignee: string | null;
        /** Given to the agents' team. */
        agents: boolean;
        updated_at: string;
        notes: {
          author_kind: ConsoleChecklistAuthorKind;
          author: string;
          body: string;
          created_at: string;
        }[];
      }[];
    }[];
  }[];
}

/** The checklist as the agents read it: accounts by username, never by id. Pure. */
export function checklistExport(checklist: ConsoleChecklist): ChecklistExport {
  const username = new Map(checklist.people.map((p) => [p.id, p.username]));
  return {
    lists: CONSOLE_CHECKLIST_LISTS.map((list) => ({
      list,
      sections: checklist.sections
        .filter((s) => s.list === list)
        .map((s) => ({
          id: s.id,
          position: s.position,
          title: s.title,
          items: s.items.map((i) => ({
            id: i.id,
            position: i.position,
            title: i.title,
            status: i.status,
            assignee:
              i.assignee === null || i.assignee === CONSOLE_CHECKLIST_AGENTS
                ? null
                : (username.get(i.assignee) ?? i.assignee),
            agents: i.assignee === CONSOLE_CHECKLIST_AGENTS,
            updated_at: i.updated_at,
            notes: i.notes.map((n) => ({
              author_kind: n.author_kind,
              author: n.author,
              body: n.body,
              created_at: n.created_at,
            })),
          })),
        })),
    })),
  };
}
