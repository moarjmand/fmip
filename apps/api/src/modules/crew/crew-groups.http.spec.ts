import type { Group, GroupPoll, GroupSummary } from '@fmip/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CrewMemberOfSpec, type CrewSite, crewSite } from '../../testing/crew-site';
import { insertCrew } from '../../testing/robot';

/**
 * What the crew does in groups (T-2459, D-658), through the whole site, one
 * after another as it would in a week. Nothing of it stands in the audit of
 * what people decide, and no number of people moves.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the crew in groups', () => {
  let site: CrewSite;
  let one: CrewMemberOfSpec;
  let other: CrewMemberOfSpec;
  /** The lines of this spec's own transaction: the specs beside it write and delete theirs meanwhile. */
  const audit = async (): Promise<string[]> =>
    (
      await site.client.query<{ action: string }>(
        'SELECT action FROM audit_log WHERE created_at = now()',
      )
    ).rows.map((row) => row.action);
  beforeAll(async () => {
    site = await crewSite(DATABASE_URL!);
    [one, other] = site.crew;
  }, 240_000);
  afterAll(() => site?.close());

  const list = (person: { id: string }) =>
    site.client.query(`INSERT INTO crew_contact (member_id, reason) VALUES ($1, 'spec')`, [
      person.id,
    ]);
  const group = async (slug: string, members: { id: string }[], language: string) => {
    const [id] = await site.ids(
      `INSERT INTO user_group (slug, name, visibility, created_by, language)
       VALUES ($1, $1, 'public', $2, $3) RETURNING id`,
      [slug, members[0]!.id, language],
    );
    await site.client.query(
      `INSERT INTO group_member (group_id, user_id, role)
       SELECT $2, who.id, CASE WHEN n = 1 THEN 'owner' ELSE 'member' END
         FROM unnest($1::uuid[]) WITH ORDINALITY AS who (id, n)`,
      [members.map((member) => member.id), id],
    );
    return id!;
  };
  const found = async (q: string): Promise<GroupSummary | undefined> =>
    (await site.app.inject({ method: 'GET', url: `/groups?q=${encodeURIComponent(q)}` })).json<{
      groups: GroupSummary[];
    }>().groups[0];

  it('opens one group of its own, whose name says whose it is', async () => {
    expect(await site.act(one, 'group_message')).toMatchObject({ reason: 'in_no_group' });
    expect(await site.act(one, 'create_group')).toMatchObject({
      status: 'done',
      http_status: 201,
      seen: true,
    });
    expect(await site.act(one, 'create_group')).toMatchObject({ reason: 'has_its_group' });
    // The whole crew opens one a day.
    expect(await site.act(other, 'create_group')).toMatchObject({ reason: 'enough_for_today' });
    expect(await found('Robots on')).toMatchObject({
      slug: `robots-${one.name}`,
      member_count: 0,
      robot_count: 1,
    });
  });

  it('invites the others of the crew, who accept', async () => {
    const seeds = ['a', 'b', 'c', 'd', 'e', 'f'];
    let row = await site.act(one, 'invite_to_group', 'first');
    for (const seed of seeds)
      if (row.status !== 'done') row = await site.act(one, 'invite_to_group', seed);
    expect(row).toMatchObject({ status: 'done', seen: true, target: { member: other.id } });
    expect(await site.act(other, 'join_group')).toMatchObject({
      status: 'done',
      seen: true,
      target: { answer: 'yes' },
    });
    expect(await found('Robots on')).toMatchObject({ member_count: 0, robot_count: 2 });
  });

  it('talks there in turn, opens a room for a match, asks and votes', async () => {
    site.model.answers = ['The table is tight.', 'فاصله‌ها کم است.'];
    expect(await site.act(one, 'group_message')).toMatchObject({ status: 'done', seen: true });
    expect(await site.act(one, 'group_message')).toMatchObject({ reason: 'its_turn_is_over' });
    expect(await site.act(other, 'group_message')).toMatchObject({ status: 'done', seen: true });
    // Its own line of the robot before it is what it answered.
    expect(site.model.prompts.at(-1)).toContain('The table is tight.');

    expect(await site.act(one, 'open_thread')).toMatchObject({ status: 'done', seen: true });
    expect(await site.act(other, 'create_poll')).toMatchObject({ status: 'skipped' });
    // The group speaks English, and so does its poll.
    expect(await site.act(one, 'create_poll')).toMatchObject({ status: 'done', seen: true });
    // One room a day and one open poll of the whole crew: the other places are the group's.
    for (const member of [one, other]) {
      expect(await site.act(member, 'open_thread')).toMatchObject({ reason: 'nothing_to_open' });
      expect(await site.act(member, 'create_poll')).toMatchObject({ reason: 'nothing_to_ask' });
    }
    for (const member of [one, other])
      expect(await site.act(member, 'vote_poll')).toMatchObject({ status: 'done', seen: true });
    expect(await site.act(one, 'vote_poll')).toMatchObject({ reason: 'no_open_poll' });
    const { rows } = await site.client.query<{ question: string }>(
      'SELECT question FROM group_poll WHERE created_by = $1',
      [one.id],
    );
    expect(rows).toEqual([{ question: expect.stringContaining('who wins?') as string }]);
  });

  it('goes into a group with people only where all of them agreed to talk with it', async () => {
    const { ada, bo } = site.people;
    const id = await group('spec-persian-people', [ada, bo], 'fa');
    await list(ada);
    expect(await site.act(other, 'join_group')).toMatchObject({ reason: 'no_group_to_join' });
    await list(bo);
    expect(await site.act(other, 'join_group')).toMatchObject({
      status: 'done',
      seen: true,
      target: { group: id },
    });

    // Three of them at most: the fourth stays outside.
    await site.client.query('DELETE FROM group_member WHERE group_id = $1 AND user_id = $2', [
      id,
      other.id,
    ]);
    for (const n of [1, 2, 3])
      await site.client.query(
        `INSERT INTO group_member (group_id, user_id, role) VALUES ($1, $2, 'member')`,
        [id, await insertCrew(site.client, `x${one.name}${String(n)}`)],
      );
    expect(await site.act(other, 'join_group')).toMatchObject({ reason: 'no_group_to_join' });
  });

  it('declines a stranger’s invitation, and asks a listed person into a group once', async () => {
    const { ada, bo, cyd, eve } = site.people;
    const id = await group('spec-strangers', [eve], 'en');
    await site.client.query(
      'INSERT INTO group_invite (group_id, invitee_id, invited_by) VALUES ($1, $2, $3)',
      [id, one.id, eve.id],
    );
    expect(await site.act(one, 'join_group')).toMatchObject({
      status: 'done',
      target: { group: id, answer: 'no' },
      seen: true,
    });
    // The word of a robot is not enough either, where somebody is inside who agreed to nothing.
    await site.client.query(
      `INSERT INTO group_member (group_id, user_id, role) VALUES ($1, $2, 'member')`,
      [id, other.id],
    );
    await site.client.query(`UPDATE user_group SET invite_policy = 'members' WHERE id = $1`, [id]);
    for (let n = 0; n < 6; n += 1)
      expect(await site.act(other, 'invite_to_group', `into-${String(n)}`)).not.toMatchObject({
        target: { group: id },
      });
    await site.client.query(
      'INSERT INTO group_invite (group_id, invitee_id, invited_by) VALUES ($1, $2, $3)',
      [id, one.id, other.id],
    );
    expect(await site.act(one, 'join_group', 'again')).toMatchObject({
      target: { group: id, answer: 'no' },
    });
    await list(cyd);
    const invited: string[] = [];
    for (let n = 0; n < 30; n += 1) {
      const row = await site.act(one, 'invite_to_group', `people-${String(n)}`);
      if (row.target['person'] !== undefined) invited.push(row.target['person']);
    }
    expect(invited.sort()).toEqual([ada.id, bo.id, cyd.id].sort());
  });

  it('counts people alone in what people see, and writes no line in their audit', async () => {
    const { ada } = site.people;
    const slug = `robots-${one.name}`;
    await site.client.query(
      `INSERT INTO group_member (group_id, user_id, role)
       SELECT id, $2, 'member' FROM user_group WHERE slug = $1`,
      [slug, ada.id],
    );
    const page = async <T>(url: string): Promise<T> => (await site.as(ada, 'GET', url)).json<T>();
    const { group: seen } = await page<{ group: Group }>(`/groups/${slug}`);
    expect(seen).toMatchObject({ member_count: 1, robot_count: 2 });
    const { polls } = await page<{ polls: GroupPoll[] }>(`/groups/${slug}/polls`);
    expect(polls[0]).toMatchObject({ my_vote: null });
    expect(await audit()).toEqual([]);
    // Which it would see: a line of a person's here is one of this transaction's.
    await site.client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason)
       VALUES ($1::uuid, 'spec.line', 'user', $1::uuid::text, 'spec')`,
      [ada.id],
    );
    expect(await audit()).toEqual(['spec.line']);
  });

  it('is silent in a shared group after a member it is blocked with, and goes to none of theirs (T-2481)', async () => {
    const { ada, bo } = site.people;
    // Both are on the list since the specs above, whatever they took off it.
    await site.client.query(
      `INSERT INTO crew_contact (member_id, reason) VALUES ($1, 'spec'), ($2, 'spec')
       ON CONFLICT DO NOTHING`,
      [ada.id, bo.id],
    );
    const id = await group('spec-blocked', [ada], 'en');
    await site.client.query('INSERT INTO user_block (blocker_id, blocked_id) VALUES ($1, $2)', [
      ada.id,
      one.id,
    ]);
    expect(await site.act(one, 'join_group')).toMatchObject({ reason: 'no_group_to_join' });
    await site.client.query(
      `INSERT INTO group_member (group_id, user_id, role) VALUES ($1, $2, 'member'), ($1, $3, 'member')`,
      [id, one.id, bo.id],
    );
    // In this group alone, so that no other room is the one it finds.
    await site.client.query('SET LOCAL session_replication_role = replica');
    await site.client.query('DELETE FROM group_member WHERE user_id = $1 AND group_id <> $2', [
      one.id,
      id,
    ]);
    await site.client.query('SET LOCAL session_replication_role = DEFAULT');
    const [room] = await site.ids(
      `INSERT INTO conversation (kind, group_id) VALUES ('group', $1) RETURNING id`,
      [id],
    );
    const line = (author: string, body: string) =>
      site.client.query(
        'INSERT INTO message (conversation_id, author_id, body) VALUES ($1, $2, $3)',
        [room, author, body],
      );
    await line(ada.id, 'Who takes this one?');
    const asked = site.model.prompts.length;
    expect(await site.act(one, 'group_message')).toMatchObject({ reason: 'not_on_the_list' });
    expect(site.model.prompts).toHaveLength(asked);
    // Somebody else’s line after it is answered as ever.
    await line(bo.id, 'I say the home side.');
    site.model.answers = ['The table leans one way.'];
    expect(await site.act(one, 'group_message')).toMatchObject({
      status: 'done',
      target: { group: id, person: bo.id },
    });
  });
});
