import { type ApiError, ROBOT_NOT_OPEN_MESSAGE, type FriendStatusResponse } from '@fmip/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CrewMemberOfSpec, type CrewSite, crewSite } from '../../testing/crew-site';

/**
 * The crew's friends and private messages (T-2460, D-658 point 6), through the
 * whole site: with the members on the list alone, in both directions, and with
 * nobody who has been taken off it.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the crew in private', () => {
  let site: CrewSite;
  let one: CrewMemberOfSpec;
  let other: CrewMemberOfSpec;
  beforeAll(async () => {
    site = await crewSite(DATABASE_URL!);
    [one, other] = site.crew;
  }, 240_000);
  afterAll(() => site?.close());

  const list = (person: { id: string }) =>
    site.client.query(`INSERT INTO crew_contact (member_id, reason) VALUES ($1, 'spec')`, [
      person.id,
    ]);
  const unlist = (person: { id: string }) =>
    site.client.query('DELETE FROM crew_contact WHERE member_id = $1', [person.id]);
  const status = async (person: { id: string }, robot: CrewMemberOfSpec) =>
    (
      await site.as(person, 'GET', `/me/friend-status/${robot.username}`)
    ).json<FriendStatusResponse>().status;
  /** Tries seeds until the act turns to this person. */
  const until = async (robot: CrewMemberOfSpec, act: string, person: { id: string }) => {
    for (let n = 0; n < 12; n += 1) {
      const row = await site.act(robot, act, `${act}-${String(n)}`);
      if (row.target['person'] === person.id) return row;
    }
    throw new Error(`${act} never turned to this person`);
  };
  const said = async (conversation: string): Promise<string[]> =>
    (
      await site.client.query<{ body: string }>(
        'SELECT body FROM message WHERE conversation_id = $1 ORDER BY seq',
        [conversation],
      )
    ).rows.map((row) => row.body);

  it('is refused in words to a member who is not on the list, whichever way they try', async () => {
    const { eve } = site.people;
    expect(await status(eve, one)).toBe('robot_not_open');
    const asked = await site.as(eve, 'POST', `/me/friend-requests/${one.username}`);
    expect(asked.statusCode).toBe(403);
    expect(asked.json<ApiError>()).toEqual({
      error: 'robot_not_open',
      message: ROBOT_NOT_OPEN_MESSAGE,
    });
    // Nor into a group of theirs, and there the same sentence (D-659).
    const [group] = await site.ids(
      `INSERT INTO user_group (slug, name, visibility, created_by) VALUES ('spec-eves', 'Eves', 'public', $1)
       RETURNING id`,
      [eve.id],
    );
    await site.client.query(
      `INSERT INTO group_member (group_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [group, eve.id],
    );
    const invited = await site.as(eve, 'POST', `/groups/spec-eves/invites/${one.username}`);
    expect([invited.statusCode, invited.json<ApiError>().error]).toEqual([403, 'robot_not_open']);
    // And the other way round: none of them brings somebody in who is not on the list.
    const [theirs] = await site.ids(
      `INSERT INTO user_group (slug, name, visibility, created_by) VALUES ('spec-ones', 'Ones', 'public', $1)
       RETURNING id`,
      [one.id],
    );
    await site.client.query(
      `INSERT INTO group_member (group_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [theirs, one.id],
    );
    const asks = await site.as(one, 'POST', `/groups/spec-ones/invites/${eve.username}`);
    expect([asks.statusCode, asks.json<ApiError>().error]).toEqual([403, 'robot_not_open']);
    expect(
      await site.ids('SELECT invitee_id AS id FROM group_invite WHERE group_id = $1', [theirs]),
    ).toEqual([]);
    // Nothing stands of it, and a person is asked as before.
    expect(await status(eve, one)).toBe('robot_not_open');
    const { fay } = site.people;
    expect((await site.as(eve, 'POST', `/me/friend-requests/${fay.username}`)).statusCode).toBe(
      204,
    );
  });

  it('asks the others of the crew and the listed, each once, and never a stranger', async () => {
    const { ada } = site.people;
    await list(ada);
    const asked: string[] = [];
    for (let n = 0; n < 6; n += 1) {
      const row = await site.act(one, 'friend_request', `ask-${String(n)}`);
      if (row.status !== 'done') {
        expect(row).toMatchObject({ status: 'skipped', reason: 'nobody_to_ask' });
        continue;
      }
      expect(row).toMatchObject({ http_status: 204, seen: true });
      asked.push((row.target['person'] ?? row.target['member'])!);
    }
    expect(asked.sort()).toEqual([ada.id, other.id].sort());
    expect(await status(ada, one)).toBe('request_received');
  });

  it('accepts a request, a person’s before a robot’s', async () => {
    const { ada, bo } = site.people;
    await list(bo);
    expect(await site.act(one, 'answer_requests')).toMatchObject({ reason: 'no_request' });
    expect((await site.as(bo, 'POST', `/me/friend-requests/${other.username}`)).statusCode).toBe(
      204,
    );
    expect(await site.act(other, 'answer_requests')).toMatchObject({
      status: 'done',
      seen: true,
      target: { person: bo.id, answer: 'yes' },
    });
    expect(await site.act(other, 'answer_requests')).toMatchObject({
      status: 'done',
      seen: true,
      target: { member: one.id, answer: 'yes' },
    });
    expect(
      (await site.as(ada, 'POST', `/me/friend-requests/${one.username}/accept`)).statusCode,
    ).toBe(204);
    expect(await status(ada, one)).toBe('friends');
  });

  it('writes to a friend once, and waits for an answer', async () => {
    const { ada } = site.people;
    site.model.answers = Array.from({ length: 12 }, (_, n) => `Line ${String(n)}.`);
    const first = await until(one, 'direct_message', ada);
    expect(first).toMatchObject({ status: 'done', http_status: 201, seen: true });
    expect(first.said).toMatch(/^Line \d+\.$/);
    expect(await said(first.target['conversation']!)).toEqual([first.said]);
    // Nobody answered: nothing more is said to either of them.
    for (const seed of ['x', 'y', 'z'])
      expect(await site.act(one, 'direct_message', seed)).toMatchObject({
        status: 'skipped',
        reason: 'nobody_to_write_to',
      });
  });

  it('answers what a listed person wrote, having read it', async () => {
    const { ada } = site.people;
    const [room] = await site.ids(
      `SELECT id FROM conversation WHERE kind = 'direct' AND $1 IN (pair_low, pair_high)`,
      [ada.id],
    );
    const sent = await site.as(ada, 'POST', `/me/conversations/${room!}/messages`, {
      body: 'Who wins tomorrow?',
    });
    expect(sent.statusCode).toBe(201);
    site.model.answers = ['United have the better start.'];
    const row = await site.act(one, 'direct_message');
    expect(row).toMatchObject({
      status: 'done',
      seen: true,
      target: { conversation: room, person: ada.id, reply: 'yes' },
    });
    expect(site.model.prompts.at(-1)).toContain('Who wins tomorrow?');
    expect((await said(room!)).at(-1)).toBe('United have the better start.');
  });

  it('writes nothing more to a member taken off the list, and reads nothing of theirs', async () => {
    const { ada, bo } = site.people;
    const [room] = await site.ids(
      `SELECT id FROM conversation WHERE kind = 'direct' AND $1 IN (pair_low, pair_high)`,
      [ada.id],
    );
    const before = await said(room!);
    // One more line of theirs stands unanswered; then they are taken off.
    await site.as(ada, 'POST', `/me/conversations/${room!}/messages`, { body: 'And after that?' });
    await unlist(ada);
    const asked = site.model.prompts.length;
    site.model.answers = ['This must not be said.'];
    const row = await site.act(one, 'direct_message');
    expect(row).toMatchObject({ status: 'skipped', reason: 'not_on_the_list' });
    expect(site.model.prompts).toHaveLength(asked);
    expect(await said(room!)).toEqual([...before, 'And after that?']);

    // The member is told, in the conversation that stands.
    const late = await site.as(ada, 'POST', `/me/conversations/${room!}/messages`, {
      body: 'Hello?',
    });
    expect(late.statusCode).toBe(403);
    expect(late.json<ApiError>().error).toBe('robot_not_open');
    // Still friends, so that the member can end it; and a new conversation is not opened.
    expect(await status(ada, one)).toBe('friends');
    expect(
      (await site.as(ada, 'POST', `/me/conversations/direct/${one.username}`)).statusCode,
    ).toBe(403);

    // A request that was waiting when its sender was taken off is declined, not left.
    expect((await site.as(bo, 'POST', `/me/friend-requests/${one.username}`)).statusCode).toBe(204);
    await unlist(bo);
    expect(await site.act(one, 'answer_requests')).toMatchObject({
      status: 'done',
      seen: true,
      target: { person: bo.id, answer: 'no' },
    });
  });
});
