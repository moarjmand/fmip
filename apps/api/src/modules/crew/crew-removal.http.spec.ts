import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { type CrewSite, crewSite } from '../../testing/crew-site';
import { CrewRemovalService, RemovalBusyError } from './crew-removal.service';

/**
 * Taking away what the crew did (T-2463, D-658 point 9), on a site where two of
 * them have done everything a member can do once, among people who did too:
 * nothing of theirs is left where it could go, nothing of anybody else's is
 * touched, and one that is cut off or held goes on.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the crew’s removal', () => {
  let site: CrewSite;
  let removal: CrewRemovalService;
  let both: string[];
  const why = { reason: 'the month is over', by: '' };

  beforeAll(async () => {
    site = await crewSite(DATABASE_URL!, { removals: true });
    removal = site.app.get(CrewRemovalService);
    both = site.crew.map((one) => one.name);
    why.by = site.people.fay.id;
    await site.client.query(
      `INSERT INTO user_role (user_id, role, granted_by, reason) VALUES ($1, 'admin', $1, 'spec')`,
      [why.by],
    );
    await everything();
  }, 120_000);
  afterAll(async () => {
    await site.close();
  });
  beforeEach(async () => {
    await site.client.query('SAVEPOINT world');
  });
  afterEach(async () => {
    await site.client.query('ROLLBACK TO SAVEPOINT world');
  });

  const q = async <T extends object = { id: string }>(
    sql: string,
    values: unknown[] = [],
  ): Promise<T[]> => (await site.client.query<T>(sql, values)).rows;
  const id = async (sql: string, values: unknown[]): Promise<string> =>
    (await q(sql, values))[0]!.id;

  const seen: Record<string, string> = {};
  let seq = 0;
  const say = (
    room: string,
    who: string,
    body: string,
    to: string | null = null,
  ): Promise<string> =>
    id(
      `INSERT INTO message (conversation_id, seq, author_id, body, reply_to_id, created_at)
       VALUES ($1, $2::int, $3, $4, $5, now() - interval '1 day' + $2::int * interval '1 minute')
       RETURNING id`,
      [room, (seq += 1), who, body, to],
    );
  const group = async (name: string, of: [string, string][]): Promise<[string, string]> => {
    const made = await id(
      `INSERT INTO user_group (slug, name, visibility, created_by)
       VALUES ($1, $1, 'public', $2) RETURNING id`,
      [`${name}-${randomUUID().slice(0, 8)}`, of[0]![0]],
    );
    for (const [n, [who, role]] of of.entries())
      await q(
        `INSERT INTO group_member (group_id, user_id, role, joined_at)
         VALUES ($1, $2, $3, now() - interval '9 days' + $4 * interval '1 day')`,
        [made, who, role, n],
      );
    const room = await id(
      `INSERT INTO conversation (kind, group_id) VALUES ('group', $1) RETURNING id`,
      [made],
    );
    return [made, room];
  };
  const direct = async (one: string, other: string): Promise<string> => {
    const room = await id(
      `INSERT INTO conversation (kind, pair_low, pair_high)
       VALUES ('direct', least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid)) RETURNING id`,
      [one, other],
    );
    await q(
      'INSERT INTO conversation_participant (conversation_id, user_id) VALUES ($1, $2), ($1, $3)',
      [room, one, other],
    );
    return room;
  };

  /** A pick with two versions, one settled; a post on it; an analysis that was read and published. */
  async function works(who: string): Promise<{ post: string }> {
    const run = await id('INSERT INTO settlement_run (fixture_id) VALUES ($1) RETURNING id', [
      site.match.live,
    ]);
    const pick = await id(
      'INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2) RETURNING id',
      [who, site.match.live],
    );
    const [first] = await q(
      `INSERT INTO prediction_version (prediction_id, version_number, outcome, confidence)
       SELECT $1, n, 'home', 3 FROM generate_series(1, 2) AS n RETURNING id`,
      [pick],
    );
    await q(
      `INSERT INTO settlement
         (run_id, prediction_id, version_id, fixture_id, status, void_reason, score_predicted, confidence)
       VALUES ($1, $2, $3, $4, 'void', 'postponed', false, 3)`,
      [run, pick, first!.id, site.match.live],
    );
    const post = await id(
      `INSERT INTO panel_post (fixture_id, author_id, body, link_kind, link_prediction_version_id)
       VALUES ($1, $2, 'A post.', 'prediction', $3) RETURNING id`,
      [site.match.live, who, first!.id],
    );
    const analysis = await id(
      'INSERT INTO community_analysis (fixture_id, author_id) VALUES ($1, $2) RETURNING id',
      [site.match.live, who],
    );
    const words = "'home', 3, 'Why.'";
    const submission = await id(
      `INSERT INTO community_analysis_submission
         (analysis_id, attempt, predicted_outcome, confidence, reasoning)
       VALUES ($1, 1, ${words}) RETURNING id`,
      [analysis],
    );
    await q(
      `INSERT INTO community_analysis_version
         (analysis_id, submission_id, version_number, predicted_outcome, confidence, reasoning)
       VALUES ($1, $2, 1, ${words})`,
      [analysis, submission],
    );
    await q(
      `INSERT INTO community_analysis_draft (analysis_id, predicted_outcome, confidence, reasoning)
       VALUES ($1, ${words})`,
      [analysis],
    );
    await q(
      `INSERT INTO community_analysis_review (submission_id, reviewer_id, decision, reason)
       VALUES ($1, $2, 'approved', 'Sound.')`,
      [submission, site.people.fay.id],
    );
    return { post };
  }

  /** Written with the guards asleep: who may do each is asked in the specs of the acts. */
  async function everything(): Promise<void> {
    const [a, b] = site.crew.map((one) => one.id) as [string, string];
    const { ada, bo, cyd, dan } = site.people;
    await q('SET LOCAL session_replication_role = replica');

    // Its own group with people in it, a moderator who came last among them.
    const [club, room] = await group('club', [
      [a, 'owner'],
      [b, 'member'],
      [ada.id, 'member'],
      [bo.id, 'moderator'],
    ]);
    const asked = await say(room, a, 'Who saw it?');
    seen.answered = asked;
    seen.answer = await say(room, ada.id, 'I did.', asked);
    const alone = await say(room, a, 'Nobody answers this.');
    await say(room, b, 'I do, and I am one of them.', alone);
    await say(room, a, 'And I answer ada.', seen.answer);
    await q(
      `INSERT INTO message_reaction (message_id, user_id, reaction)
       VALUES ($1, $2, 'agree'), ($3, $4, 'agree')`,
      [alone, ada.id, seen.answer, a],
    );
    await q(
      'INSERT INTO conversation_pin (conversation_id, message_id, pinned_by) VALUES ($1, $2, $3)',
      [room, seen.answer, a],
    );
    await q(
      `INSERT INTO conversation_participant (conversation_id, user_id) VALUES ($1, $2), ($1, $3)`,
      [room, a, ada.id],
    );
    const poll = async (who: string): Promise<void> => {
      const made = await id(
        `INSERT INTO group_poll (group_id, created_by, question, closes_at)
         VALUES ($1, $2, 'Who wins?', now() + interval '1 day') RETURNING id`,
        [club, who],
      );
      const option = await id(
        `INSERT INTO group_poll_option (poll_id, position, label) VALUES ($1, 1, 'United') RETURNING id`,
        [made],
      );
      await q(
        'INSERT INTO group_poll_vote (poll_id, user_id, option_id) VALUES ($1, $2, $4), ($1, $3, $4)',
        [made, a, ada.id, option],
      );
    };
    await poll(a);
    await poll(ada.id);
    const thread = await id(
      `INSERT INTO conversation (kind, group_id, fixture_id, opened_by)
       VALUES ('group_thread', $1, $2, $3) RETURNING id`,
      [club, site.match.live, a],
    );
    await say(thread, a, 'Kick-off.');
    seen.club = club;

    // One with nobody else but the crew, and one that somebody wrote in and left.
    [seen.bare] = await group('bare', [
      [a, 'owner'],
      [b, 'member'],
    ]);
    const [quiet, quietRoom] = await group('quiet', [[b, 'owner']]);
    await say(quietRoom, cyd.id, 'I was here.');
    seen.quiet = quiet;
    const [theirs, theirRoom] = await group('theirs', [
      [ada.id, 'owner'],
      [a, 'moderator'],
    ]);
    await say(theirRoom, a, 'Hello.');
    await q('INSERT INTO group_invite (group_id, invitee_id, invited_by) VALUES ($1, $2, $3)', [
      theirs,
      dan.id,
      a,
    ]);
    await q('INSERT INTO group_join_request (group_id, user_id) VALUES ($1, $2)', [theirs, b]);

    seen.spoken = await direct(a, ada.id);
    await say(seen.spoken, a, 'Hello, ada.');
    await say(seen.spoken, ada.id, 'Hello.');
    seen.unanswered = await direct(a, bo.id);
    await say(seen.unanswered, a, 'Hello, bo.');
    seen.between = await direct(a, b);
    await say(seen.between, b, 'Hello, you.');

    for (const who of [a, b, ada.id]) {
      const { post } = await works(who);
      await q(
        `INSERT INTO panel_reaction (post_id, user_id, reaction) VALUES ($1, $2, 'agree'), ($1, $3, 'agree')`,
        [post, bo.id, a],
      );
    }

    const report = await id(
      `INSERT INTO report (reporter_id, subject_type, subject_id, reason)
       VALUES ($1, 'member', $2, 'spam') RETURNING id`,
      [a, dan.id],
    );
    await q(
      `INSERT INTO moderation_suggestion
         (report_id, version_number, state, rejection, prompt_version, model)
       VALUES ($1, 1, 'rejected', 'No words.', 'p1', 'spec')`,
      [report],
    );
    await q('INSERT INTO friend_request (requester_id, addressee_id) VALUES ($1, $2), ($3, $1)', [
      a,
      bo.id,
      dan.id,
    ]);
    await q(
      'INSERT INTO friendship (low_id, high_id) VALUES (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))',
      [a, cyd.id],
    );
    await q(
      'INSERT INTO member_follow (follower_id, followed_id) VALUES ($1, $2), ($2, $1), ($2, $3)',
      [a, ada.id, bo.id],
    );
    await q(
      `INSERT INTO followed_entity (user_id, entity_type, entity_id)
       SELECT $1, 'team', team_id FROM fixture_participant WHERE fixture_id = $2`,
      [a, site.match.live],
    );
    await q(
      `INSERT INTO saved_article (user_id, story_id, source_id)
       SELECT $1, $2, source_id FROM article WHERE story_id = $2`,
      [a, site.story],
    );
    await q(
      'INSERT INTO session (user_id, token_hash, expires_at) VALUES ($1, $2, now() + $3::interval)',
      [a, randomUUID(), '1 day'],
    );
    await q("INSERT INTO profile (user_id, bio) VALUES ($1, 'A robot.')", [a]);
    await q(
      `INSERT INTO notification (user_id, kind, subject_type, subject_id, source_id)
       VALUES ($1, 'friend_request', 'member', $2::text, $2::uuid),
              ($1, 'friend_request', 'member', $3::text, $3::uuid)`,
      [bo.id, a, cyd.id],
    );
    await q('SET LOCAL session_replication_role = origin');
  }

  const counts = async (columns: string[]): Promise<Record<string, number>> => {
    const left: Record<string, number> = {};
    for (const column of columns) {
      const [table, member] = column.split('.');
      const [row] = await q<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table} WHERE ${member} = ANY ($1)`,
        [site.crew.map((one) => one.id)],
      );
      if (row!.n > 0) left[column] = row!.n;
    }
    return left;
  };
  const open = async (): Promise<string[]> =>
    (await q<{ open: string[] }>('SELECT crew_open_columns() AS open'))[0]!.open;

  /** Every row of these tables that is one of this run's people's, byte for byte. */
  async function theirs(): Promise<Record<string, string>> {
    // Not everybody's: another spec's people come and go meanwhile.
    const people = Object.values(site.people)
      .map((one) => `'${one.id}'`)
      .join(', ');
    const pick = `SELECT id FROM user_prediction WHERE user_id IN (${people})`;
    const analysis = `SELECT id FROM community_analysis WHERE author_id IN (${people})`;
    const whose: Record<string, string> = {
      message: `author_id IN (${people})`,
      panel_post: `author_id IN (${people})`,
      user_prediction: `user_id IN (${people})`,
      prediction_version: `prediction_id IN (${pick})`,
      settlement: `prediction_id IN (${pick})`,
      community_analysis: `author_id IN (${people})`,
      community_analysis_submission: `analysis_id IN (${analysis})`,
      community_analysis_version: `analysis_id IN (${analysis})`,
      community_analysis_draft: `analysis_id IN (${analysis})`,
      group_poll: `created_by IN (${people})`,
      group_member: `user_id IN (${people}) AND role <> 'owner'`,
      user_account: `id IN (${people})`,
      report: `reporter_id IN (${people})`,
    };
    const found: Record<string, string> = {};
    for (const [table, where] of Object.entries(whose)) {
      const [row] = await q<{ all: string }>(
        `SELECT count(*) || ' ' || coalesce(md5(string_agg(t::text, '|' ORDER BY t::text)), '') AS all
           FROM ${table} t WHERE ${where}`,
      );
      found[table] = row!.all;
    }
    return found;
  }
  /** The group handed on makes a member of a person its owner: the one line of theirs that changes. */
  const withoutTheHeir = ({ group_member: _, ...rest }: Record<string, string>): typeof rest =>
    rest;

  /** As the console does it: the number is checked, and then it starts. */
  const start = async ({
    by,
    reason,
    ...asked
  }: Parameters<CrewRemovalService['check']>[0] & typeof why) => {
    const found = await removal.check(asked);
    return found.status === 'ready'
      ? removal.startWithin(site.client, found.preview, { by, reason })
      : found;
  };
  const begin = async (scope: 'activity' | 'accounts'): Promise<string> => {
    const preview = await removal.preview(scope, both);
    const started = await start({ scope, names: both, total: preview!.total, ...why });
    if (started.status !== 'started') throw new Error(started.status);
    return started.id;
  };
  const record = async (of: string): Promise<Record<string, unknown>> =>
    (await q<Record<string, unknown>>('SELECT * FROM crew_removal WHERE id = $1', [of]))[0]!;

  it('previews what goes, by the removal itself, and changes nothing', async () => {
    const before = [await counts(await open()), await theirs()];
    const preview = await removal.preview('accounts', both);
    expect([await counts(await open()), await theirs()]).toEqual(before);
    expect(await q('SELECT id FROM crew_removal')).toEqual([]);
    expect(preview).toMatchObject({
      scope: 'accounts',
      names: [...both].sort(),
      people: { reactions: 3, votes: 1, followers: 1 },
      waits: { groups: 0, accounts: 0 },
      gone: {
        notifications: 1,
        polls: 1,
        // Its vote on ada's poll: the one on its own went with it.
        votes: 1,
        messages_blanked: 2,
        groups: 1,
        groups_handed: 1,
        groups_closed: 1,
        invites: 2,
        posts: 2,
        analyses: 2,
        predictions: 2,
        reports: 1,
        friendships: 3,
        saved: 1,
        accounts_retired: 2,
      },
    });
    expect(preview!.groups.map(({ id: which, goes }) => [which, goes]).sort()).toEqual(
      [
        [seen.club, 'person'],
        [seen.bare, 'deleted'],
        [seen.quiet, 'closed'],
      ].sort(),
    );
    expect(preview!.total).toBe(Object.values(preview!.gone).reduce((sum, n) => sum + n, 0));
  });

  it('makes one preview at a time, and waits for nobody for long', async () => {
    const first = removal.preview('activity', both);
    await expect(removal.preview('activity', both)).rejects.toThrow(RemovalBusyError);
    expect(await first).toMatchObject({ scope: 'activity' });
    // Somebody else's connection holds what it needs: it gives up, and the next one is made.
    const other = new Client({ connectionString: process.env.DATABASE_URL });
    await other.connect();
    try {
      await other.query("SELECT pg_advisory_lock(hashtext('crew-removal-preview'))");
      expect(await removal.check({ scope: 'activity', names: both, total: 0 })).toEqual({
        status: 'busy',
      });
    } finally {
      await other.end();
    }
    expect(await removal.preview('activity', both)).toMatchObject({ scope: 'activity' });
  });

  it('starts only with the number typed back, stops them, and runs once at a time', async () => {
    const preview = (await removal.preview('activity', both))!;
    const ask = { scope: 'activity' as const, names: both, ...why };
    expect(await start({ ...ask, total: preview.total + 1 })).toMatchObject({
      status: 'changed',
      preview: { total: preview.total },
    });
    const acting = (): Promise<{ acting: boolean }[]> =>
      q<{ acting: boolean }>('SELECT DISTINCT acting FROM crew_member WHERE name = ANY ($1)', [
        both,
      ]);
    expect(await acting()).toEqual([{ acting: true }]);
    // Nobody but an administrator, whoever calls this.
    const { ada } = site.people;
    for (const asked of [
      () => start({ ...ask, total: preview.total, by: ada.id }),
      () => removal.giveUpWithin(site.client, { reason: 'no', by: ada.id }),
    ])
      await expect(asked()).rejects.toThrow('only an administrator');
    const started = await start({ ...ask, total: preview.total });
    expect(started.status).toBe('started');
    expect(await acting()).toEqual([{ acting: false }]);
    expect(
      await q('SELECT id FROM session WHERE user_id = $1 AND revoked_at IS NULL', [
        site.crew[0].id,
      ]),
    ).toEqual([]);
    expect(
      await q(
        `SELECT actor_id, reason, next ->> 'total' AS total FROM audit_log
          WHERE action = 'crew.removal_started' AND target_id = $1`,
        [(started as { id: string }).id],
      ),
    ).toEqual([{ actor_id: why.by, reason: why.reason, total: String(preview.total) }]);
    expect(await start({ ...ask, total: preview.total })).toEqual({ status: 'running' });
    expect(await removal.preview('activity', both)).toBeNull();
    // None of them starts again under it, from wherever it is asked.
    await q('SAVEPOINT again');
    await expect(
      q('UPDATE crew_member SET acting = true WHERE name = $1', [both[0]]),
    ).rejects.toMatchObject({ code: '23001' });
    await q('ROLLBACK TO SAVEPOINT again');
    expect(await start({ ...ask, names: ['nobody'], total: 0 })).toEqual({
      status: 'running',
    });
  });

  it('leaves nothing of theirs, and every line of a person as it was', async () => {
    const before = await theirs();
    const preview = (await removal.preview('activity', both))!;
    const which = await begin('activity');
    expect(await removal.run(1)).toEqual({ id: which, held: null });
    expect(await record(which)).toMatchObject({ state: 'done', held: null, gone: preview.gone });
    // Two "removed" lines that a person's hang on, a private conversation with
    // ada's words in it, and the group closed over cyd's.
    const {
      'conversation.pair_low': low,
      'conversation.pair_high': high,
      ...left
    } = await counts(await open());
    expect((low ?? 0) + (high ?? 0)).toBe(1);
    expect(left).toEqual({
      'conversation_participant.user_id': 1,
      'message.author_id': 2,
      'group_member.user_id': 1,
      // Hers and closed: with the session, only the row that says when it ended.
      'session.user_id': 1,
    });
    expect(withoutTheHeir(await theirs())).toEqual(withoutTheHeir(before));
    expect(
      await q('SELECT body, removed_kind, author_id FROM message WHERE id = $1', [seen.answered]),
    ).toEqual([{ body: null, removed_kind: 'author', author_id: site.crew[0].id }]);
    expect(await q('SELECT body, reply_to_id FROM message WHERE id = $1', [seen.answer])).toEqual([
      { body: 'I did.', reply_to_id: seen.answered },
    ]);
    // bo is its moderator, and comes before ada, who was there longer.
    expect(
      await q("SELECT user_id FROM group_member WHERE group_id = $1 AND role = 'owner'", [
        seen.club,
      ]),
    ).toEqual([{ user_id: site.people.bo.id }]);
    expect(await q('SELECT visibility FROM user_group WHERE id = $1', [seen.quiet])).toEqual([
      { visibility: 'invite_only' },
    ]);
    expect(await q('SELECT id FROM user_group WHERE id = $1', [seen.bare])).toEqual([]);
    // Closed is closed: no link into it is left.
    expect(await q('SELECT 1 FROM group_invite_link WHERE group_id = $1', [seen.quiet])).toEqual(
      [],
    );
    // The end is on the record as the start is, and who was given which group.
    const told = await q<{ action: string; next: { groups?: { id: string }[]; gone?: object } }>(
      `SELECT action, next FROM audit_log
        WHERE target_type = 'crew_removal' AND target_id = $1 AND actor_id = $2 AND reason = $3`,
      [which, why.by, why.reason],
    );
    const line = (action: string) => told.find((row) => row.action === action)?.next;
    expect(told).toHaveLength(3);
    expect(line('crew.removal_done')?.gone).toEqual((await record(which)).gone);
    expect(line('crew.removal_groups')?.groups).toContainEqual({
      id: seen.club,
      name: expect.any(String) as string,
      goes: 'person',
      heir: site.people.bo.id,
    });
    const rooms = await q('SELECT id FROM conversation WHERE id = ANY ($1)', [
      [seen.spoken, seen.unanswered, seen.between],
    ]);
    expect(rooms).toEqual([{ id: seen.spoken }]);
    // The accounts are there, and ada still follows one.
    expect(
      await q('SELECT follower_id FROM member_follow WHERE followed_id = $1', [site.crew[0].id]),
    ).toHaveLength(1);
    expect(await removal.run(1)).toBeNull();
  });

  it('hands a group to one of the crew that stays when no person is in it', async () => {
    const [a, b] = site.crew;
    const preview = (await removal.preview('activity', [a.name]))!;
    expect(preview.groups.find((one) => one.id === seen.bare)?.goes).toBe('crew');
    // What one that stays answered is kept as "removed", as a person's would be.
    expect(preview.gone.messages_blanked).toBe(3);
    await start({ scope: 'activity', names: [a.name], total: preview.total, ...why });
    await removal.run(1);
    expect(
      await q("SELECT user_id FROM group_member WHERE group_id = $1 AND role = 'owner'", [
        seen.bare,
      ]),
    ).toEqual([{ user_id: b.id }]);
    expect(await q('SELECT id FROM user_prediction WHERE user_id = $1', [b.id])).toHaveLength(1);
  });

  it('one after another leaves no more than both at once', async () => {
    const accounts = async (names: string[]): Promise<void> => {
      const preview = (await removal.preview('accounts', names))!;
      await start({ scope: 'accounts', names, total: preview.total, ...why });
      expect(await removal.run(1)).toMatchObject({ held: null });
    };
    // Between the two alone: each answered the other in the group nobody else is in.
    const [a, b] = site.crew;
    const [room] = await q<{ id: string }>('SELECT id FROM conversation WHERE group_id = $1', [
      seen.bare,
    ]);
    let last: string | null = null;
    for (const who of [a.id, b.id, a.id, b.id]) last = await say(room!.id, who, 'Us two.', last);
    await accounts([a.name]);
    expect(await q('SELECT status FROM user_account WHERE id = $1', [a.id])).toEqual([
      { status: 'deleted' },
    ]);
    await accounts([b.name]);
    expect(await q('SELECT id FROM user_group WHERE id = $1', [seen.bare])).toEqual([]);
    expect(await q('SELECT id FROM message WHERE conversation_id = $1', [room!.id])).toEqual([]);
    expect(await q('SELECT id FROM conversation WHERE id = $1', [seen.between])).toEqual([]);
  });

  it('leaves a robot whose account stays in the private rooms a person wrote in', async () => {
    const of = [seen.spoken, site.crew[0].id];
    const left =
      'SELECT left_at FROM conversation_participant WHERE conversation_id = $1 AND user_id = $2';
    await begin('activity');
    await removal.run(1);
    expect(await q(left, of)).toEqual([{ left_at: null }]);
    await begin('accounts');
    await removal.run(1);
    expect(await q(left, of)).toEqual([{ left_at: expect.any(Date) as Date }]);
  });

  it('goes on from where it was cut off', async () => {
    const preview = (await removal.preview('accounts', both))!;
    const which = await begin('accounts');
    // Not by a trigger: the table is every other spec's too, and would be shut to them.
    const query = site.client.query.bind(site.client) as (...of: unknown[]) => unknown;
    const cut = vi
      .spyOn(site.client, 'query')
      .mockImplementation((...of: unknown[]) =>
        String(of[0]).includes('DELETE FROM user_prediction')
          ? Promise.reject(new Error('the server went away'))
          : (query(...of) as never),
      );
    await expect(removal.run(1)).rejects.toThrow('the server went away');
    cut.mockRestore();
    const half = await record(which);
    expect(half).toMatchObject({ state: 'running', gone: { posts: 2, analyses: 2 } });
    expect(half.gone).not.toHaveProperty('predictions');
    expect(await removal.run(1)).toEqual({ id: which, held: null });
    expect(await record(which)).toMatchObject({ state: 'done', gone: preview.gone });
  });

  it('waits with an account that an open report is about, and says so', async () => {
    const [a, b] = site.crew;
    const { ada } = site.people;
    const report = await id(
      `INSERT INTO report (reporter_id, subject_type, subject_id, reason)
       VALUES ($1, 'member', $2, 'spam') RETURNING id`,
      [ada.id, a.id],
    );
    const which = await begin('accounts');
    expect(await removal.run(1)).toEqual({ id: which, held: 'open_report' });
    expect(await record(which)).toMatchObject({ state: 'running', held: 'open_report' });
    // The other's is gone already, and what this one did too.
    expect(
      await q('SELECT id FROM user_account WHERE id = $1 AND status <> $2', [b.id, 'deleted']),
    ).toEqual([]);
    expect(await q('SELECT id FROM user_prediction WHERE user_id = $1', [a.id])).toEqual([]);
    expect(await q('SELECT status FROM user_account WHERE id = $1', [a.id])).toEqual([
      { status: 'active' },
    ]);
    // It looks again every ten minutes, and tells of a group it closed once.
    await removal.run(1);
    expect(
      await q(`SELECT id FROM audit_log WHERE action = 'crew.removal_groups' AND target_id = $1`, [
        which,
      ]),
    ).toHaveLength(1);
    const decision = await id(
      `INSERT INTO moderation_decision (moderator_id, subject_type, subject_id, outcome, reason)
       VALUES ($1, 'member', $2, 'no_action', 'A robot.') RETURNING id`,
      [site.people.fay.id, a.id],
    );
    await q('UPDATE report SET decision_id = $1 WHERE id = $2', [decision, report]);
    expect(await removal.run(1)).toEqual({ id: which, held: null });
    const [gone] = await q<Record<string, string>>(
      'SELECT status, username, display_name FROM user_account WHERE id = $1',
      [a.id],
    );
    expect(gone).toMatchObject({ status: 'deleted', display_name: 'Removed agent' });
    expect(gone!.username).toMatch(/^agent-crew-gone-[0-9a-f]{8}$/);
  });

  it('deletes an account that nothing left names, and never gives its name again', async () => {
    const [a] = site.crew;
    // All but what a person's words hang on.
    await q('SET LOCAL session_replication_role = replica');
    await q('DELETE FROM message WHERE author_id = ANY ($1)', [
      Object.values(site.people).map((one) => one.id),
    ]);
    await q('SET LOCAL session_replication_role = origin');
    const which = await begin('accounts');
    expect(await removal.run(1)).toEqual({ id: which, held: null });
    expect(await record(which)).toMatchObject({ gone: { accounts: 2 } });
    expect(
      await q('SELECT id FROM user_account WHERE id = ANY ($1)', [site.crew.map((c) => c.id)]),
    ).toEqual([]);
    expect(await counts(await open())).toEqual({});
    expect(
      await q('SELECT username FROM retired_username WHERE username = $1', [a.username]),
    ).toHaveLength(1);
    // Its name on the list stays, and its journal with it.
    expect(
      await q('SELECT name FROM crew_member WHERE name = $1 AND user_id IS NULL', [a.name]),
    ).toHaveLength(1);
  });

  it('ends when it is given up, and forgets what they said ninety days after', async () => {
    const which = await begin('activity');
    expect(await removal.giveUpWithin(site.client, why)).toMatchObject({ id: which });
    expect(await removal.giveUpWithin(site.client, why)).toBeNull();
    expect(await removal.run(1)).toBeNull();
    expect(await record(which)).toMatchObject({ state: 'given_up' });
    expect(await removal.forget()).toBe(0);
    const act = (days: number, said: string | null = 'My words.'): Promise<string> =>
      id(
        `INSERT INTO crew_action (name, persona_version, day, number, planned_for, act, seed, status,
           started_at, finished_at, http_status, said, target)
         SELECT $1, 1, t::date, 1, t, 'message', 's', 'done', t, t, 201, $3, '{"group":"g"}'
           FROM (SELECT now() - $2 * interval '1 day' AS t) AS past RETURNING id`,
        [both[0], days, said],
      );
    const [old, recent] = [await act(120), await act(80)];
    // One without words names somebody too.
    const wordless = await act(110, null);
    await q('SET LOCAL session_replication_role = replica');
    await q("UPDATE crew_removal SET finished_at = now() - interval '91 days' WHERE id = $1", [
      which,
    ]);
    await q('SET LOCAL session_replication_role = origin');
    expect(await removal.forget()).toBe(2);
    expect(await removal.forget()).toBe(0);
    expect(await q('SELECT target FROM crew_action WHERE id = $1', [wordless])).toEqual([
      { target: {} },
    ]);
    expect(
      await q('SELECT id, said, target FROM crew_action WHERE id = ANY ($1) ORDER BY day', [
        [old, recent],
      ]),
    ).toEqual([
      { id: old, said: null, target: {} },
      { id: recent, said: 'My words.', target: { group: 'g' } },
    ]);
  });
});
