import type { ConsoleMe } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTriggersOff } from '../../../testing/cleanup';
import { CHECKLIST_PLAN_MAX, type ChecklistPlanRow, checkPlan } from './checklist-rules';
import { AGENTS_AUDIT_NAME, type PlanOutcome, PostgresChecklistStore } from './checklist-store';

/**
 * T-1994 (D-475) against the migrated schema: the agents' team writes the
 * pre-launch checklist from the server's command line. A plan adds sections
 * to `readiness` only and items into a `readiness` section only, sets a
 * status and adds notes on any list's item, each change with its history row
 * (`actor_agents`) and its `console_audit` row as `agents (server)` with the
 * reason and the item before and after; one refused row writes nothing; a
 * dry run writes nothing; the database's own checks hold the same rules; and
 * an import of more than a hundred items is one plan, not held to a person's
 * ceiling. Everything it adds is removed afterwards.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const REASON = `T-1994 store spec ${RUN}`;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'checklist store, the agents',
  () => {
    let pool: Pool;
    let store: PostgresChecklistStore;
    let me: ConsoleMe;
    const users: string[] = [];
    const sections: string[] = [];
    const items: string[] = [];

    const plan = (rows: unknown[], reason: string | null = REASON): ChecklistPlanRow[] => {
      const checked = checkPlan(rows, reason);
      if (!checked.ok) throw new Error(checked.reason);
      return checked.value;
    };
    const keep = (outcome: PlanOutcome): PlanOutcome => {
      if (outcome.kind === 'ok' && !outcome.dryRun)
        for (const step of outcome.steps)
          (step.op === 'add-section' ? sections : items).push(step.id);
      return outcome;
    };
    const apply = async (rows: unknown[], dryRun = false) =>
      keep(await store.applyAgentsPlan(plan(rows), dryRun));
    const count = async (sql: string, values: unknown[] = []) =>
      (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, values)).rows[0]!.n;

    async function user(username: string, disabled = false): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO console_user (username, display_name, password_hash, disabled_at)
       VALUES ($1, $2, 'not-a-hash', $3) RETURNING id`,
        [username, `Store ${RUN} ${username}`, disabled ? new Date() : null],
      );
      users.push(rows[0]!.id);
      return rows[0]!.id;
    }

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      store = new PostgresChecklistStore(pool);
      const id = await user(`cs_${RUN}`);
      await user(`cs_${RUN}_off`, true);
      me = { id, username: `cs_${RUN}`, display_name: `Store ${RUN} cs_${RUN}` };
    });

    afterAll(async () => {
      // By their text too: a plan that outlived its test's time is still this run's.
      const { rows: late } = await pool.query<{ id: string }>(
        `SELECT id FROM console_checklist_section WHERE list = 'readiness' AND title LIKE $1`,
        [`%${RUN}`],
      );
      sections.push(...late.map((r) => r.id));
      await withTriggersOff(pool, async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `SELECT id FROM console_checklist_item WHERE id = ANY($1::uuid[]) OR section_id = ANY($2::uuid[])`,
          [items, sections],
        );
        const all = rows.map((r) => r.id);
        await client.query(`DELETE FROM console_checklist_event WHERE item_id = ANY($1::uuid[])`, [
          all,
        ]);
        await client.query(`DELETE FROM console_checklist_note WHERE item_id = ANY($1::uuid[])`, [
          all,
        ]);
        await client.query(`DELETE FROM console_checklist_item WHERE id = ANY($1::uuid[])`, [all]);
        await client.query(`DELETE FROM console_checklist_section WHERE id = ANY($1::uuid[])`, [
          sections,
        ]);
        await client.query(
          `DELETE FROM console_audit WHERE target_id = ANY($1::text[]) OR actor_id = ANY($2::uuid[])`,
          [[...all, ...sections], users],
        );
      });
      await pool.query(`DELETE FROM console_user WHERE id = ANY($1::uuid[])`, [users]);
      await pool.end();
    });

    it('adds a readiness section and its items as the agents, each change with its history and audit row', async () => {
      const outcome = await apply([
        { op: 'add-section', ref: 's', title: `بازبینی داده‌ها ${RUN}` },
        {
          op: 'add-item',
          ref: 'a',
          section: 's',
          title: `تازگی جدول‌ها ${RUN}`,
          agents: true,
          status: 'in_progress',
          note: 'نوزده رقابت بررسی شد.',
        },
        { op: 'add-item', ref: 'b', section: 's', title: `پشتیبان ${RUN}`, assignee: me.username },
        { op: 'set', item: 'a', status: 'done', note: 'هر دو جدول درست شد.', reason: 'خودِ ردیف' },
      ]);
      if (outcome.kind !== 'ok') throw new Error(outcome.reason);
      expect(outcome.dryRun).toBe(false);
      expect(outcome.steps.map((s) => [s.row, s.op, s.ref, s.wrote])).toEqual([
        [1, 'add-section', 's', ['section']],
        [2, 'add-item', 'a', ['created', 'status', 'assigned', 'note']],
        [3, 'add-item', 'b', ['created', 'assigned']],
        [4, 'set', null, ['status', 'note']],
      ]);
      const [section, a, b] = outcome.steps.map((s) => s.id);
      expect(outcome.steps[3]!.id).toBe(a);

      const { rows: rowsOf } = await pool.query(
        `SELECT list, created_by_agents FROM console_checklist_section WHERE id = $1`,
        [section],
      );
      expect(rowsOf[0]).toEqual({ list: 'readiness', created_by_agents: true });

      const checklist = await store.checklist();
      const lists = [...new Set(checklist.sections.map((s) => s.list))];
      expect(lists.at(-1)).toBe('readiness');
      const shown = checklist.sections.find((s) => s.id === section)!;
      expect(shown.items.map((i) => i.id)).toEqual([a, b]);
      const itemA = shown.items[0]!;
      expect(itemA).toMatchObject({
        status: 'done',
        assignee: 'agents',
        updated_by: 'agents',
        updated_by_kind: 'agents',
      });
      expect(itemA.history.map((e) => [e.kind, e.actor_kind, e.actor, e.previous, e.next])).toEqual(
        [
          ['created', 'agents', 'agents', null, `تازگی جدول‌ها ${RUN}`],
          ['status', 'agents', 'agents', 'not_started', 'in_progress'],
          ['assigned', 'agents', 'agents', null, 'agents'],
          ['status', 'agents', 'agents', 'in_progress', 'done'],
        ],
      );
      expect(itemA.notes.map((n) => [n.author_kind, n.author, n.body])).toEqual([
        ['agents', 'agents', 'نوزده رقابت بررسی شد.'],
        ['agents', 'agents', 'هر دو جدول درست شد.'],
      ]);
      expect(shown.items[1]).toMatchObject({ assignee: me.id, status: 'not_started' });

      const { rows: stored } = await pool.query(
        `SELECT created_by, created_by_agents, updated_by, updated_by_agents
         FROM console_checklist_item WHERE id = $1`,
        [a],
      );
      expect(stored[0]).toEqual({
        created_by: null,
        created_by_agents: true,
        updated_by: null,
        updated_by_agents: true,
      });
      expect(
        await count(
          `console_checklist_event WHERE item_id = $1 AND (actor_id IS NOT NULL OR NOT actor_agents)`,
          [a],
        ),
      ).toBe(0);

      const { rows: audit } = await pool.query<{
        actor_id: string | null;
        actor_name: string;
        action: string;
        target_id: string;
        reason: string;
        previous: Record<string, unknown> | null;
        next: Record<string, unknown> | null;
      }>(
        // One transaction's rows share now(): compared as a set, each found by its action and reason.
        `SELECT actor_id, actor_name, action, target_id, reason, previous, next FROM console_audit
        WHERE target_id = ANY($1::text[])`,
        [[section, a]],
      );
      const key = (r: { action: string; target_id: string; reason: string }) =>
        `${r.action} ${r.target_id} ${r.reason}`;
      expect(audit.map(key).sort()).toEqual(
        [
          ['checklist.section_created', section, REASON],
          ['checklist.item_created', a, REASON],
          ['checklist.item_changed', a, REASON],
          ['checklist.note_added', a, REASON],
          ['checklist.item_changed', a, 'خودِ ردیف'],
          ['checklist.note_added', a, 'خودِ ردیف'],
        ]
          .map(([action, target_id, reason]) =>
            key({ action: action!, target_id: target_id!, reason: reason! }),
          )
          .sort(),
      );
      for (const row of audit)
        expect(row).toMatchObject({ actor_id: null, actor_name: AGENTS_AUDIT_NAME });
      expect(AGENTS_AUDIT_NAME).toBe('agents (server)');
      const find = (action: string, reason: string) =>
        audit.find((r) => r.action === action && r.reason === reason)!;
      expect(find('checklist.section_created', REASON).next).toMatchObject({
        list: 'readiness',
        title: `بازبینی داده‌ها ${RUN}`,
      });
      const done = find('checklist.item_changed', 'خودِ ردیف');
      expect(done.previous).toMatchObject({ status: 'in_progress', assignee: 'agents' });
      expect(done.next).toMatchObject({ status: 'done', assignee: 'agents' });
      expect(find('checklist.note_added', 'خودِ ردیف').previous).toMatchObject({ status: 'done' });
    });

    it('sets a status and adds a note on another list’s item; a person changing it after takes it back', async () => {
      const seeded = (await store.checklist()).sections.find((s) => s.list === 'friends')!;
      const created = await store.createItem(
        { section_id: seeded.id, title: `مورد شخص ${RUN}` },
        me,
      );
      if (created.kind !== 'ok') throw new Error(created.kind);
      const id = created.item.id;
      items.push(id);

      const outcome = await apply([{ op: 'set', item: id, status: 'blocked', note: 'منتظر سرور' }]);
      expect(outcome).toMatchObject({ kind: 'ok', steps: [{ wrote: ['status', 'note'] }] });
      // The same status again writes no change.
      const again = await apply([{ op: 'set', item: id, status: 'blocked', note: 'هنوز' }]);
      expect(again).toMatchObject({ kind: 'ok', steps: [{ wrote: ['note'] }] });

      const patched = await store.patchItem(id, { status: 'in_progress' }, me);
      if (patched.kind !== 'ok') throw new Error(patched.kind);
      expect(patched.item).toMatchObject({
        updated_by_kind: 'person',
        updated_by: me.display_name,
      });
      expect(patched.item.history.map((e) => [e.kind, e.actor_kind])).toEqual([
        ['created', 'person'],
        ['status', 'agents'],
        ['status', 'person'],
      ]);
      expect(patched.item.notes.map((n) => n.author_kind)).toEqual(['agents', 'agents']);
    });

    it('refuses the whole plan for one row the database says no to, and writes nothing', async () => {
      const friends = (await store.checklist()).sections.find((s) => s.list === 'friends')!;
      // Counted by this run's own text and reason: other suites write the checklist at the same time.
      const audits = async () =>
        count(`console_audit WHERE actor_name = $1 AND reason = $2`, [AGENTS_AUDIT_NAME, REASON]);
      const audited = await audits();

      const intoFriends = await store.applyAgentsPlan(
        plan([
          { op: 'add-section', ref: 's', title: `نباید بماند ${RUN}` },
          { op: 'add-item', section: 's', title: 'x' },
          { op: 'add-item', section: friends.id, title: 'x' },
        ]),
        false,
      );
      expect(intoFriends).toEqual({
        kind: 'refused',
        row: 3,
        reason: 'The agents add items only to a readiness section; this one is in friends.',
      });
      const disabled = await store.applyAgentsPlan(
        plan([
          { op: 'add-section', ref: 's', title: `نباید بماند ${RUN}` },
          { op: 'add-item', section: 's', title: 'x', assignee: `cs_${RUN}_off` },
        ]),
        false,
      );
      expect(disabled).toMatchObject({ kind: 'refused', row: 2 });
      const nowhere = '00000000-0000-4000-8000-000000000000';
      expect(
        await store.applyAgentsPlan(plan([{ op: 'set', item: nowhere, status: 'done' }]), false),
      ).toMatchObject({ kind: 'refused', row: 1 });
      expect(
        await store.applyAgentsPlan(
          plan([{ op: 'add-item', section: nowhere, title: 'x' }]),
          false,
        ),
      ).toEqual({ kind: 'refused', row: 1, reason: 'No such section.' });

      // By its own heading, so the case holds run alone (`-t`) or after the others.
      expect(
        await count(`console_checklist_section WHERE title = $1`, [`نباید بماند ${RUN}`]),
      ).toBe(0);
      expect(await audits()).toBe(audited);
    });

    it('writes a plan run twice once: rows already there are skipped and named (review rev-2026-11-30-10)', async () => {
      const BY = `engineering-session-${RUN}`;
      const rows = [
        { op: 'add-section', ref: 's', title: `دوباره ${RUN}` },
        {
          op: 'add-item',
          ref: 'a',
          section: 's',
          title: `مورد دوباره ${RUN}`,
          agents: true,
          status: 'in_progress',
          note: 'یادداشت اول',
        },
        { op: 'add-item', section: 's', title: `مورد دوم ${RUN}` },
        { op: 'set', item: 'a', note: 'یادداشت پیگیری' },
      ];
      const first = await store.applyAgentsPlan(plan(rows), false, BY);
      if (first.kind !== 'ok') throw new Error(first.reason);
      keep(first);
      const [section, a, b] = first.steps.map((s) => s.id);
      expect(first.steps.map((s) => s.wrote)).toEqual([
        ['section'],
        ['created', 'status', 'assigned', 'note'],
        ['created'],
        ['note'],
      ]);
      const audited = await count(`console_audit WHERE actor_name = $1`, [`agents/${BY} (server)`]);
      expect(audited).toBeGreaterThan(0);

      // The same plan again, as after an ssh drop that came after the commit.
      const again = await store.applyAgentsPlan(plan(rows), false, BY);
      expect(again).toEqual({
        kind: 'ok',
        dryRun: false,
        steps: [
          { row: 1, op: 'add-section', id: section, ref: 's', wrote: ['already'] },
          { row: 2, op: 'add-item', id: a, ref: 'a', wrote: ['already'] },
          { row: 3, op: 'add-item', id: b, ref: null, wrote: ['already'] },
          { row: 4, op: 'set', id: a, ref: null, wrote: ['note_already'] },
        ],
      });
      expect(await count(`console_checklist_section WHERE title = $1`, [`دوباره ${RUN}`])).toBe(1);
      expect(await count(`console_checklist_item WHERE section_id = $1`, [section])).toBe(2);
      expect(await count(`console_checklist_note WHERE item_id = $1`, [a])).toBe(2);
      expect(await count(`console_checklist_event WHERE item_id = ANY($1::uuid[])`, [[a, b]])).toBe(
        4,
      );
      // Nothing was written, so nothing was audited either.
      expect(await count(`console_audit WHERE actor_name = $1`, [`agents/${BY} (server)`])).toBe(
        audited,
      );

      // An item someone changed since is skipped as it is, not put back; a
      // new note, or a new item, in the same plan is still written.
      const moved = await store.patchItem(a!, { status: 'done' }, me);
      expect(moved.kind).toBe('ok');
      const thirdRows = [
        ...rows,
        { op: 'set', item: 'a', note: 'یادداشت تازه' },
        { op: 'add-item', section: 's', title: `مورد سوم ${RUN}` },
      ];
      const third = await store.applyAgentsPlan(plan(thirdRows), false, BY);
      if (third.kind !== 'ok') throw new Error(third.reason);
      keep(third);
      expect(third.steps.map((s) => s.wrote)).toEqual([
        ['already'],
        ['already'],
        ['already'],
        ['note_already'],
        ['note'],
        ['created'],
      ]);
      // The skipped row asked for `in_progress`; a person has made it `done` since.
      expect(third.steps[1]!.not_applied).toEqual(['status']);
      const item = (await store.checklist()).sections
        .find((s) => s.id === section)!
        .items.find((i) => i.id === a)!;
      expect(item.status).toBe('done');
      expect(item.notes.map((n) => n.body)).toEqual([
        'یادداشت اول',
        'یادداشت پیگیری',
        'یادداشت تازه',
      ]);

      // The third plan a fourth time (review round 2): two notes from it on
      // one item, and neither is the latest when its row comes; none written.
      const fourth = await store.applyAgentsPlan(plan(thirdRows), false, BY);
      if (fourth.kind !== 'ok') throw new Error(fourth.reason);
      expect(fourth.steps.map((s) => s.wrote)).toEqual([
        ['already'],
        ['already'],
        ['already'],
        ['note_already'],
        ['note_already'],
        ['already'],
      ]);
      expect(await count(`console_checklist_note WHERE item_id = $1`, [a])).toBe(3);
      expect(await count(`console_checklist_item WHERE section_id = $1`, [section])).toBe(3);
      // `--by` names the session in the audit's actor.
      const { rows: names } = await pool.query<{ actor_name: string }>(
        `SELECT DISTINCT actor_name FROM console_audit WHERE target_id = $1 AND actor_id IS NULL`,
        [a],
      );
      expect(names.map((r) => r.actor_name)).toEqual([`agents/${BY} (server)`]);
    });

    it('knows a row already there however it is typed, removed or retitled since, and names what it did not apply', async () => {
      const first = await apply([
        { op: 'add-section', ref: 's', title: `نوشتار یکسان ${RUN}` },
        {
          op: 'add-item',
          ref: 'k',
          section: 's',
          title: `بررسی کیفیت داده‌ها ${RUN}`,
          agents: true,
          status: 'in_progress',
          note: 'خط اول\nخط دوم',
        },
        { op: 'add-item', ref: 'gone', section: 's', title: `مورد حذفی ${RUN}`, agents: true },
        { op: 'add-item', ref: 'old', section: 's', title: `متن نخست ${RUN}` },
      ]);
      if (first.kind !== 'ok') throw new Error(first.reason);
      const [section, k, gone, old] = first.steps.map((s) => s.id);

      // A person removes one item and retitles another.
      expect((await store.removeItem(gone!, 'تکراری بود', me)).kind).toBe('ok');
      expect((await store.patchItem(old!, { title: `متن اصلاح‌شده ${RUN}` }, me)).kind).toBe('ok');

      // The same plan typed by another hand: Arabic ي and ك, a no-break space
      // and doubled spaces, a space for the half-space, CRLF in the note, NFD.
      const typed = (text: string) =>
        text.replace(/ی/g, 'ي').replace(/ک/g, 'ك').replace('\u200c', ' ').normalize('NFD');
      const again = await apply([
        { op: 'add-section', ref: 's', title: `نوشتار\u00A0 یکسان ${RUN}`.replace(/ی/g, 'ي') },
        {
          op: 'add-item',
          ref: 'k',
          section: 's',
          title: typed(`بررسی  کیفیت داده‌ها ${RUN}`),
          agents: true,
          status: 'in_progress',
          note: 'خط اول\r\nخط دوم ',
        },
        {
          op: 'add-item',
          ref: 'gone',
          section: 's',
          title: `مورد حذفی ${RUN}`,
          agents: true,
          status: 'done',
          note: 'یادداشتی که نباید نوشته شود',
        },
        { op: 'add-item', ref: 'old', section: 's', title: `متن نخست ${RUN}` },
        { op: 'set', item: 'gone', status: 'done', note: 'این هم نه' },
        { op: 'set', item: 'k', note: 'خط اول خط دوم' },
      ]);
      if (again.kind !== 'ok') throw new Error(again.reason);
      expect(again.steps.map((s) => [s.id, s.wrote, s.not_applied])).toEqual([
        [section, ['already'], undefined],
        [k, ['already'], undefined],
        // Removed by a person: never brought back, and what it carried is named.
        [gone, ['already_removed'], ['status', 'assignee', 'note']],
        // Found by the text it was created with, not added again with the old text.
        [old, ['already'], undefined],
        [gone, ['item_removed'], ['status', 'note']],
        // The same words as the first note, its line break as a space.
        [k, ['note_already'], undefined],
      ]);
      expect(await count(`console_checklist_section WHERE title LIKE $1`, [`%یکسان ${RUN}`])).toBe(
        1,
      );
      expect(await count(`console_checklist_item WHERE section_id = $1`, [section])).toBe(3);
      expect(
        await count(`console_checklist_item WHERE id = $1 AND deleted_at IS NOT NULL`, [gone]),
      ).toBe(1);
      expect(
        await count(`console_checklist_note WHERE item_id = ANY($1::uuid[])`, [[k, gone]]),
      ).toBe(1);
      // A different word is a different item.
      const other = await apply([
        { op: 'add-item', section: section!, title: `بررسی کیفیت دادها ${RUN}` },
      ]);
      expect(other).toMatchObject({ kind: 'ok', steps: [{ wrote: ['created'] }] });
    });

    it('runs a dry run to the end and writes nothing', async () => {
      const outcome = await apply(
        [
          { op: 'add-section', ref: 's', title: `آزمایشی ${RUN}` },
          { op: 'add-item', section: 's', title: `آزمایشی ${RUN}`, agents: true, note: 'y' },
        ],
        true,
      );
      expect(outcome).toMatchObject({
        kind: 'ok',
        dryRun: true,
        steps: [{ wrote: ['section'] }, { wrote: ['created', 'assigned', 'note'] }],
      });
      expect(await count(`console_checklist_section WHERE title = $1`, [`آزمایشی ${RUN}`])).toBe(0);
      expect(await count(`console_checklist_item WHERE title = $1`, [`آزمایشی ${RUN}`])).toBe(0);
    });

    it('is held by the database too: readiness only, and one author per note and change', async () => {
      const friends = (await store.checklist()).sections.find((s) => s.list === 'friends')!;
      await expect(
        pool.query(
          `INSERT INTO console_checklist_section (list, position, title, created_by_agents)
         VALUES ('friends', 9999, 'x', true)`,
        ),
      ).rejects.toThrow(/console_checklist_section_agents_readiness/);
      await expect(
        pool.query(
          `INSERT INTO console_checklist_section (list, position, title) VALUES ('team', 1, 'x')`,
        ),
      ).rejects.toThrow(/console_checklist_section_list/);
      const item = friends.items[0]!.id;
      await expect(
        pool.query(
          `INSERT INTO console_checklist_note (item_id, author_id, author_agents, body)
         VALUES ($1, $2, true, 'x')`,
          [item, me.id],
        ),
      ).rejects.toThrow(/console_checklist_note_one_author/);
      await expect(
        pool.query(`INSERT INTO console_checklist_event (item_id, kind) VALUES ($1, 'status')`, [
          item,
        ]),
      ).rejects.toThrow(/console_checklist_event_one_actor/);
      await expect(
        pool.query(
          `UPDATE console_checklist_item SET updated_by = $2, updated_by_agents = true WHERE id = $1`,
          [item, me.id],
        ),
      ).rejects.toThrow(/console_checklist_item_one_updater/);
    });

    it('takes an import of more than a hundred items as one plan, not held to a person’s ceiling', async () => {
      const used = async () =>
        count(
          `console_checklist_event WHERE actor_id = $1 AND created_at >= date_trunc('hour', now())`,
          [me.id],
        );
      const mine = await used();
      const rows = [
        { op: 'add-section', ref: 'big', title: `ورود انبوه ${RUN}` },
        ...Array.from({ length: 120 }, (_, i) => ({
          op: 'add-item',
          section: 'big',
          title: `مورد ${i + 1} ${RUN}`,
          agents: true,
          status: 'in_progress',
          note: `یادداشت ${i + 1}`,
        })),
      ];
      expect(rows.length).toBeLessThanOrEqual(CHECKLIST_PLAN_MAX);
      const outcome = await apply(rows);
      if (outcome.kind !== 'ok') throw new Error(outcome.reason);
      expect(outcome.steps).toHaveLength(121);
      const big = outcome.steps[0]!.id;
      // 120 items, each created, its status and assignee changed, and a note: 480 writes.
      expect(await count(`console_checklist_item WHERE section_id = $1`, [big])).toBe(120);
      expect(
        await count(
          `console_checklist_event e JOIN console_checklist_item i ON i.id = e.item_id WHERE i.section_id = $1`,
          [big],
        ),
      ).toBe(360);
      // None of it counts against a console account's hour.
      expect(await used()).toBe(mine);
    }, 60_000);
  },
);
