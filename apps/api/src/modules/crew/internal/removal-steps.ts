import type { PoolClient } from 'pg';
import { closeGroups, holdOwnedGroups } from '../../../database/closed-group';

/** What goes: what the crew did, or that and their accounts. */
export type RemovalScope = 'activity' | 'accounts';

/** What a removal counts; the console names each. A group handed on is not gone, only no longer theirs. */
export const REMOVED = [
  'notifications',
  'polls',
  'votes',
  'reactions',
  'messages',
  'messages_blanked',
  'groups',
  'groups_handed',
  'groups_closed',
  'invites',
  'rooms',
  'rooms_left',
  'posts',
  'analyses',
  'predictions',
  'reports',
  'friendships',
  'follows',
  'saved',
  'accounts',
  'accounts_retired',
] as const;
export type Removed = Partial<Record<(typeof REMOVED)[number], number>>;

/** A group the crew owned, and what becomes of it. */
export interface OwnedGroup {
  id: string;
  name: string;
  /** Handed to a person, or to one of the crew that stays; deleted; or closed, for a person's words in it. */
  goes: 'person' | 'crew' | 'deleted' | 'closed';
  /** The account it is handed to. */
  heir: string | null;
}

/** One removal's work inside one transaction: whose rows, and what came of them. */
export interface RemovalWork {
  client: PoolClient;
  scope: RemovalScope;
  /** Whose; of their accounts too, also those an earlier one had to leave a trace of. */
  members: readonly string[];
  gone: Removed;
  groups: OwnedGroup[];
  /** Open reports that must be decided first: about a group, or about one of them. */
  waits: { groups: number; accounts: number };
}

type Step = (work: RemovalWork) => Promise<void>;

/** Runs a statement whose `$1` is the members, and counts its rows under a name. */
async function take(work: RemovalWork, what: keyof Removed, sql: string): Promise<void> {
  const { rowCount } = await work.client.query(sql, [work.members]);
  if (rowCount) work.gone[what] = (work.gone[what] ?? 0) + rowCount;
}
const run = async (work: RemovalWork, sql: string): Promise<void> => {
  await work.client.query(sql, [work.members]);
};

/**
 * First of all: a line in somebody's bell says who did it by an id that is
 * emptied with the account, and would then read "somebody wrote to you".
 */
const notifications: Step = (work) =>
  take(
    work,
    'notifications',
    `DELETE FROM notification n
      WHERE n.source_id = ANY ($1)
         OR (n.kind <> 'moderation_decision' AND (n.subject_type, n.subject_id) IN (
               SELECT 'message', id::text FROM message WHERE author_id = ANY ($1)
               UNION ALL SELECT 'panel_post', id::text FROM panel_post WHERE author_id = ANY ($1)
               UNION ALL SELECT 'member', unnest($1::uuid[])::text))`,
  );

const marks: Step = async (work) => {
  await take(work, 'polls', 'DELETE FROM group_poll WHERE created_by = ANY ($1)');
  await take(work, 'votes', 'DELETE FROM group_poll_vote WHERE user_id = ANY ($1)');
  await take(work, 'reactions', 'DELETE FROM message_reaction WHERE user_id = ANY ($1)');
  await take(work, 'reactions', 'DELETE FROM panel_reaction WHERE user_id = ANY ($1)');
  await run(work, 'DELETE FROM conversation_pin WHERE pinned_by = ANY ($1)');
};

/**
 * A message that a row which stays answers, or that stands in a private
 * conversation somebody else wrote in too, stays as "removed": the words go, and
 * the other's line still says what it answers. Every other one is deleted.
 */
const messages: Step = async (work) => {
  const { rows } = await work.client.query<{ id: string }>(
    `WITH RECURSIVE answered (id) AS (
       SELECT m.reply_to_id FROM message m
        WHERE m.reply_to_id IS NOT NULL AND m.author_id <> ALL ($1)
       UNION
       SELECT m.reply_to_id FROM answered a JOIN message m ON m.id = a.id
        WHERE m.reply_to_id IS NOT NULL AND m.author_id = ANY ($1)
     )
     SELECT m.id FROM message m
      WHERE m.author_id = ANY ($1)
        AND (m.id IN (SELECT id FROM answered)
             OR EXISTS (SELECT 1 FROM conversation c JOIN message o ON o.conversation_id = c.id
                         WHERE c.id = m.conversation_id AND c.kind = 'direct'
                           AND o.author_id <> ALL ($1)))`,
    [work.members],
  );
  const stays = rows.map((row) => row.id);
  const { rowCount: blanked } = await work.client.query(
    `UPDATE message
        SET body = NULL, card_kind = NULL, card_id = NULL,
            removed_at = now(), removed_by = author_id, removed_kind = 'author'
      WHERE id = ANY ($1) AND removed_at IS NULL`,
    [stays],
  );
  if (blanked) work.gone.messages_blanked = blanked;
  const { rowCount: gone } = await work.client.query(
    'DELETE FROM message WHERE author_id = ANY ($1) AND id <> ALL ($2)',
    [work.members, stays],
  );
  if (gone) work.gone.messages = gone;
};

/**
 * The groups they own, once their own messages are gone: to a person who is in
 * it, a moderator first and then whoever is there longest (D-094's order), else
 * to one of the crew that stays. With nobody left it is deleted, or closed as
 * D-094 closes one, where somebody's words are still in it.
 */
const groups: Step = async (work) => {
  const { client, members } = work;
  await holdOwnedGroups(client, members);
  const { rows } = await client.query<{
    id: string;
    name: string;
    owner: string;
    heir: string | null;
    person: boolean | null;
    spoken: boolean;
    reported: boolean;
  }>(
    `SELECT g.id, g.name, mine.user_id AS owner, heir.user_id AS heir, heir.person,
            EXISTS (SELECT 1 FROM conversation c JOIN message m ON m.conversation_id = c.id
                     WHERE c.group_id = g.id)
              OR EXISTS (SELECT 1 FROM group_poll p WHERE p.group_id = g.id) AS spoken,
            EXISTS (SELECT 1 FROM report r WHERE r.decision_id IS NULL
                       AND r.subject_type = 'group' AND r.subject_id = g.id::text) AS reported
       FROM group_member mine
       JOIN user_group g ON g.id = mine.group_id
       LEFT JOIN LATERAL (
         SELECT o.user_id, a.kind = 'person' AS person
           FROM group_member o JOIN user_account a ON a.id = o.user_id
          WHERE o.group_id = g.id AND o.user_id <> ALL ($1)
          ORDER BY (a.kind = 'person') DESC, (o.role = 'moderator') DESC, o.joined_at, o.user_id
          LIMIT 1) heir ON true
      WHERE mine.user_id = ANY ($1) AND mine.role = 'owner'
      ORDER BY g.name, g.id`,
    [members],
  );
  for (const group of rows) {
    const { id, name, heir } = group;
    if (heir !== null) {
      await client.query('DELETE FROM group_member WHERE group_id = $1 AND user_id = $2', [
        id,
        group.owner,
      ]);
      await client.query(
        "UPDATE group_member SET role = 'owner' WHERE group_id = $1 AND user_id = $2",
        [id, heir],
      );
      work.groups.push({ id, name, goes: group.person === true ? 'person' : 'crew', heir });
    } else if (group.spoken) {
      const closed = await closeGroups(client, [id]);
      // One that is closed already is neither counted nor told of again by the next look.
      if (closed === 0) continue;
      work.gone.groups_closed = (work.gone.groups_closed ?? 0) + closed;
      work.groups.push({ id, name, goes: 'closed', heir });
    } else if (group.reported) {
      // The queue finds a group by its row: deleted, the report would count and never show.
      work.waits.groups += 1;
    } else {
      await client.query('DELETE FROM user_group WHERE id = $1', [id]);
      work.groups.push({ id, name, goes: 'deleted', heir });
    }
  }
  const count = (goes: OwnedGroup['goes'][]): number =>
    work.groups.filter((group) => goes.includes(group.goes)).length;
  if (count(['deleted'])) work.gone.groups = count(['deleted']);
  if (count(['person', 'crew'])) work.gone.groups_handed = count(['person', 'crew']);
  await run(work, 'UPDATE user_group SET created_by = NULL WHERE created_by = ANY ($1)');
  await take(
    work,
    'invites',
    'DELETE FROM group_invite WHERE invited_by = ANY ($1) OR invitee_id = ANY ($1)',
  );
  await take(work, 'invites', 'DELETE FROM group_invite_link WHERE created_by = ANY ($1)');
  await take(work, 'invites', 'DELETE FROM group_join_request WHERE user_id = ANY ($1)');
};

/** Rooms with nothing left in them go; the others they leave. */
const rooms: Step = async (work) => {
  await take(
    work,
    'rooms',
    `DELETE FROM conversation c
      WHERE ((c.kind = 'direct' AND (c.pair_low = ANY ($1) OR c.pair_high = ANY ($1)))
             OR (c.kind = 'group_thread' AND c.opened_by = ANY ($1)))
        AND NOT EXISTS (SELECT 1 FROM message m WHERE m.conversation_id = c.id)`,
  );
  await run(work, 'UPDATE conversation SET opened_by = NULL WHERE opened_by = ANY ($1)');
  // One whose account stays may be started again, and is then still written to there.
  if (work.scope === 'accounts')
    await take(
      work,
      'rooms_left',
      `UPDATE conversation_participant p SET left_at = now()
         FROM conversation c
        WHERE c.id = p.conversation_id AND c.kind = 'direct'
          AND p.user_id = ANY ($1) AND p.left_at IS NULL`,
    );
  // Membership of a group's room is the group's; the row beside it says how far one has read.
  await run(
    work,
    `DELETE FROM conversation_participant p USING conversation c
      WHERE c.id = p.conversation_id AND c.kind <> 'direct' AND p.user_id = ANY ($1)`,
  );
  await take(
    work,
    'rooms_left',
    "DELETE FROM group_member WHERE user_id = ANY ($1) AND role <> 'owner'",
  );
};

/** Before the predictions: a post may link to one. */
const posts: Step = (work) =>
  take(work, 'posts', 'DELETE FROM panel_post WHERE author_id = ANY ($1)');

/** Leaves first: whose a row is, is read from the row it hangs on. */
const analyses: Step = async (work) => {
  const own = 'SELECT id FROM community_analysis WHERE author_id = ANY ($1)';
  await run(
    work,
    `DELETE FROM community_analysis_review WHERE submission_id IN (
       SELECT id FROM community_analysis_submission WHERE analysis_id IN (${own}))`,
  );
  for (const table of ['version', 'submission', 'draft'])
    await run(work, `DELETE FROM community_analysis_${table} WHERE analysis_id IN (${own})`);
  await take(work, 'analyses', 'DELETE FROM community_analysis WHERE author_id = ANY ($1)');
};

const predictions: Step = async (work) => {
  const own = 'SELECT id FROM user_prediction WHERE user_id = ANY ($1)';
  await run(work, `DELETE FROM settlement WHERE prediction_id IN (${own})`);
  await run(work, `DELETE FROM prediction_version WHERE prediction_id IN (${own})`);
  await take(work, 'predictions', 'DELETE FROM user_prediction WHERE user_id = ANY ($1)');
};

const ties: Step = async (work) => {
  await run(
    work,
    `DELETE FROM moderation_suggestion WHERE report_id IN (
       SELECT id FROM report WHERE reporter_id = ANY ($1))`,
  );
  await take(work, 'reports', 'DELETE FROM report WHERE reporter_id = ANY ($1)');
  await take(
    work,
    'friendships',
    'DELETE FROM friend_request WHERE requester_id = ANY ($1) OR addressee_id = ANY ($1)',
  );
  await take(
    work,
    'friendships',
    'DELETE FROM friendship WHERE low_id = ANY ($1) OR high_id = ANY ($1)',
  );
  await take(work, 'follows', 'DELETE FROM member_follow WHERE follower_id = ANY ($1)');
  await take(work, 'follows', 'DELETE FROM followed_entity WHERE user_id = ANY ($1)');
  await take(work, 'saved', 'DELETE FROM saved_article WHERE user_id = ANY ($1)');
  await run(work, 'DELETE FROM rate_window WHERE user_id = ANY ($1)');
  await run(work, 'DELETE FROM profile WHERE user_id = ANY ($1)');
};

/**
 * The accounts, last. One that a row which must stay still names is retired
 * instead: it keeps a name that says what it was, and nothing else, and goes by
 * the first removal after which nothing names it. One with an open report waits,
 * since the queue finds a member by the account.
 */
const accounts: Step = async (work) => {
  const { client } = work;
  // Stopped long since; a preview is asked for of ones that act.
  await run(work, 'UPDATE crew_member SET acting = false WHERE user_id = ANY ($1) AND acting');
  const { rows } = await client.query<{
    id: string;
    before: boolean;
    reported: boolean;
    named: boolean;
  }>(
    `SELECT a.id, a.status = 'deleted' AS before,
            EXISTS (SELECT 1 FROM report r WHERE r.decision_id IS NULL
                       AND r.subject_type = 'member' AND r.subject_id = a.id::text) AS reported,
            EXISTS (SELECT 1 FROM report r
                     WHERE r.subject_type = 'member' AND r.subject_id = a.id::text)
              OR EXISTS (SELECT 1 FROM moderation_decision d
                          WHERE d.subject_type = 'member' AND d.subject_id = a.id::text)
              OR EXISTS (SELECT 1 FROM conversation c WHERE c.pair_low = a.id OR c.pair_high = a.id)
              OR EXISTS (SELECT 1 FROM message m WHERE m.author_id = a.id)
              OR EXISTS (SELECT 1 FROM group_member g WHERE g.user_id = a.id) AS named
       FROM user_account a
      WHERE a.id = ANY ($1) AND a.kind = 'crew'
        FOR UPDATE OF a`,
    [work.members],
  );
  work.waits.accounts = rows.filter((row) => row.reported && !row.before).length;
  const now = rows.filter((row) => !row.reported && !row.before);
  await client.query(
    `INSERT INTO retired_username (username)
     SELECT username FROM user_account WHERE id = ANY ($1) ON CONFLICT DO NOTHING`,
    [now.map((row) => row.id)],
  );
  const retired = now.filter((row) => row.named).map((row) => row.id);
  if (retired.length > 0) {
    await client.query(
      `UPDATE user_account
          SET status = 'deleted', display_name = 'Removed agent', preferred_language = 'en',
              username = 'agent-crew-gone-' || substr(md5(gen_random_uuid()::text), 1, 8)
        WHERE id = ANY ($1)`,
      [retired],
    );
    for (const what of [
      'session WHERE user_id = ANY ($1)',
      'member_follow WHERE followed_id = ANY ($1)',
      'user_block WHERE blocked_id = ANY ($1)',
    ])
      await client.query(`DELETE FROM ${what}`, [retired]);
    // Off the list as one that is deleted is, by its key.
    await client.query('UPDATE crew_member SET user_id = NULL WHERE user_id = ANY ($1)', [retired]);
    work.gone.accounts_retired = retired.length;
  }
  const { rowCount } = await client.query('DELETE FROM user_account WHERE id = ANY ($1)', [
    [...now, ...rows.filter((row) => row.before)].filter((row) => !row.named).map((row) => row.id),
  ]);
  if (rowCount) work.gone.accounts = rowCount;
};

/**
 * The steps of a removal in the only order the keys allow (T-2463, D-658 point
 * 9). Each is a transaction of its own and asks the tables what is left, so one
 * that was done finds nothing, and a removal that was cut off goes on.
 */
const STEPS = { notifications, marks, messages, groups, rooms, posts, analyses, predictions, ties };

export function stepsOf(scope: RemovalScope): [string, Step][] {
  return Object.entries<Step>(scope === 'accounts' ? { ...STEPS, accounts } : STEPS);
}
