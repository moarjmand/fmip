import type { ConsoleChecklist } from '@fmip/contracts';
import {
  CONSOLE_CHECKLIST_NOTE_MAX,
  CONSOLE_CHECKLIST_REASON_MAX,
  CONSOLE_CHECKLIST_SECTION_TITLE_MAX,
  CONSOLE_CHECKLIST_TITLE_MAX,
} from '@fmip/contracts/console';
import { describe, expect, it } from 'vitest';
import { checklistRows, parseConsoleArgs, planOutcomeText } from '../../../cli/agents-console';
import {
  CHECKLIST_PLAN_MAX,
  changesOf,
  checkItemPatch,
  checkMove,
  checkNewItem,
  checkNote,
  checkPlan,
  checkRemoval,
  checklistExport,
  textKey,
} from './checklist-rules';

/** T-1840 (D-428): what a person may write to the pre-launch checklist. */
const SECTION = '0f8fad5b-d9cb-469f-a165-70867728950e';
const PERSON = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('checkNewItem', () => {
  it('takes a section and trimmed text', () => {
    expect(checkNewItem({ section_id: SECTION, title: '  آزمایش ورود  ' })).toEqual({
      ok: true,
      value: { section_id: SECTION, title: 'آزمایش ورود' },
    });
  });

  it('refuses no text, too long a text and a section that is not an id', () => {
    expect(checkNewItem({ section_id: SECTION, title: '   ' }).ok).toBe(false);
    expect(
      checkNewItem({ section_id: SECTION, title: 'x'.repeat(CONSOLE_CHECKLIST_TITLE_MAX + 1) }).ok,
    ).toBe(false);
    expect(checkNewItem({ section_id: 'friends', title: 'x' }).ok).toBe(false);
    expect(checkNewItem('x').ok).toBe(false);
  });
});

describe('checkItemPatch', () => {
  it('takes any of the fields, and the three kinds of assignee', () => {
    expect(checkItemPatch({ status: 'blocked' })).toEqual({
      ok: true,
      value: { status: 'blocked' },
    });
    expect(checkItemPatch({ assignee: null })).toEqual({ ok: true, value: { assignee: null } });
    expect(checkItemPatch({ assignee: 'agents' })).toEqual({
      ok: true,
      value: { assignee: 'agents' },
    });
    expect(checkItemPatch({ assignee: PERSON, title: ' تازه ' })).toEqual({
      ok: true,
      value: { assignee: PERSON, title: 'تازه' },
    });
  });

  it('refuses an empty change, an unknown status and an assignee that is a name', () => {
    expect(checkItemPatch({}).ok).toBe(false);
    expect(checkItemPatch({ status: 'finished' }).ok).toBe(false);
    expect(checkItemPatch({ assignee: 'mostafa' }).ok).toBe(false);
    expect(checkItemPatch({ title: '' }).ok).toBe(false);
    expect(checkItemPatch({ section_id: 'x' }).ok).toBe(false);
  });
});

describe('notes, moves and removals', () => {
  it('takes a note up to its length', () => {
    expect(checkNote({ body: ' یادداشت ' })).toEqual({ ok: true, value: 'یادداشت' });
    expect(checkNote({ body: '' }).ok).toBe(false);
    expect(checkNote({ body: 'x'.repeat(CONSOLE_CHECKLIST_NOTE_MAX + 1) }).ok).toBe(false);
  });

  it('moves up or down only', () => {
    expect(checkMove({ direction: 'up' })).toEqual({ ok: true, value: 'up' });
    expect(checkMove({ direction: 'left' }).ok).toBe(false);
  });

  it('removes only with a reason', () => {
    expect(checkRemoval({ reason: ' تکراری ' })).toEqual({ ok: true, value: 'تکراری' });
    expect(checkRemoval({}).ok).toBe(false);
    expect(checkRemoval(undefined).ok).toBe(false);
  });
});

describe('changesOf', () => {
  const before = {
    title: 'الف',
    section_id: SECTION,
    status: 'not_started' as const,
    assignee: null,
  };

  it('records one change per field that really changes, with before and after', () => {
    expect(changesOf(before, { status: 'done', assignee: 'agents', title: 'الف' })).toEqual([
      { kind: 'status', previous: 'not_started', next: 'done' },
      { kind: 'assigned', previous: null, next: 'agents' },
    ]);
  });

  it('records nothing for a value sent unchanged', () => {
    expect(changesOf(before, { status: 'not_started', assignee: null })).toEqual([]);
  });
});

/** T-1994 (D-475): what the agents' team may write from the server's command line. */
const ITEM = '9b2e8f4c-1d3a-4e5b-8c7d-6a5b4c3d2e1f';

describe('an agents’ plan', () => {
  it('takes sections for readiness, items into them by ref or id, and set rows, each with a reason', () => {
    const plan = checkPlan(
      [
        { op: 'add-section', ref: 'data', title: '  داده‌ها  ', reason: 'بازبینی تیم' },
        { op: 'add-item', ref: 'd1', section: 'data', title: 'تازگی جدول‌ها', agents: true },
        {
          op: 'add-item',
          section: SECTION,
          title: 'پشتیبان',
          assignee: ' Mostafa ',
          status: 'blocked',
          note: ' منتظر سرور ',
        },
        { op: 'set', item: 'd1', status: 'done' },
        { op: 'set', item: ITEM, note: 'یادداشت', reason: 'خودِ ردیف' },
      ],
      'از --reason',
    );
    expect(plan).toEqual({
      ok: true,
      value: [
        { op: 'add-section', ref: 'data', title: 'داده‌ها', reason: 'بازبینی تیم' },
        {
          op: 'add-item',
          ref: 'd1',
          section: { ref: 'data' },
          title: 'تازگی جدول‌ها',
          assignee: { kind: 'agents' },
          status: null,
          note: null,
          reason: 'از --reason',
        },
        {
          op: 'add-item',
          ref: null,
          section: { id: SECTION },
          title: 'پشتیبان',
          assignee: { kind: 'person', username: 'mostafa' },
          status: 'blocked',
          note: 'منتظر سرور',
          reason: 'از --reason',
        },
        { op: 'set', item: { ref: 'd1' }, status: 'done', note: null, reason: 'از --reason' },
        { op: 'set', item: { id: ITEM }, status: null, note: 'یادداشت', reason: 'خودِ ردیف' },
      ],
    });
  });

  it('refuses the whole plan for one bad row, naming the row', () => {
    const bad = (row: Record<string, unknown>, reason: string | null = 'چرا') =>
      checkPlan([{ op: 'add-section', ref: 's', title: 'بخش' }, row], reason);
    expect(bad({ op: 'add-section', list: 'friends', title: 'x' })).toEqual({
      ok: false,
      reason: 'row 2: The agents add sections only to the readiness list.',
    });
    expect(
      bad({ op: 'add-section', title: 'x'.repeat(CONSOLE_CHECKLIST_SECTION_TITLE_MAX + 1) }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining('200 characters') });
    expect(
      bad({ op: 'add-item', section: 's', title: 'x'.repeat(CONSOLE_CHECKLIST_TITLE_MAX + 1) }).ok,
    ).toBe(false);
    expect(
      bad({ op: 'add-item', section: 's', title: 'x', agents: true, assignee: 'mostafa' }).ok,
    ).toBe(false);
    expect(bad({ op: 'add-item', section: 's', title: 'x', assignee: 'Not A Name!' }).ok).toBe(
      false,
    );
    expect(bad({ op: 'add-item', section: 'nowhere', title: 'x' }).ok).toBe(false);
    // A ref names an earlier row of its own kind only.
    expect(bad({ op: 'set', item: 's', status: 'done' }).ok).toBe(false);
    expect(bad({ op: 'add-item', ref: 's', section: 's', title: 'x' })).toEqual({
      ok: false,
      reason: 'row 2: ref s is used twice.',
    });
    expect(bad({ op: 'add-item', ref: ITEM, section: 's', title: 'x' }).ok).toBe(false);
    expect(bad({ op: 'set', item: ITEM })).toEqual({
      ok: false,
      reason: 'row 2: set changes the status, adds a note, or both.',
    });
    expect(bad({ op: 'set', item: ITEM, status: 'finished' }).ok).toBe(false);
    expect(bad({ op: 'set', item: ITEM, note: '   ' }).ok).toBe(false);
    expect(
      bad({ op: 'set', item: ITEM, note: 'x'.repeat(CONSOLE_CHECKLIST_NOTE_MAX + 1) }).ok,
    ).toBe(false);
    // A misspelt field is refused, never dropped.
    expect(bad({ op: 'set', item: ITEM, stauts: 'done' })).toEqual({
      ok: false,
      reason: 'row 2: set has no field stauts.',
    });
    expect(bad({ op: 'remove', item: ITEM }).ok).toBe(false);
    // Every row needs a reason: its own, or the command's.
    expect(bad({ op: 'set', item: ITEM, status: 'done' }, null)).toEqual({
      ok: false,
      reason: 'row 1: Say why (--reason).',
    });
    expect(
      bad({
        op: 'set',
        item: ITEM,
        status: 'done',
        reason: 'x'.repeat(CONSOLE_CHECKLIST_REASON_MAX + 1),
      }).ok,
    ).toBe(false);
  });

  it('is a list of 1 to 500 rows', () => {
    const row = { op: 'set', item: ITEM, status: 'done' };
    expect(checkPlan({ rows: [row] }, 'چرا').ok).toBe(false);
    expect(checkPlan([], 'چرا').ok).toBe(false);
    expect(
      checkPlan(
        Array.from({ length: CHECKLIST_PLAN_MAX }, () => row),
        'چرا',
      ).ok,
    ).toBe(true);
    expect(
      checkPlan(
        Array.from({ length: CHECKLIST_PLAN_MAX + 1 }, () => row),
        'چرا',
      ).ok,
    ).toBe(false);
  });
});

describe('textKey: what a re-run compares (review round 2)', () => {
  // Written by their code points: an invisible character in a literal is unreadable in review.
  const ch = (code: number) => String.fromCharCode(code);
  const ZWNJ = ch(0x200c);
  const NBSP = ch(0xa0);
  const ARABIC_YEH = ch(0x64a);
  const ARABIC_KAF = ch(0x643);
  const ALEF_MAKSURA = ch(0x649);

  it('reads spacing, line ends and invisible marks as a reader does', () => {
    expect(textKey('  بررسی   کیفیت \t داده‌ها  ')).toBe(textKey('بررسی کیفیت داده‌ها'));
    expect(textKey(`بررسی${NBSP}کیفیت`)).toBe('بررسی کیفیت');
    expect(textKey('خط اول\r\nخط دوم')).toBe(textKey('خط اول\nخط دوم'));
    expect(textKey('خط اول\nخط دوم')).toBe('خط اول خط دوم');
    // The half-space counts as a space (D-475): «می‌شود» and «می شود» are one.
    expect(textKey(`می${ZWNJ}شود`)).toBe(textKey('می شود'));
    // Direction marks, zero-width joiners, the byte-order mark and the tatweel are dropped.
    expect(textKey(`${ch(0x200f)}کتاب${ch(0x200d)}${ch(0xfeff)}`)).toBe('کتاب');
    expect(textKey(`ک${ch(0x640)}تاب`)).toBe('کتاب');
  });

  it('reads the Arabic letters as Persian and composed and decomposed forms as one', () => {
    expect(textKey(`بازبين${ARABIC_YEH} ${ARABIC_KAF}امل`)).toBe('بازبینی کامل');
    expect(textKey(`مصطف${ALEF_MAKSURA}`)).toBe('مصطفی');
    expect(textKey('آزمون'.normalize('NFD'))).toBe(textKey('آزمون'.normalize('NFC')));
    expect(textKey('café'.normalize('NFD'))).toBe('café'.normalize('NFC'));
  });

  it('still tells different words, letter case and digits apart', () => {
    expect(textKey('بررسی کیفیت دادها')).not.toBe(textKey('بررسی کیفیت داده‌ها'));
    expect(textKey('میشود')).not.toBe(textKey(`می${ZWNJ}شود`));
    expect(textKey('Check TLS')).not.toBe(textKey('check TLS'));
    expect(textKey('۱۹ رقابت')).not.toBe(textKey('19 رقابت'));
  });
});

describe('the export', () => {
  it('names accounts by username, flags the agents, and keeps every list in the page’s order', () => {
    const checklist: ConsoleChecklist = {
      people: [
        { id: PERSON, username: 'mostafa', display_name: 'مصطفی', owner: true, enabled: true },
      ],
      sections: [
        {
          id: SECTION,
          list: 'readiness',
          position: 1,
          title: 'داده‌ها',
          items: [
            {
              id: ITEM,
              section_id: SECTION,
              position: 1,
              title: 'تازگی',
              status: 'in_progress',
              assignee: 'agents',
              updated_at: '2026-11-30T08:00:00.000Z',
              updated_by: 'agents',
              updated_by_kind: 'agents',
              notes: [
                {
                  id: 'n',
                  author_kind: 'agents',
                  author: 'agents',
                  body: 'دو جدول دیرند.',
                  created_at: '2026-11-30T09:00:00.000Z',
                },
              ],
              history: [],
            },
            {
              id: SECTION,
              section_id: SECTION,
              position: 2,
              title: 'پشتیبان',
              status: 'done',
              assignee: PERSON,
              updated_at: '2026-11-30T08:00:00.000Z',
              updated_by: 'مصطفی',
              updated_by_kind: 'person',
              notes: [],
              history: [],
            },
          ],
        },
      ],
    };
    const out = checklistExport(checklist);
    expect(out.lists.map((l) => l.list)).toEqual(['friends', 'public', 'readiness']);
    expect(out.lists[2]!.sections[0]!.items).toEqual([
      expect.objectContaining({ id: ITEM, assignee: null, agents: true, status: 'in_progress' }),
      expect.objectContaining({ assignee: 'mostafa', agents: false, notes: [] }),
    ]);
    expect(out.lists[2]!.sections[0]!.items[0]!.notes).toEqual([
      {
        author_kind: 'agents',
        author: 'agents',
        body: 'دو جدول دیرند.',
        created_at: '2026-11-30T09:00:00.000Z',
      },
    ]);
  });
});

describe('the checklist commands', () => {
  it('reads each command, its switches and its reason', () => {
    expect(parseConsoleArgs(['checklist-export'])).toEqual({ kind: 'checklist-export' });
    expect(
      parseConsoleArgs([
        'checklist-set',
        '--item',
        ITEM,
        '--status',
        'done',
        '--note-file',
        '-',
        '--reason',
        ' بازبینی ',
        '--by',
        'engineering-session',
        '--dry-run',
      ]),
    ).toEqual({
      kind: 'checklist-set',
      item: ITEM,
      status: 'done',
      noteFile: '-',
      reason: 'بازبینی',
      by: 'engineering-session',
      dryRun: true,
    });
    expect(
      parseConsoleArgs([
        'checklist-add-section',
        '--list',
        'readiness',
        '--title',
        'داده‌ها',
        '--reason',
        'چرا',
      ]),
    ).toEqual({
      kind: 'checklist-add-section',
      title: 'داده‌ها',
      reason: 'چرا',
      by: null,
      dryRun: false,
    });
    expect(
      parseConsoleArgs([
        'checklist-add-item',
        '--section',
        SECTION,
        '--agents',
        '--title',
        'تازگی',
        '--status',
        'in_progress',
        '--reason',
        'چرا',
      ]),
    ).toEqual({
      kind: 'checklist-add-item',
      section: SECTION,
      title: 'تازگی',
      agents: true,
      assignee: null,
      status: 'in_progress',
      noteFile: null,
      reason: 'چرا',
      by: null,
      dryRun: false,
    });
    expect(parseConsoleArgs(['checklist-apply', '--plan', '-', '--dry-run'])).toEqual({
      kind: 'checklist-apply',
      plan: '-',
      reason: null,
      by: null,
      dryRun: true,
    });
    // A switch belongs to its command: `--thumb` still works where it did.
    expect(parseConsoleArgs(['request-image', '--thumb', '--id', ITEM])).toMatchObject({
      thumb: true,
    });
  });

  it('refuses a missing reason, another list, a bad id, status or title, and both assignees', () => {
    const error = (argv: string[]) => parseConsoleArgs(argv).kind === 'error';
    expect(error(['checklist-set', '--item', ITEM, '--status', 'done'])).toBe(true);
    expect(error(['checklist-set', '--item', ITEM, '--reason', 'چرا'])).toBe(true);
    expect(error(['checklist-set', '--item', 'x', '--status', 'done', '--reason', 'چرا'])).toBe(
      true,
    );
    expect(
      error(['checklist-set', '--item', ITEM, '--status', 'finished', '--reason', 'چرا']),
    ).toBe(true);
    expect(
      error(['checklist-add-section', '--list', 'friends', '--title', 'x', '--reason', 'چرا']),
    ).toBe(true);
    expect(
      error([
        'checklist-add-section',
        '--list',
        'readiness',
        '--title',
        'x'.repeat(CONSOLE_CHECKLIST_SECTION_TITLE_MAX + 1),
        '--reason',
        'چرا',
      ]),
    ).toBe(true);
    expect(
      error([
        'checklist-add-item',
        '--section',
        SECTION,
        '--title',
        'x',
        '--agents',
        '--assignee',
        'mostafa',
        '--reason',
        'چرا',
      ]),
    ).toBe(true);
    expect(error(['checklist-add-item', '--section', SECTION, '--title', 'x', '--reason'])).toBe(
      true,
    );
    // `--agents` is a switch of checklist-add-item only.
    expect(error(['checklist-set', '--item', ITEM, '--agents', '--reason', 'چرا'])).toBe(true);
    expect(error(['checklist-apply'])).toBe(true);
  });

  it('refuses a flag the command does not take, and a value that is itself a flag (review rev-2026-11-30-10)', () => {
    // A misspelt flag is never dropped: the item would be made with nobody's name on it.
    expect(
      parseConsoleArgs([
        'checklist-add-item',
        '--section',
        SECTION,
        '--title',
        'x',
        '--asignee',
        'mohammad',
        '--reason',
        'چرا',
      ]),
    ).toEqual({ kind: 'error', message: '--asignee is not a flag of checklist-add-item.' });
    expect(
      parseConsoleArgs([
        'checklist-set',
        '--item',
        ITEM,
        '--stauts',
        'done',
        '--note-file',
        '-',
        '--reason',
        'چرا',
      ]).kind,
    ).toBe('error');
    expect(parseConsoleArgs(['checklist-export', '--all', 'yes']).kind).toBe('error');
    expect(parseConsoleArgs(['checklist-apply', 'plan.json']).kind).toBe('error');
    // `--reason --dry-run` forgot the reason: refused, never a real write with "--dry-run" as its reason.
    expect(
      parseConsoleArgs([
        'checklist-set',
        '--item',
        ITEM,
        '--status',
        'done',
        '--reason',
        '--dry-run',
      ]),
    ).toEqual({ kind: 'error', message: '--reason needs a value.' });
    expect(
      parseConsoleArgs(['checklist-apply', '--plan', '--dry-run', '--reason', 'چرا']).kind,
    ).toBe('error');
    // `--by` is a short label.
    expect(parseConsoleArgs(['checklist-apply', '--plan', '-', '--by', 'جلسه (مهندسی)']).kind).toBe(
      'error',
    );
    expect(
      parseConsoleArgs(['checklist-apply', '--plan', '-', '--by', 'qa-engineer']),
    ).toMatchObject({ by: 'qa-engineer' });
  });

  it('makes each single command a plan of one row, through the same check', () => {
    const set = parseConsoleArgs([
      'checklist-set',
      '--item',
      ITEM,
      '--status',
      'blocked',
      '--reason',
      'چرا',
    ]);
    if (set.kind !== 'checklist-set') throw new Error(set.kind);
    expect(checklistRows(set, null)).toEqual([{ op: 'set', item: ITEM, status: 'blocked' }]);
    expect(checkPlan(checklistRows(set, ' یادداشت '), set.reason)).toMatchObject({
      ok: true,
      value: [{ op: 'set', status: 'blocked', note: 'یادداشت', reason: 'چرا' }],
    });
    const item = parseConsoleArgs([
      'checklist-add-item',
      '--section',
      SECTION,
      '--title',
      'x',
      '--assignee',
      'mostafa',
      '--reason',
      'چرا',
    ]);
    if (item.kind !== 'checklist-add-item') throw new Error(item.kind);
    expect(checklistRows(item, null)).toEqual([
      { op: 'add-item', section: SECTION, title: 'x', assignee: 'mostafa' },
    ]);
    // A note file that is only blank is refused like an empty note.
    expect(checkPlan(checklistRows(item, '  \n'), item.reason).ok).toBe(false);
  });

  it('prints what was written as JSON, or why nothing was', () => {
    const ok = planOutcomeText({
      kind: 'ok',
      dryRun: false,
      steps: [
        { row: 1, op: 'add-section', id: SECTION, ref: 's', wrote: ['section'] },
        { row: 2, op: 'add-item', id: ITEM, ref: null, wrote: ['created', 'status', 'note'] },
        { row: 3, op: 'set', id: ITEM, ref: null, wrote: [] },
        { row: 4, op: 'add-item', id: SECTION, ref: null, wrote: ['already'] },
        { row: 5, op: 'set', id: ITEM, ref: null, wrote: ['note_already'] },
        {
          row: 6,
          op: 'add-item',
          id: ITEM,
          ref: 'k',
          wrote: ['already'],
          not_applied: ['status', 'note'],
        },
        {
          row: 7,
          op: 'add-item',
          id: SECTION,
          ref: null,
          wrote: ['already_removed'],
          not_applied: ['assignee'],
        },
        { row: 8, op: 'set', id: SECTION, ref: null, wrote: ['item_removed'], not_applied: [] },
      ],
    });
    expect(ok.code).toBe(0);
    expect(JSON.parse(ok.out)).toMatchObject({
      dry_run: false,
      written: { sections: 1, items: 1, changes: 1, notes: 1 },
      // What a session reading the answer must see: the rows not applied, and what of them.
      already: { rows: 2, removed: 2, notes: 1, not_applied: 2 },
      not_applied: [
        { row: 6, item: ITEM, fields: ['status', 'note'] },
        { row: 7, item: SECTION, fields: ['assignee'] },
      ],
    });
    const dry = planOutcomeText({ kind: 'ok', dryRun: true, steps: [] });
    expect(JSON.parse(dry.out)).toMatchObject({ dry_run: true, written: null });
    expect(planOutcomeText({ kind: 'refused', row: 3, reason: 'No such section.' })).toEqual({
      code: 1,
      out: 'Refused, nothing written: row 3: No such section.\n',
    });
  });
});
