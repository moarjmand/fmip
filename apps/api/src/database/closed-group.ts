import type { PoolClient } from 'pg';

/**
 * Closes groups nobody is left to look after (D-094, T-2463): invite-only, and
 * with every way in that was already open taken away, for a link or an
 * invitation outlives the one who made it. What was written in them is kept.
 * Used when a member deletes the account and when the crew's work is taken
 * away. How many of them were open until now.
 */
export async function closeGroups(client: PoolClient, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const { rowCount } = await client.query(
    `UPDATE user_group SET visibility = 'invite_only'
      WHERE id = ANY ($1::uuid[]) AND visibility <> 'invite_only'`,
    [ids],
  );
  for (const way of ['group_invite', 'group_invite_link', 'group_join_request'])
    await client.query(`DELETE FROM ${way} WHERE group_id = ANY ($1::uuid[])`, [ids]);
  return rowCount ?? 0;
}

/**
 * Holds the groups these accounts own until the commit. Somebody who joins one
 * needs its row too, so whoever is in it when it is read is everybody there is.
 */
export const holdOwnedGroups = async (
  client: PoolClient,
  owners: readonly string[],
): Promise<void> => {
  await client.query(
    `SELECT g.id FROM user_group g
      WHERE g.id IN (SELECT group_id FROM group_member WHERE user_id = ANY ($1::uuid[]) AND role = 'owner')
      ORDER BY g.id FOR UPDATE`,
    [owners],
  );
};
