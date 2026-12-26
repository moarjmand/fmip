import 'reflect-metadata';
import { readFile, stat } from 'node:fs/promises';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { ConsoleChecklistStatus, ConsoleRequestStatus } from '@fmip/contracts';
import { CONSOLE_CHECKLIST_AGENTS_LIST } from '@fmip/contracts/console';
import { DatabaseModule } from '../database/database.module';
import { AgentsConsoleModule } from '../modules/agents-console/agents-console.module';
import {
  CHECKLIST_ID,
  checkPlan,
  checkReason,
  checkSectionTitle,
  checkStatus,
  checkTitle,
  checklistExport,
} from '../modules/agents-console/internal/checklist-rules';
import {
  type PlanOutcome,
  PostgresChecklistStore,
} from '../modules/agents-console/internal/checklist-store';
import {
  INVITATION_DAYS,
  MESSAGE_ID,
  REASON_MAX,
  SNAPSHOT_MAX_BYTES,
  checkBoardChanges,
  checkCard,
  checkSnapshot,
  consoleTokenText,
  isConsoleUsername,
  outcomeText,
  replyText,
} from '../modules/agents-console/internal/console-rules';
import { checkImport } from '../modules/agents-console/internal/calendar-rules';
import { PostgresCalendarStore } from '../modules/agents-console/internal/calendar-store';
import {
  type AccountOutcome,
  type LinkOutcome,
  PostgresConsoleStore,
} from '../modules/agents-console/internal/console-store';
import {
  REQUEST_ID,
  RESULT_STATUSES,
  type ResultStatus,
  checkStatusFilter,
  questionText,
  resultText,
} from '../modules/agents-console/internal/request-rules';
import {
  PostgresRequestStore,
  type RequestOutcome,
} from '../modules/agents-console/internal/request-store';
import {
  REQUEST_IMAGE_FILES,
  type RequestImageFiles,
} from '../modules/agents-console/internal/request-image-files';
import { IMAGE_ID } from '../modules/agents-console/internal/request-images';
import { hashToken, newToken, sessionSecretFromEnv } from '../modules/identity/identity.service';
import { leaveWhenWritten } from './leave';

/**
 * The agents console's server side that has no route (T-1696, T-1697,
 * D-340), from a terminal on the server or over `ssh fmip-prod`:
 *
 *     docker compose exec -T api node dist/cli/agents-console.js invite --name "Mostafa"
 *     ... load-snapshot < snapshot.json
 *     ... take-commands [--with triage]
 *     ... finish-command --id <uuid> --status done|failed < outcome.txt
 *     ... import-board --as <username> < cards.json
 *     ... update-board --as <username> < changes.json
 *     ... import-calendar --as <username> < calendar.json
 *     ... edit-event --id <uuid> --as <username> < changes.json
 *     ... take-messages
 *     ... post-reply --message <uuid> --status answered|failed < reply.txt
 *     ... list-requests [--status <status>]
 *     ... request-result --id <uuid> --status in_progress|done|cancelled < result.txt
 *     ... request-ask --id <uuid> < question.txt
 *     ... request-image --id <image-uuid> [--thumb]
 *     ... set-owner --username <name> --reason "why"
 *     ... disable-user --name <username> --by <operator> --reason "why"
 *     ... enable-user --name <username> --by <operator> --reason "why"
 *     ... end-sessions --name <username> --by <operator> --reason "why"
 *     ... link-member --name <username> --member <site username> --by <operator> --reason "why"
 *     ... unlink-member --name <username> --by <operator> --reason "why"
 *     ... checklist-export
 *     ... checklist-set --item <uuid> [--status <status>] [--note-file <path>|-] --reason "why"
 *           [--by <label>] [--dry-run]
 *     ... checklist-add-section --list readiness --title "<heading>" --reason "why" [--by <label>]
 *           [--dry-run]
 *     ... checklist-add-item --section <uuid> --title "<text>" [--agents | --assignee <username>]
 *           [--status <status>] [--note-file <path>|-] --reason "why" [--by <label>] [--dry-run]
 *     ... checklist-apply --plan <path>|- [--reason "why"] [--by <label>] [--dry-run]
 *
 * `invite` prints a one-time link to `$CONSOLE_URL/invite/<token>` (D-341), or
 * `https://$CONSOLE_HOST/invite/<token>` when that is unset,
 * open for three days; only the link holds the token. `load-snapshot` reads
 * the computer's snapshot from standard input, checks it and stores it with
 * an open security finding's detail removed. `take-commands` prints the
 * queued commands as JSON and marks them taken (a finding's triage, T-1907,
 * only `--with triage`: for a publisher from before it they stay queued); `finish-command` writes one's
 * outcome back, read from standard input (T-1878: never from the arguments, so
 * no shell on the way expands it; `--outcome "text"`, the form before, is
 * refused since T-2116). `import-board` moves the project board's cards from its
 * claude.ai page once (T-1700): a JSON list of cards, each with its old id as
 * `source_ref`, so running it again adds none twice. `import-calendar`
 * (T-1788, D-391) moves the calendar's events from the same page once (each
 * by its old id, `source_ref`, never added twice or overwritten) and writes
 * the subscriptions list by key, which is also how a later change to a
 * renewal reaches the console: `{ events: [...], subscriptions: [...] }`.
 * `edit-event` (T-2226) changes a calendar event already there: the fields
 * given replace its own, the rest stay, and the audit keeps the previous ones.
 *
 * The chat with the agents (T-1722, D-350): `take-messages` prints the queued
 * messages, each with its conversation, as JSON and marks them answering;
 * `post-reply` stores the agent's reply, read from standard input (never
 * from the arguments, so no shell quoting touches it), or with `failed` why
 * there is none.
 *
 * Teammate requests (T-1728, D-354), for Claude in the maintainer's own
 * chat: `list-requests` prints the requests (newest first, or one status),
 * each with its decision and history, and the counts, as JSON;
 * `request-result` writes the result box and the status, authored as the
 * agent; `request-ask` puts a question for the teammate on a request and
 * makes it `waiting_decision`. Both read their text from standard input.
 * A request is data: these commands write what Claude did, they never run
 * anything a request says.
 *
 * Pictures on a request (T-1731, D-357): `list-requests` lists each
 * request's `images` (id, position, caption, type, size, dimensions, sha256);
 * `request-image` prints one picture's stored bytes (or with `--thumb` its
 * thumbnail) as base64 on one line, so the bytes cross `ssh` as plain text
 * whatever the terminal does to binary. The publisher decodes it and checks
 * the sha256 against the list. A picture is data like the text.
 *
 * The console's owner (T-1836, D-427 point 6): `set-owner` makes one enabled
 * account the owner -- the maintainer, who alone changes a social post kind's
 * level (the publisher's key is either console person's, D-427 as built) --
 * taking it from any other, audited as `console.owner_set`. No route can do
 * this.
 *
 * Closing an account without SQL (T-1880): `disable-user` refuses the
 * account's sign-in, ends every session it has at once and calls off what it
 * had asked of the maintainer's computer that is not done yet: its queued
 * commands, its messages to the agents with no answer yet, and the run marks
 * it put on teammate requests (a command the computer already took, and an
 * agent run already started, it cannot stop). Closing the owner's account is
 * not refused; the command says the console is left without a usable owner
 * and how to mend that. `enable-user` opens it again (the person signs in
 * anew); `end-sessions` ends an enabled account's sessions only.
 * Each names who ran it (`--by`, the operator at the terminal, not a console
 * account) and why, and writes one `console_audit` row with what it was
 * before. `invite` is audited too (`console.invitation_created`: who for and
 * until when, never the token). No route can do any of these.
 *
 * Acting on the site's members (T-2289, D-575): `link-member` puts the site
 * account of the same person, an active administrator, behind a console
 * account; from then on that person's actions on `/members` are made in its
 * name. `unlink-member` takes it away, and the pages are for reading again; it
 * works on a disabled account too, whose link `enable-user` would bring back.
 *
 * The pre-launch checklist, written by the agents' team (T-1994, D-475):
 * `checklist-export` prints every list, its sections and live items (id,
 * status, assignee by username, the agents flag, text) with their notes, as
 * JSON -- read it before writing. `checklist-set` changes one item's status
 * and/or adds a note (notes are immutable); `checklist-add-section` adds a
 * section, only to the `readiness` list («بازبینی تیم پیش از راه‌اندازی»);
 * `checklist-add-item` adds an item, only into a `readiness` section, for
 * nobody, the agents (`--agents`) or a console account (`--assignee`).
 * `checklist-apply` runs a plan, a JSON list of rows, all or nothing:
 *
 *     [{ "op": "add-section", "ref": "data", "title": "...", "reason": "..." },
 *      { "op": "add-item", "ref": "d1", "section": "data", "title": "...", "agents": true,
 *        "status": "in_progress", "note": "..." },
 *      { "op": "set", "item": "<uuid>|d1", "status": "done", "note": "..." }]
 *
 * (`section` and `item` are an id or the `ref` of an earlier row; a row's
 * `reason` replaces `--reason`; an unknown field refuses the plan; at most
 * 500 rows). Every command is a plan of one or more rows in one transaction,
 * through the store's own steps and the routes' rules (titles 500 characters,
 * a section's heading 200, notes 2000, a reason 300): each change with its
 * `console_checklist_event` row and a `console_audit` row as
 * `agents (server)` -- `agents/<label> (server)` with `--by`, which session
 * or agent ran it (e.g. `--by engineering-session`) -- with the item before
 * and after and the reason. One row refused writes nothing (exit 1,
 * `row N: why`); `--dry-run` runs everything and rolls back. Running a plan
 * again is safe (after an ssh drop, say), compared on `textKey` (spacing, line
 * ends, the half-space as a space, Arabic ي/ك, NFC): an `add-section` whose
 * heading a `readiness` section has, and an `add-item` whose text an item of
 * that section has or was created with, are skipped (`already`, or
 * `already_removed` for an item a person removed, which is never brought
 * back); a `set` on a removed item is skipped (`item_removed`); a note any
 * note from the agents on the item already says is not written again
 * (`note_already`). What a skipped row carried that the item does not show is
 * listed in `not_applied` (`checklist-set` applies it if still wanted). A flag
 * a command does not take, or a flag's value that is itself a flag
 * (`--reason --dry-run`), is refused before anything runs. Notes and plans are
 * read from a file in the container or from standard input (`-`), never from
 * the arguments. These writes are not held to the `console_checklist`
 * ceiling, which counts a console account's writes through the routes. Each
 * prints what it wrote as JSON: the counts, the rows already there or
 * removed, `not_applied`, and per row its id and `section`, `created`,
 * `status`, `assigned`, `note`, `already`, `already_removed`,
 * `item_removed`, `note_already`.
 */

export type ConsoleCliArgs =
  | { kind: 'invite'; name: string }
  | { kind: 'load-snapshot' }
  | { kind: 'take-commands'; triage: boolean }
  | {
      kind: 'finish-command';
      id: string;
      status: 'done' | 'failed';
    }
  | { kind: 'import-board' | 'update-board'; as: string }
  | { kind: 'import-calendar'; as: string }
  | { kind: 'edit-event'; id: string; as: string }
  | { kind: 'take-messages' }
  | { kind: 'post-reply'; id: string; status: 'answered' | 'failed' }
  | { kind: 'list-requests'; status: ConsoleRequestStatus | null }
  | { kind: 'request-result'; id: string; status: ResultStatus }
  | { kind: 'request-ask'; id: string }
  | { kind: 'request-image'; id: string; thumb: boolean }
  | { kind: 'set-owner'; username: string; reason: string }
  | { kind: AccountCommand; username: string; by: string; reason: string }
  | {
      kind: LinkCommand;
      username: string;
      /** The site account's username; null to take the link away. */
      member: string | null;
      by: string;
      reason: string;
    }
  | { kind: 'checklist-export' }
  | {
      kind: 'checklist-set';
      item: string;
      status: ConsoleChecklistStatus | null;
      /** A path in the container, or `-` for standard input. */
      noteFile: string | null;
      reason: string;
      by: string | null;
      dryRun: boolean;
    }
  | {
      kind: 'checklist-add-section';
      title: string;
      reason: string;
      by: string | null;
      dryRun: boolean;
    }
  | {
      kind: 'checklist-add-item';
      section: string;
      title: string;
      agents: boolean;
      assignee: string | null;
      status: ConsoleChecklistStatus | null;
      noteFile: string | null;
      reason: string;
      by: string | null;
      dryRun: boolean;
    }
  | {
      kind: 'checklist-apply';
      plan: string;
      reason: string | null;
      by: string | null;
      dryRun: boolean;
    }
  | { kind: 'error'; message: string };

type AccountCommand = 'disable-user' | 'enable-user' | 'end-sessions';
type LinkCommand = 'link-member' | 'unlink-member';

/** The flags that take no value, per command. */
const SWITCHES: Readonly<Record<string, readonly string[]>> = {
  'request-image': ['--thumb'],
  'checklist-set': ['--dry-run'],
  'checklist-add-section': ['--dry-run'],
  'checklist-add-item': ['--agents', '--dry-run'],
  'checklist-apply': ['--dry-run'],
};
/**
 * The flags with a value each checklist command takes (T-1994): any other is
 * refused, so a misspelt one (`--asignee`) is never silently dropped (D-475).
 */
const CHECKLIST_FLAGS: Readonly<Record<string, readonly string[]>> = {
  'checklist-export': [],
  'checklist-set': ['--item', '--status', '--note-file', '--reason', '--by'],
  'checklist-add-section': ['--list', '--title', '--reason', '--by'],
  'checklist-add-item': [
    '--section',
    '--title',
    '--assignee',
    '--status',
    '--note-file',
    '--reason',
    '--by',
  ],
  'checklist-apply': ['--plan', '--reason', '--by'],
};
/** `--by`: which session or agent ran a checklist command, as the audit names it. */
const BY_LABEL = /^[a-z0-9][a-z0-9._-]{0,59}$/i;
/** The operator's name as the audit keeps it. */
const OPERATOR_MAX = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The operator's arguments, or what is wrong with them. Pure, for tests. */
export function parseConsoleArgs(argv: string[]): ConsoleCliArgs {
  const [command, ...given] = argv;
  // A switch (`--thumb`, `--agents`, `--dry-run`) takes no value; every other flag one.
  const switchable = SWITCHES[command ?? ''] ?? [];
  const switches = new Set<string>();
  const flags = new Map<string, string>();
  for (let i = 0; i < given.length;) {
    const flag = given[i] ?? '';
    if (switchable.includes(flag)) {
      switches.add(flag.slice(2));
      i += 1;
      continue;
    }
    const known = CHECKLIST_FLAGS[command ?? ''];
    if (known !== undefined && !known.includes(flag))
      return { kind: 'error', message: `${flag} is not a flag of ${command}.` };
    const value = given[i + 1];
    // A value that is itself a flag (`--reason --dry-run`) means the value was forgotten.
    if (!flag.startsWith('--') || value === undefined || value.startsWith('--'))
      return { kind: 'error', message: `${flag} needs a value.` };
    flags.set(flag.slice(2), value);
    i += 2;
  }
  const thumb = switches.has('thumb');
  const dryRun = switches.has('dry-run');
  // A checklist command's `--by` is a short label; the account commands' is the operator's name.
  const rawBy = flags.get('by')?.trim();
  if (CHECKLIST_FLAGS[command ?? ''] !== undefined && rawBy !== undefined && !BY_LABEL.test(rawBy))
    return {
      kind: 'error',
      message: '--by: who runs it, a short label (letters, digits, . _ -), up to 60 characters.',
    };
  const by = rawBy ?? null;
  switch (command) {
    case 'invite': {
      const name = flags.get('name')?.trim() ?? '';
      if (name === '' || name.length > 60)
        return { kind: 'error', message: '--name: who the invitation is for.' };
      return { kind: 'invite', name };
    }
    case 'load-snapshot':
      return { kind: 'load-snapshot' };
    case 'take-commands':
      // T-1907: a finding's triage is handed over only to a publisher that asks for it.
      return { kind: 'take-commands', triage: flags.get('with') === 'triage' };
    case 'import-board':
    case 'update-board': {
      const as = flags.get('as')?.trim().toLowerCase() ?? '';
      if (as === '')
        return { kind: 'error', message: '--as: the console account the cards are changed as.' };
      return { kind: command, as };
    }
    case 'import-calendar': {
      const as = flags.get('as')?.trim().toLowerCase() ?? '';
      if (as === '')
        return { kind: 'error', message: '--as: the console account the events are filed under.' };
      return { kind: 'import-calendar', as };
    }
    case 'edit-event': {
      const id = flags.get('id') ?? '';
      const as = flags.get('as')?.trim().toLowerCase() ?? '';
      if (!UUID.test(id)) return { kind: 'error', message: '--id: the event id.' };
      if (as === '')
        return { kind: 'error', message: '--as: the console account the edit is filed under.' };
      return { kind: 'edit-event', id, as };
    }
    case 'finish-command': {
      const id = flags.get('id') ?? '';
      const status = flags.get('status');
      // T-2116: the form before T-1878 is refused, so no outcome comes through a shell's arguments.
      if (flags.has('outcome'))
        return {
          kind: 'error',
          message: '--outcome is no longer read (T-1878): give the outcome on standard input.',
        };
      if (!UUID.test(id)) return { kind: 'error', message: '--id: the command id.' };
      if (status !== 'done' && status !== 'failed')
        return { kind: 'error', message: '--status: done or failed.' };
      return { kind: 'finish-command', id, status };
    }
    case 'take-messages':
      return { kind: 'take-messages' };
    case 'post-reply': {
      const id = flags.get('message') ?? '';
      const status = flags.get('status');
      if (!MESSAGE_ID.test(id)) return { kind: 'error', message: '--message: the message id.' };
      if (status !== 'answered' && status !== 'failed')
        return { kind: 'error', message: '--status: answered or failed.' };
      return { kind: 'post-reply', id, status };
    }
    case 'list-requests': {
      const status = flags.get('status') ?? null;
      const checked = checkStatusFilter(status ?? undefined);
      if (!checked.ok)
        return {
          kind: 'error',
          message: '--status: new, in_progress, waiting_decision, decided, done or cancelled.',
        };
      return { kind: 'list-requests', status: checked.value };
    }
    case 'request-result': {
      const id = flags.get('id') ?? '';
      const status = flags.get('status');
      if (!REQUEST_ID.test(id)) return { kind: 'error', message: '--id: the request id.' };
      if (!(RESULT_STATUSES as readonly (string | undefined)[]).includes(status))
        return { kind: 'error', message: '--status: in_progress, done or cancelled.' };
      return { kind: 'request-result', id, status: status as ResultStatus };
    }
    case 'request-ask': {
      const id = flags.get('id') ?? '';
      if (!REQUEST_ID.test(id)) return { kind: 'error', message: '--id: the request id.' };
      return { kind: 'request-ask', id };
    }
    case 'request-image': {
      const id = flags.get('id') ?? '';
      if (!IMAGE_ID.test(id)) return { kind: 'error', message: '--id: the picture id.' };
      return { kind: 'request-image', id, thumb };
    }
    case 'set-owner': {
      const username = flags.get('username')?.trim().toLowerCase() ?? '';
      const reason = flags.get('reason')?.trim() ?? '';
      if (username === '') return { kind: 'error', message: '--username: the console account.' };
      if (reason === '' || reason.length > 500)
        return { kind: 'error', message: '--reason: why, up to 500 characters.' };
      return { kind: 'set-owner', username, reason };
    }
    case 'link-member':
    case 'unlink-member':
    case 'disable-user':
    case 'enable-user':
    case 'end-sessions': {
      // `--name` is the account's username here (`--username` is taken too).
      const username = (flags.get('name') ?? flags.get('username'))?.trim().toLowerCase() ?? '';
      const by = flags.get('by')?.trim() ?? '';
      const reason = flags.get('reason')?.trim() ?? '';
      if (!isConsoleUsername(username))
        return { kind: 'error', message: "--name: the console account's username." };
      if (by === '' || by.length > OPERATOR_MAX)
        return {
          kind: 'error',
          message: `--by: who is running this, up to ${OPERATOR_MAX} characters.`,
        };
      if (reason === '' || reason.length > REASON_MAX)
        return { kind: 'error', message: `--reason: why, up to ${REASON_MAX} characters.` };
      if (command === 'link-member' || command === 'unlink-member') {
        const member = flags.get('member')?.trim().replace(/^@/, '').toLowerCase() ?? '';
        if (command === 'unlink-member')
          return { kind: command, username, member: null, by, reason };
        if (member === '')
          return { kind: 'error', message: '--member: the username of their account on the site.' };
        return { kind: command, username, member, by, reason };
      }
      return { kind: command, username, by, reason };
    }
    case 'checklist-export':
      return { kind: 'checklist-export' };
    case 'checklist-set': {
      const item = flags.get('item') ?? '';
      if (!CHECKLIST_ID.test(item)) return { kind: 'error', message: '--item: the item id.' };
      const status = checkStatus(flags.get('status'));
      if (!status.ok) return { kind: 'error', message: `--status: ${status.reason}` };
      const noteFile = flags.get('note-file') ?? null;
      if (status.value === null && noteFile === null)
        return { kind: 'error', message: '--status, --note-file or both: what to change.' };
      const reason = checkReason(flags.get('reason'));
      if (!reason.ok) return { kind: 'error', message: `--reason: ${reason.reason}` };
      return {
        kind: 'checklist-set',
        item,
        status: status.value,
        noteFile,
        reason: reason.value,
        by,
        dryRun,
      };
    }
    case 'checklist-add-section': {
      if (flags.get('list') !== CONSOLE_CHECKLIST_AGENTS_LIST)
        return {
          kind: 'error',
          message: `--list ${CONSOLE_CHECKLIST_AGENTS_LIST}: the agents add sections to that list only.`,
        };
      const title = checkSectionTitle(flags.get('title'));
      if (!title.ok) return { kind: 'error', message: `--title: ${title.reason}` };
      const reason = checkReason(flags.get('reason'));
      if (!reason.ok) return { kind: 'error', message: `--reason: ${reason.reason}` };
      return {
        kind: 'checklist-add-section',
        title: title.value,
        reason: reason.value,
        by,
        dryRun,
      };
    }
    case 'checklist-add-item': {
      const section = flags.get('section') ?? '';
      if (!CHECKLIST_ID.test(section))
        return { kind: 'error', message: '--section: the id of a readiness section.' };
      const title = checkTitle(flags.get('title'));
      if (!title.ok) return { kind: 'error', message: `--title: ${title.reason}` };
      const agents = switches.has('agents');
      const assignee = flags.get('assignee')?.trim().toLowerCase() ?? null;
      if (agents && assignee !== null)
        return { kind: 'error', message: '--agents or --assignee, never both.' };
      if (assignee !== null && !isConsoleUsername(assignee))
        return { kind: 'error', message: "--assignee: a console account's username." };
      const status = checkStatus(flags.get('status'));
      if (!status.ok) return { kind: 'error', message: `--status: ${status.reason}` };
      const reason = checkReason(flags.get('reason'));
      if (!reason.ok) return { kind: 'error', message: `--reason: ${reason.reason}` };
      return {
        kind: 'checklist-add-item',
        section,
        title: title.value,
        agents,
        assignee,
        status: status.value,
        noteFile: flags.get('note-file') ?? null,
        reason: reason.value,
        by,
        dryRun,
      };
    }
    case 'checklist-apply': {
      const plan = flags.get('plan')?.trim() ?? '';
      if (plan === '')
        return { kind: 'error', message: '--plan: a JSON file, or - for standard input.' };
      let reason: string | null = null;
      if (flags.has('reason')) {
        const checked = checkReason(flags.get('reason'));
        if (!checked.ok) return { kind: 'error', message: `--reason: ${checked.reason}` };
        reason = checked.value;
      }
      return { kind: 'checklist-apply', plan, reason, by, dryRun };
    }
    default:
      return {
        kind: 'error',
        message:
          'invite | load-snapshot | take-commands | finish-command | import-board | update-board | import-calendar | edit-event | take-messages | post-reply | list-requests | request-result | request-ask | request-image | set-owner | disable-user | enable-user | end-sessions | checklist-export | checklist-set | checklist-add-section | checklist-add-item | checklist-apply',
      };
  }
}

/** A checklist command's rows, as a plan (D-475: every command is one); `note` already read. Pure. */
export function checklistRows(
  args: Extract<
    ConsoleCliArgs,
    { kind: 'checklist-set' | 'checklist-add-section' | 'checklist-add-item' }
  >,
  note: string | null,
): Record<string, unknown>[] {
  const extra = (row: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(row).filter(([, value]) => value !== null && value !== false),
    );
  switch (args.kind) {
    case 'checklist-set':
      return [extra({ op: 'set', item: args.item, status: args.status, note })];
    case 'checklist-add-section':
      return [{ op: 'add-section', list: CONSOLE_CHECKLIST_AGENTS_LIST, title: args.title }];
    case 'checklist-add-item':
      return [
        extra({
          op: 'add-item',
          section: args.section,
          title: args.title,
          agents: args.agents,
          assignee: args.assignee,
          status: args.status,
          note,
        }),
      ];
  }
}

/** A checklist plan's outcome as the operator reads it: JSON of what was written, with the exit code. Pure. */
export function planOutcomeText(outcome: PlanOutcome): { code: number; out: string } {
  if (outcome.kind === 'refused')
    return { code: 1, out: `Refused, nothing written: row ${outcome.row}: ${outcome.reason}\n` };
  const count = (what: string) =>
    outcome.steps.reduce((n, step) => n + step.wrote.filter((w) => w === what).length, 0);
  const summary = {
    dry_run: outcome.dryRun,
    written: outcome.dryRun
      ? null
      : {
          sections: count('section'),
          items: count('created'),
          changes: count('status') + count('assigned'),
          notes: count('note'),
        },
    // Rows whose section or item was there already (or an item a person removed),
    // notes the agents had already written on the item, and the skipped rows
    // that carried something the item does not show.
    already: {
      rows: count('already'),
      removed: count('already_removed') + count('item_removed'),
      notes: count('note_already'),
      not_applied: outcome.steps.filter((s) => (s.not_applied ?? []).length > 0).length,
    },
    not_applied: outcome.steps
      .filter((s) => (s.not_applied ?? []).length > 0)
      .map((s) => ({ row: s.row, item: s.id, fields: s.not_applied })),
    rows: outcome.steps,
  };
  return { code: 0, out: `${JSON.stringify(summary)}\n` };
}

/** A request command's outcome: the request as JSON, or why not, with the exit code. */
export function requestOutcomeText(
  id: string,
  outcome: RequestOutcome,
): { code: number; out: string } {
  switch (outcome.kind) {
    case 'ok':
      return { code: 0, out: `${JSON.stringify(outcome.request)}\n` };
    case 'missing':
      return { code: 1, out: `No request ${id}.\n` };
    case 'refused':
      return { code: 1, out: `${outcome.reason}\n` };
    case 'limited':
      return { code: 1, out: 'Rate limited.\n' };
  }
}

/** An account command's outcome as the operator reads it, with the exit code. Pure, for tests. */
export function accountOutcomeText(
  command: AccountCommand,
  username: string,
  outcome: AccountOutcome,
): { code: number; out: string } {
  if (outcome.kind === 'missing') return { code: 1, out: `No console account ${username}.\n` };
  if (outcome.kind === 'already') {
    const nothing = {
      'disable-user': `${username} is disabled already.`,
      'enable-user': `${username} is enabled already.`,
      'end-sessions': `${username} has no open session.`,
    }[command];
    return { code: 0, out: `${nothing} Nothing was changed.\n` };
  }
  switch (command) {
    case 'disable-user':
      return {
        code: 0,
        out:
          `${username} is disabled: it cannot sign in, ${outcome.sessions} session(s) ended, ` +
          `${outcome.commands} queued command(s), ${outcome.messages} unanswered message(s) and ` +
          `${outcome.runMarks} run mark(s) on teammate requests called off.\n` +
          (outcome.member === null
            ? ''
            : `${outcome.member}, the site account behind it, stays behind it, and enable-user gives ` +
              `back its power over the members: unlink-member --name ${username} --by <operator> ` +
              `--reason "why" takes it away.\n`) +
          // Not refused: the owner's account is the one that most needs closing when it is taken over.
          (outcome.owner
            ? `Warning: ${username} is the console's owner, so the console now has no usable owner: ` +
              `nobody can change a social post kind's level. Either open it again ` +
              `(enable-user --name ${username} --by <operator> --reason "why") or make another ` +
              `account the owner (set-owner --username <name> --reason "why").\n`
            : ''),
      };
    case 'enable-user':
      return { code: 0, out: `${username} is enabled again and can sign in.\n` };
    case 'end-sessions':
      return { code: 0, out: `${outcome.sessions} session(s) of ${username} ended.\n` };
  }
}

/** A link command's outcome as the operator reads it, with the exit code. Pure, for tests. */
export function linkOutcomeText(
  username: string,
  member: string | null,
  outcome: LinkOutcome,
): { code: number; out: string } {
  switch (outcome.kind) {
    case 'missing':
      return {
        code: 1,
        out: `No ${member === null ? '' : 'enabled '}console account ${username}.\n`,
      };
    case 'not_admin':
      return { code: 1, out: `${member} is not an active administrator of the site.\n` };
    case 'taken':
      return { code: 1, out: `${member} is behind another console account.\n` };
    case 'already':
      return { code: 0, out: `${username} is so already. Nothing was changed.\n` };
    case 'ok':
      return {
        code: 0,
        out:
          (member === null
            ? `${username} has no site account behind it now: the members' pages are for reading`
            : `${username} acts on the site's members as ${member}`) +
          `${outcome.previous === null ? '' : ` (was ${outcome.previous})`}.\n`,
      };
  }
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > SNAPSHOT_MAX_BYTES)
      throw new Error(`Standard input is over ${SNAPSHOT_MAX_BYTES} bytes.`);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** A note or a plan: a file in the container, or standard input for `-`; never over the snapshot's bound. */
async function readText(path: string): Promise<string> {
  if (path === '-') return readStdin();
  if ((await stat(path)).size > SNAPSHOT_MAX_BYTES)
    throw new Error(`${path} is over ${SNAPSHOT_MAX_BYTES} bytes.`);
  return readFile(path, 'utf8');
}

@Module({ imports: [DatabaseModule, AgentsConsoleModule] })
class AgentsConsoleCliModule {}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const args = parseConsoleArgs(argv);
  if (args.kind === 'error') {
    console.error(args.message);
    return 2;
  }
  process.env.INGESTION_SCHEDULE = 'off';
  const app = await NestFactory.createApplicationContext(AgentsConsoleCliModule, {
    logger: ['error', 'warn'],
  });
  try {
    const store = app.get(PostgresConsoleStore);
    switch (args.kind) {
      case 'invite': {
        // CONSOLE_URL (D-341) while the console lives under the site's host.
        const url = process.env.CONSOLE_URL?.replace(/\/+$/, '');
        const host = process.env.CONSOLE_HOST;
        const base = url || (host ? `https://${host}` : '');
        if (base === '') {
          console.error('Neither CONSOLE_URL nor CONSOLE_HOST is set; see .env.example.');
          return 1;
        }
        const token = newToken();
        const expires = new Date(Date.now() + INVITATION_DAYS * 86_400_000);
        await store.createInvitation(
          hashToken(consoleTokenText(token), sessionSecretFromEnv()),
          args.name,
          expires,
        );
        process.stdout.write(`${base}/invite/${token}\n(open until ${expires.toISOString()})\n`);
        return 0;
      }
      case 'load-snapshot': {
        let raw: unknown;
        try {
          raw = JSON.parse(await readStdin()) as unknown;
        } catch (error) {
          console.error(
            `Not a snapshot: ${error instanceof Error ? error.message : String(error)}`,
          );
          return 1;
        }
        const checked = checkSnapshot(raw);
        if (!checked.ok) {
          console.error(checked.reason);
          return 1;
        }
        await store.loadSnapshot(checked.snapshot);
        process.stdout.write(
          `snapshot of ${checked.snapshot.generated_at} loaded: ${checked.snapshot.agents.length} agents, ` +
            `${checked.snapshot.findings.length} findings, ${checked.snapshot.reports.length} reports\n`,
        );
        return 0;
      }
      case 'import-board': {
        const user = await store.userByName(args.as);
        if (user === null) {
          console.error(`No console account ${args.as}.`);
          return 1;
        }
        const actor = { id: user.id, username: user.username, display_name: user.display_name };
        const cards = JSON.parse(await readStdin()) as unknown;
        if (!Array.isArray(cards)) {
          console.error('The board is not a JSON list of cards.');
          return 1;
        }
        let added = 0;
        const refused: string[] = [];
        for (const raw of cards as Record<string, unknown>[]) {
          const ref = typeof raw.source_ref === 'string' ? raw.source_ref : '';
          const checked = checkCard({ ...raw, source_ref: undefined }, true);
          if (ref === '' || !checked.ok) {
            refused.push(`${ref || '?'}: ${checked.ok ? 'no source_ref' : checked.reason}`);
            continue;
          }
          if (await store.cardFromSource(ref)) continue;
          await store.createCard(checked.card, actor, ref);
          added += 1;
        }
        process.stdout.write(
          [`${added} card(s) added, ${refused.length} refused`, ...refused].join('\n') + '\n',
        );
        return refused.length === 0 ? 0 : 1;
      }
      // T-2277: cards corrected in one go, each by the reference it was moved in with
      // or its id, each change audited with its reason: all of them, or none.
      case 'update-board': {
        const user = await store.userByName(args.as);
        if (user === null) {
          console.error(`No console account ${args.as}.`);
          return 1;
        }
        const plan = checkBoardChanges(JSON.parse(await readStdin()) as unknown);
        if (!plan.ok) {
          console.error(plan.reason);
          return 1;
        }
        const actor = { id: user.id, username: user.username, display_name: user.display_name };
        const { missing } = await store.updateCards(plan.changes, actor);
        if (missing.length > 0) {
          console.error(`Nothing changed; not on the board: ${missing.join(', ')}`);
          return 1;
        }
        process.stdout.write(`${plan.changes.length} card(s) changed\n`);
        return 0;
      }
      case 'import-calendar': {
        const user = await store.userByName(args.as);
        if (user === null) {
          console.error(`No console account ${args.as}.`);
          return 1;
        }
        const checked = checkImport(JSON.parse(await readStdin()) as unknown);
        if (!checked.ok) {
          console.error(checked.reason);
          return 1;
        }
        const counts = await app
          .get(PostgresCalendarStore)
          .importCalendar(checked.value.subscriptions, checked.value.events, {
            id: user.id,
            username: user.username,
            display_name: user.display_name,
          });
        process.stdout.write(
          `subscriptions: ${counts.subscriptions.added} added, ${counts.subscriptions.changed} changed, ${counts.subscriptions.same} unchanged; ` +
            `events: ${counts.events.added} added, ${counts.events.skipped} already there
`,
        );
        return 0;
      }
      case 'edit-event': {
        const user = await store.userByName(args.as);
        if (user === null) {
          console.error(`No console account ${args.as}.`);
          return 1;
        }
        const outcome = await app
          .get(PostgresCalendarStore)
          .editFromComputer(args.id, JSON.parse(await readStdin()) as unknown, {
            id: user.id,
            username: user.username,
            display_name: user.display_name,
          });
        if (outcome.kind !== 'ok') {
          console.error(outcome.kind === 'missing' ? `No event ${args.id}.` : outcome.reason);
          return 1;
        }
        process.stdout.write(`event changed: ${outcome.event.title}, ${outcome.event.date}\n`);
        return 0;
      }
      case 'take-commands':
        process.stdout.write(`${JSON.stringify(await store.takeCommands(args.triage))}\n`);
        return 0;
      case 'finish-command': {
        const outcome = outcomeText(await readStdin());
        if (outcome === '') {
          console.error('An outcome needs its text on standard input.');
          return 1;
        }
        if (!(await store.finishCommand(args.id, args.status, outcome))) {
          console.error(`No taken command ${args.id}.`);
          return 1;
        }
        return 0;
      }
      case 'take-messages':
        process.stdout.write(`${JSON.stringify(await store.takeMessages())}\n`);
        return 0;
      case 'post-reply': {
        const text = replyText(await readStdin());
        if (args.status === 'answered' && text === '') {
          console.error('An answer needs a reply on standard input.');
          return 1;
        }
        if (!(await store.postReply(args.id, args.status, text))) {
          console.error(`No message ${args.id} is waiting for an answer.`);
          return 1;
        }
        return 0;
      }
      case 'list-requests': {
        const list = await app.get(PostgresRequestStore).list(args.status);
        process.stdout.write(`${JSON.stringify(list)}\n`);
        return 0;
      }
      case 'request-result':
      case 'request-ask': {
        const checked =
          args.kind === 'request-result'
            ? resultText(await readStdin())
            : questionText(await readStdin());
        if (!checked.ok) {
          console.error(checked.reason);
          return 1;
        }
        const requests = app.get(PostgresRequestStore);
        const outcome =
          args.kind === 'request-result'
            ? await requests.agentResult(args.id, args.status, checked.value)
            : await requests.agentAsk(args.id, checked.value);
        const { code, out } = requestOutcomeText(args.id, outcome);
        (code === 0 ? process.stdout : process.stderr).write(out);
        return code;
      }
      case 'request-image': {
        const row = await app.get(PostgresRequestStore).imageFile(args.id, null);
        const bytes =
          row === null
            ? null
            : await app
                .get<RequestImageFiles>(REQUEST_IMAGE_FILES)
                .read(args.thumb ? row.thumb_key : row.storage_key);
        if (bytes === null) {
          console.error(`No picture ${args.id}.`);
          return 1;
        }
        process.stdout.write(`${bytes.toString('base64')}\n`);
        return 0;
      }
      case 'set-owner': {
        const outcome = await store.setOwner(args.username, args.reason);
        if (outcome.kind === 'missing') {
          console.error(`No enabled console account ${args.username}.`);
          return 1;
        }
        if (outcome.kind === 'already') {
          process.stdout.write(`${args.username} is the owner already.\n`);
          return 0;
        }
        process.stdout.write(
          `${args.username} is the console owner${
            outcome.previous === null ? '' : ` (was ${outcome.previous})`
          }.\n`,
        );
        return 0;
      }
      case 'link-member':
      case 'unlink-member': {
        const outcome = await store.linkMember(args.username, args.member, args.by, args.reason);
        const { code, out } = linkOutcomeText(args.username, args.member, outcome);
        (code === 0 ? process.stdout : process.stderr).write(out);
        return code;
      }
      case 'disable-user':
      case 'enable-user':
      case 'end-sessions': {
        const outcome =
          args.kind === 'disable-user'
            ? await store.disableUser(args.username, args.by, args.reason)
            : args.kind === 'enable-user'
              ? await store.enableUser(args.username, args.by, args.reason)
              : await store.endSessions(args.username, args.by, args.reason);
        const { code, out } = accountOutcomeText(args.kind, args.username, outcome);
        (code === 0 ? process.stdout : process.stderr).write(out);
        return code;
      }
      case 'checklist-export': {
        const checklist = await app.get(PostgresChecklistStore).checklist();
        process.stdout.write(`${JSON.stringify(checklistExport(checklist))}\n`);
        return 0;
      }
      case 'checklist-set':
      case 'checklist-add-section':
      case 'checklist-add-item':
      case 'checklist-apply': {
        let raw: unknown;
        let reason: string | null;
        try {
          if (args.kind === 'checklist-apply') {
            raw = JSON.parse(await readText(args.plan)) as unknown;
            reason = args.reason;
          } else {
            const noteFile = args.kind === 'checklist-add-section' ? null : args.noteFile;
            raw = checklistRows(args, noteFile === null ? null : await readText(noteFile));
            reason = args.reason;
          }
        } catch (error) {
          console.error(`Not read: ${error instanceof Error ? error.message : String(error)}`);
          return 1;
        }
        const plan = checkPlan(raw, reason);
        if (!plan.ok) {
          console.error(`Refused, nothing written: ${plan.reason}`);
          return 1;
        }
        const outcome = await app
          .get(PostgresChecklistStore)
          .applyAgentsPlan(plan.value, args.dryRun, args.by);
        const { code, out } = planOutcomeText(outcome);
        (code === 0 ? process.stdout : process.stderr).write(out);
        return code;
      }
    }
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().then(
    // Not `process.exit` at once: a long answer to a pipe would be cut (T-1754).
    (code) => leaveWhenWritten(code),
    (error: unknown) => {
      new Logger('agents-console').error(error instanceof Error ? error.message : String(error));
      leaveWhenWritten(1);
    },
  );
}
