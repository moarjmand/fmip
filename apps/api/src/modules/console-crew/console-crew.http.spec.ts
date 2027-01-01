import { randomUUID } from 'node:crypto';
import type {
  ApiError,
  ConsoleCrewActsResponse,
  ConsoleCrewChangedResponse,
  ConsoleCrewContactsResponse,
  ConsoleCrewMemberResponse,
  ConsoleCrewRemovalPreview,
  ConsoleCrewResponse,
  ConsoleMe,
} from '@fmip/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CrewSite, crewSite } from '../../testing/crew-site';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { PostgresConsoleStore } from '../agents-console/internal/console-store';
import { CrewRemovalService, RemovalBusyError } from '../crew/crew-removal.service';
import { CrewSchedulerService } from '../crew/crew-scheduler.service';
import { CrewService } from '../crew/crew.service';

/**
 * T-2464 (D-658 point 10) through the whole site, in one transaction that is
 * never committed: what the console shows of the crew, its switches, the list
 * of members it may speak with, and the removal.
 */
const DATABASE_URL = process.env['DATABASE_URL'];
const OWNER: ConsoleMe = {
  id: randomUUID(),
  username: `cc_${Date.now().toString(36)}`.slice(0, 20),
  display_name: 'O',
  owner: true,
};
const WHY = 'The spec says so.';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'the crew on the console',
  () => {
    let site: CrewSite;
    let as: ConsoleMe | null = OWNER;
    let names: [string, string];
    const soon = vi.fn(() => Promise.resolve());

    const q = async <T extends object>(sql: string, values: unknown[] = []): Promise<T[]> =>
      (await site.client.query<T>(sql, values)).rows;
    const get = (path = '') => site.app.inject({ method: 'GET', url: `/console/crew${path}` });
    const post = (path: string, payload: object = { reason: WHY }) =>
      site.app.inject({ method: 'POST', url: `/console/crew/${path}`, payload });
    const page = async () => (await get()).json<ConsoleCrewResponse>();
    const acts = async (query = '') => (await get(`/acts${query}`)).json<ConsoleCrewActsResponse>();
    /** Both audits' lines of one action, the console's and the site's. */
    const told = async (action: string) => ({
      console: await q<Record<string, unknown>>(
        `SELECT target_id, reason, previous, next FROM console_audit WHERE actor_id = $1 AND action = $2`,
        [OWNER.id, action],
      ),
      site: await q<Record<string, unknown>>(
        `SELECT target_type, target_id, reason, previous, next FROM audit_log WHERE actor_id = $1 AND action = $2
        ORDER BY target_id`,
        [site.people.fay.id, action],
      ),
    });
    /** A line of the journal as it ended, `days` ago. */
    const line = async (name: string, act: string, days: number, end: Record<string, unknown>) => {
      const row = {
        status: 'done',
        reason: null,
        refusal: null,
        expected: null,
        seen: null,
        route: null,
        http_status: null,
        took_ms: 20,
        said: null,
        target: {},
        ...end,
      };
      await q(
        `INSERT INTO crew_action (name, persona_version, day, number, planned_for, act, seed, status,
         started_at, finished_at, reason, refusal, expected, seen, route, http_status, took_ms, said, target)
       SELECT $1, 1, t::date, 1 + (SELECT count(*) FROM crew_action WHERE name = $1), t, $2, 's', $4,
              t, t, $5, $6, $7, $8, $9, $10, $11, $12, $13
         FROM (SELECT now() - $3 * interval '1 day' AS t) AS past`,
        [
          name,
          act,
          days,
          row.status,
          row.reason,
          row.refusal,
          row.expected,
          row.seen,
          row.route,
          row.http_status,
          row.took_ms,
          row.said,
          JSON.stringify(row.target),
        ],
      );
    };

    beforeAll(async () => {
      site = await crewSite(DATABASE_URL!, { removals: true });
      names = site.crew.map((one) => one.name).sort() as [string, string];
      vi.spyOn(site.app.get(ConsoleSessions, { strict: false }), 'person').mockImplementation(() =>
        Promise.resolve(as),
      );
      vi.spyOn(site.app.get(CrewSchedulerService, { strict: false }), 'soon').mockImplementation(
        soon,
      );
      await q(
        `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, 'O', 'none')`,
        [OWNER.id, OWNER.username],
      );
      await q(`INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'spec')`, [
        site.people.fay.id,
      ]);
      await site.app
        .get(PostgresConsoleStore, { strict: false })
        .linkMember(OWNER.username, site.people.fay.username, 'spec', 'spec');
    }, 240_000);
    afterAll(() => site?.close());
    beforeEach(async () => {
      as = OWNER;
      soon.mockClear();
      await q('SAVEPOINT each');
      return async () => {
        await q('ROLLBACK TO SAVEPOINT each');
      };
    });

    it('is for a console session alone', async () => {
      as = null;
      for (const answer of [
        await get(),
        await get('/acts?page=x'),
        await get('/contacts'),
        await get(`/members/${names[0]}`),
        await get('/members/nobody'),
        await post('members/all/stop', {}),
        await post('members/all/start', {}),
        await post('contacts/anybody/add', {}),
        await post('contacts/anybody/remove', {}),
        await post('removal/preview', {}),
        await post('removal/start', {}),
        await post('removal/give-up', {}),
      ]) {
        expect(answer.statusCode).toBe(401);
        expect(answer.json<ApiError>().error).toBe('unauthenticated');
      }
    });

    it('shows who they are, what each did today, and the model’s day', async () => {
      const [a, b] = names;
      await line(a, 'read_home', 0, { route: 'GET /home', http_status: 200 });
      await line(a, 'post_panel', 0, {
        route: 'POST /x',
        http_status: 201,
        said: 'Leeds at home.',
      });
      await line(a, 'follow', 0, { status: 'skipped', reason: 'enough_for_today', took_ms: null });
      await line(a, 'follow', 2, { route: 'POST /x', http_status: 201 });
      await q(
        `INSERT INTO crew_action (name, persona_version, day, number, planned_for, act, seed)
       SELECT $1, 1, current_date, 90 + n, now() + n * interval '1 hour', act, 's'
         FROM unnest(ARRAY['read_table', 'search']) WITH ORDINALITY AS u (act, n)`,
        [b],
      );
      const crew = await page();
      expect(crew).toMatchObject({
        acting: 'ready',
        today: { waiting: 2, done: 2, refused: 0, failed: 0, skipped: 1 },
        words: { written: 1, stopped: null },
        removal: null,
      });
      expect(Date.parse(crew.made_at!)).not.toBeNaN();
      expect(crew.words.calls.of).toBeGreaterThan(0);
      expect(crew.members.map((one) => one.name)).toEqual(names);
      expect(crew.members[0]).toMatchObject({
        username: `agent-crew-${a}`,
        display_name: 'Agent Spec',
        display_name_fa: 'ربات آزمون',
        acting: true,
        shown: true,
        persona_version: 1,
        today: { waiting: 0, done: 2, refused: 0, failed: 0, skipped: 1 },
        next: null,
        last_change: null,
      });
      expect(crew.members[1]!.next?.act).toBe('read_table');
      expect(crew.members[1]!.last_act_at).toBeNull();

      const answer = await get(`/members/${a}`);
      expect(answer.json<ConsoleCrewMemberResponse>()).toMatchObject({
        member: crew.members[0],
        persona: { version: 1, voice: 'Dry.', habits: { read: 3 } },
      });
      for (const nobody of ['nobody', 'NoBody', "a'--"])
        expect((await get(`/members/${encodeURIComponent(nobody)}`)).statusCode).toBe(404);
    });

    it('says what went wrong once, however often, and leaves out what was expected', async () => {
      const [a, b] = names;
      const refused = { status: 'refused', route: 'POST /x/:id', http_status: 422 };
      await line(a, 'predict', 0, { ...refused, refusal: 'invalid', expected: false, took_ms: 90 });
      await line(b, 'predict', 1, { ...refused, refusal: 'invalid', expected: false, took_ms: 40 });
      await line(b, 'predict', 1, { ...refused, refusal: 'rate_limited', expected: true });
      await line(a, 'follow', 0, { route: 'POST /y', http_status: 201, seen: false });
      await line(a, 'read_home', 0, { route: 'GET /home', http_status: 200, took_ms: 4000 });
      await line(a, 'search', 0, {
        status: 'failed',
        reason: 'site_fault',
        route: 'GET /search',
        http_status: 500,
      });
      // Ours at every release, and one that is over a week old.
      await line(a, 'search', 0, { status: 'failed', reason: 'cut_off' });
      await line(a, 'search', 8, { status: 'failed', reason: 'own_fault' });
      const { troubles } = await page();
      expect(troubles).toHaveLength(4);
      expect(troubles[0]).toMatchObject({
        kind: 'refused',
        act: 'predict',
        route: 'POST /x/:id',
        http_status: 422,
        why: 'invalid',
        times: 2,
        members: 2,
        took_ms: 90,
      });
      expect(troubles.slice(1).map(({ kind, act, why }) => [kind, act, why])).toEqual(
        expect.arrayContaining([
          ['not_seen', 'follow', null],
          ['slow', 'read_home', null],
          ['failed', 'search', 'site_fault'],
        ]),
      );
    });

    it('opens the journal by who, what, how it ended and whether it wrote', async () => {
      const [a, b] = names;
      const { ada } = site.people;
      await line(a, 'predict', 1, {
        route: 'PUT /x',
        http_status: 200,
        target: { fixture: site.match.live },
      });
      await line(a, 'direct_message', 2, {
        route: 'POST /x',
        http_status: 201,
        said: 'Good evening.',
        target: { person: ada.id },
      });
      await line(b, 'join_group', 3, { status: 'skipped', reason: 'no_group_to_join' });
      const all = await acts();
      expect(all).toMatchObject({ total: 3, page: 1 });
      expect(all.acts.map((one) => [one.name, one.act, one.outcome])).toEqual([
        [a, 'predict', 'done'],
        [a, 'direct_message', 'done'],
        [b, 'join_group', 'skipped'],
      ]);
      expect(all.acts[0]!.match).toEqual({
        id: site.match.live,
        home: expect.any(String) as string,
        away: expect.any(String) as string,
      });
      expect(all.acts[1]).toMatchObject({
        member: ada.username,
        said: 'Good evening.',
        match: null,
      });
      const found = async (query: string) => (await acts(query)).acts.map((one) => one.act);
      expect(await found(`?name=${a}&said=true`)).toEqual(['direct_message']);
      expect(await found('?outcome=skipped')).toEqual(['join_group']);
      expect(await found('?act=predict&said=false')).toEqual(['predict']);
      expect(await found('?page=2')).toEqual([]);
      // To a console person with no administrator behind them: not what was between two.
      await line(b, 'group_message', 4, {
        http_status: 201,
        said: 'In a closed one.',
        target: { group: randomUUID() },
      });
      await line(b, 'post_panel', 5, { http_status: 201, said: 'For everybody.', target: {} });
      expect((await acts()).acts.map((one) => one.withheld)).toEqual(Array(5).fill(false));
      await q('DELETE FROM user_role WHERE user_id = $1', [site.people.fay.id]);
      const outside = (await acts()).acts.map(({ act, withheld, member, said }) => [
        act,
        withheld,
        member,
        said,
      ]);
      expect(outside).toEqual([
        ['predict', false, null, null],
        ['direct_message', true, null, null],
        ['join_group', false, null, null],
        ['group_message', true, null, null],
        ['post_panel', false, null, 'For everybody.'],
      ]);
      // What the rest were about, as far as it has a name.
      const [team] = await q<{ id: string; name: string }>('SELECT id, name FROM team LIMIT 1');
      await line(a, 'follow', 6, { http_status: 200, target: { team: team!.id } });
      await line(a, 'search', 6, { http_status: 200, target: { q: 'derby' } });
      await line(a, 'save_story', 6, { http_status: 200, target: { story: randomUUID() } });
      const about = async (act: string) => (await acts(`?act=${act}`)).acts.map((one) => one.about);
      expect(await about('follow')).toEqual([team!.name]);
      expect(await about('search')).toEqual(['derby']);
      expect(await about('save_story')).toEqual([null]);
      for (const wrong of ['?outcome=won', '?page=0', '?page=501', '?said=1', '?act=A%20b'])
        expect((await get(`/acts${wrong}`)).statusCode).toBe(400);
    });

    it('stops one or all with its sessions, starts what was read, and says both in the two audits', async () => {
      const [a, b] = names;
      const id = site.crew.find((one) => one.name === a)!.id;
      await q(
        `INSERT INTO session (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')`,
        [id, randomUUID()],
      );
      expect((await post(`members/${a}/stop`, {})).statusCode).toBe(400);
      const stopped = await post(`members/${a}/stop`);
      expect(stopped.json<ConsoleCrewChangedResponse>()).toEqual({ changed: [a], under_way: 0 });
      expect(
        await q('SELECT 1 FROM session WHERE user_id = $1 AND revoked_at IS NULL', [id]),
      ).toEqual([]);
      expect((await post(`members/${a}/stop`)).statusCode).toBe(409);
      const read = await page();
      expect(read.members.map((one) => one.acting)).toEqual([false, true]);
      expect(read.members[0]!.last_change).toMatchObject({
        change: 'stopped',
        by: site.people.fay.username,
        reason: WHY,
      });
      expect((await post('members/all/stop')).json()).toMatchObject({ changed: [b] });

      // Of what was read, and not of what it was before.
      const seen = read.members[0]!.switched_at;
      expect(
        (await post('members/all/start', { reason: WHY, seen: '2020-01-01T00:00:00.000Z' }))
          .statusCode,
      ).toBe(409);
      const started = await post('members/all/start', { reason: WHY, seen });
      expect(started.json()).toEqual({ changed: names, under_way: 0 });
      expect((await post('members/all/start', { reason: WHY, seen })).statusCode).toBe(409);
      expect((await post('members/nobody/stop')).statusCode).toBe(404);

      const stops = await told('crew.stopped');
      expect(stops.console.map((row) => row['target_id']).sort()).toEqual([a, 'all'].sort());
      expect(stops.site).toHaveLength(2);
      expect(stops.site.find((row) => row['target_id'] === id)).toEqual({
        target_type: 'crew',
        target_id: id,
        reason: WHY,
        previous: { acting: true },
        next: { acting: false, sessions_ended: 1 },
      });
      expect((await told('crew.started')).console).toEqual([
        {
          target_id: 'all',
          reason: WHY,
          previous: { crew: names, acting: false },
          next: { crew: names, acting: true },
        },
      ]);
    });

    it('starts all of them by the newest switch on the page, also of one whose account is gone', async () => {
      const [a, b] = names;
      await post('members/all/stop');
      await q('UPDATE crew_member SET user_id = NULL WHERE name = $1', [a]);
      // One transaction has one time, so the later switch is said by hand.
      await q('SET LOCAL session_replication_role = replica');
      await q(`UPDATE crew_member SET updated_at = now() + interval '1 minute' WHERE name = $1`, [
        a,
      ]);
      await q('SET LOCAL session_replication_role = origin');
      const { members } = await page();
      const seen = members.map((one) => one.switched_at).sort();
      expect(seen[0]).not.toBe(seen[1]);
      expect((await post('members/all/start', { reason: WHY, seen: seen[0] })).statusCode).toBe(
        409,
      );
      const started = await post('members/all/start', { reason: WHY, seen: seen[1] });
      expect(started.json()).toMatchObject({ changed: [b] });
    });

    it('shows one whose persona is not whole as far as it goes, and still stops it', async () => {
      const [a] = names;
      await q(
        `INSERT INTO crew_persona (name, version, persona) VALUES ($1, 2, '{"mission":"news","language":"fa"}')`,
        [a],
      );
      const { members } = await page();
      expect(members.map((one) => [one.whole, one.display_name === one.name])).toEqual([
        [false, true],
        [true, false],
      ]);
      const alone = (await get(`/members/${a}`)).json<ConsoleCrewMemberResponse>();
      expect([alone.member.mission, alone.member.language, alone.persona]).toEqual([
        'news',
        'fa',
        null,
      ]);
      // It is stopped whatever follows; how much is under way could not be read here.
      const quiet = vi.spyOn(site.app.get(CrewService, { strict: false }), 'quiet');
      quiet.mockRejectedValueOnce(new Error('no database'));
      const stopped = await post(`members/${a}/stop`);
      quiet.mockRestore();
      expect([stopped.statusCode, stopped.json()]).toEqual([
        200,
        { changed: [a], under_way: null },
      ]);
    });

    it('keeps the list of members they may speak with: people alone, active to be put on', async () => {
      const { ada, bo } = site.people;
      const offered = async () =>
        (await get('/contacts')).json<ConsoleCrewContactsResponse>().choices!.members;
      const names = async () => (await offered()).map((one) => one.username);
      expect(await offered()).toContainEqual({
        username: ada.username,
        display_name: expect.any(String) as string,
      });
      expect(await names()).not.toContain(site.crew[0].username);
      // Only who is listed: the specs beside this one make members of their own in the same database.
      const before = (await page()).contacts.listed;
      expect((await post(`contacts/${ada.username}/add`)).json()).toEqual({
        username: ada.username,
        listed: true,
      });
      expect((await post(`contacts/${ada.username}/add`)).statusCode).toBe(409);
      expect((await page()).contacts.listed).toBe(before + 1);
      const listed = async () =>
        (await get('/contacts')).json<ConsoleCrewContactsResponse>().contacts;
      expect((await listed()).find((one) => one.username === ada.username)).toMatchObject({
        active: true,
        added: { by: site.people.fay.username, reason: WHY },
      });
      // Who is on the list is no choice, and who left the site is none either.
      expect(await names()).not.toContain(ada.username);
      expect(await names()).toContain(bo.username);
      // Neither one of the crew, nor nobody, nor one who is gone.
      await q("UPDATE user_account SET status = 'suspended' WHERE id = ANY ($1)", [
        [ada.id, bo.id],
      ]);
      expect(await names()).not.toContain(bo.username);
      for (const wrong of [site.crew[0].username, 'nobody_here', bo.username, 'x'.repeat(90)])
        expect((await post(`contacts/${wrong}/add`)).statusCode).toBe(404);
      expect((await listed()).find((one) => one.username === ada.username)?.active).toBe(false);
      // Off the list is always possible.
      expect((await post(`contacts/${ada.username}/remove`)).statusCode).toBe(200);
      expect((await post(`contacts/${ada.username}/remove`)).statusCode).toBe(409);
      expect(await q('SELECT 1 FROM crew_contact WHERE member_id = $1', [ada.id])).toEqual([]);
      const removed = await told('crew.contact_removed');
      // By id in both: the name goes with the account.
      expect(removed.console.map((one) => one.target_id)).toEqual([ada.id]);
      expect(removed.site).toEqual([
        {
          target_type: 'user_account',
          target_id: ada.id,
          reason: WHY,
          previous: { crew_contact: true },
          next: { crew_contact: false },
        },
      ]);
    });

    it('removes what they did only with the preview’s number, and gives up when asked', async () => {
      const [a] = names;
      const [one] = site.crew;
      const { ada } = site.people;
      // Whether the match's talk is open is asked elsewhere.
      await q('SET LOCAL session_replication_role = replica');
      await q(`INSERT INTO panel_post (fixture_id, author_id, body) VALUES ($1, $2, 'A post.')`, [
        site.match.live,
        one.id,
      ]);
      await q('SET LOCAL session_replication_role = origin');
      const [group] = await site.ids(
        `INSERT INTO user_group (slug, name, visibility, created_by) VALUES ('spec-crew', 'Theirs', 'public', $1)
       RETURNING id`,
        [one.id],
      );
      await q(
        `INSERT INTO group_member (group_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'member')`,
        [group, one.id, ada.id],
      );
      const what = { scope: 'activity', names: null };
      for (const wrong of [
        {},
        { scope: 'all', names: null },
        { scope: 'activity', names: [] },
        { ...what, more: 1 },
      ])
        expect((await post('removal/preview', wrong)).statusCode).toBe(400);
      expect((await post('removal/preview', { ...what, names: ['nobody'] })).statusCode).toBe(404);
      const answer = await post('removal/preview', what);
      const preview = answer.json<ConsoleCrewRemovalPreview>();
      expect(preview).toMatchObject({ scope: 'activity', names, gone: { posts: 1 } });
      expect(preview.groups).toEqual([
        { id: group, name: 'Theirs', goes: 'person', to: ada.username },
      ]);
      const start = (more: object) => post('removal/start', { ...what, reason: WHY, ...more });
      // More than can be counted at once is said, for fewer of them can.
      const count = vi.spyOn(site.app.get(CrewRemovalService, { strict: false }), 'preview');
      for (const ask of [() => post('removal/preview', what), () => start({ total: 1 })]) {
        count.mockRejectedValueOnce(new RemovalBusyError('too_much'));
        const said = await ask();
        expect([said.statusCode, said.json<ApiError>().message]).toEqual([
          409,
          'It is too much to count at once; ask for fewer of them.',
        ]);
      }
      count.mockRestore();
      for (const total of [undefined, '3', -1, 1.5])
        expect((await start({ total })).statusCode).toBe(400);
      expect((await start({ total: preview.total + 1 })).statusCode).toBe(409);
      expect((await page()).removal).toBeNull();
      expect(soon).not.toHaveBeenCalled();
      const started = await start({ total: preview.total });
      expect(started.statusCode).toBe(200);
      expect(soon).toHaveBeenCalledOnce();
      const { removal, members } = await page();
      expect(removal).toMatchObject({
        id: started.json<{ id: string }>().id,
        state: 'running',
        total: preview.total,
        asked: { by: site.people.fay.username, reason: WHY },
      });
      expect(members.some((member) => member.acting)).toBe(false);
      // Each of them says who stopped it, and what it was before.
      expect(members.map((member) => member.last_change)).toMatchObject(
        names.map(() => ({ change: 'stopped', by: site.people.fay.username, reason: WHY })),
      );
      expect((await told('crew.stopped')).site.map((row) => row['previous'])).toEqual(
        names.map(() => ({ acting: true })),
      );
      // One at a time, and nobody starts under it.
      expect((await start({ total: preview.total })).statusCode).toBe(409);
      expect((await post('removal/preview', what)).statusCode).toBe(409);
      const seen = members[0]!.switched_at;
      const again = await post(`members/${a}/start`, { reason: WHY, seen });
      expect([again.statusCode, again.json<ApiError>().message]).toEqual([
        409,
        'What it did is being removed now.',
      ]);
      // What is kept for good holds ids, never the name somebody goes by.
      const [kept] = await q<{ preview: unknown }>('SELECT preview FROM crew_removal');
      expect(JSON.stringify(kept)).not.toContain(ada.username);
      expect((await post('removal/give-up')).statusCode).toBe(200);
      expect((await post('removal/give-up')).statusCode).toBe(409);
      expect((await page()).removal).toMatchObject({ state: 'given_up' });
      expect((await told('crew.removal_started')).console).toEqual([
        {
          target_id: 'all',
          reason: WHY,
          previous: { acting: names },
          next: { scope: 'activity', names, total: preview.total, acting: [] },
        },
      ]);
      expect((await told('crew.removal_given_up')).site).toHaveLength(1);
    });

    it('changes nothing for a console person with no administrator behind them', async () => {
      await q('DELETE FROM user_role WHERE user_id = $1', [site.people.fay.id]);
      const read = await page();
      expect(read.acting).toBe('link_closed');
      const seen = read.members[0]!.switched_at;
      const removal = { scope: 'activity', names: null };
      const preview = vi.spyOn(site.app.get(CrewRemovalService, { strict: false }), 'preview');
      for (const answer of [
        await post('members/all/stop'),
        await post('members/all/start', { reason: WHY, seen }),
        await post(`contacts/${site.people.ada.username}/add`),
        await post('removal/preview', removal),
        await post('removal/start', { ...removal, total: 0, reason: WHY }),
        await post('removal/give-up'),
      ])
        expect([answer.statusCode, answer.json<ApiError>().error]).toEqual([403, 'forbidden']);
      expect((await get('/contacts')).json<ConsoleCrewContactsResponse>().choices).toBeNull();
      expect(preview).not.toHaveBeenCalled();
      preview.mockRestore();
      expect((await page()).members.every((one) => one.acting)).toBe(true);
    });
  },
);
