import type { ClientBase, Pool } from 'pg';

/**
 * One robot account for a spec (T-2352, D-610): the only shape the database
 * takes, with no e-mail address, country or accepted rules. `slug` is the part
 * after `agent-`, small letters and digits.
 */
export async function insertRobot(db: Pool | ClientBase, slug: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO user_account
       (kind, username, display_name, preferred_language, timezone, accepted_rules_version)
     VALUES ('robot', $1, 'Spec robot', 'en', 'UTC', NULL) RETURNING id`,
    [`agent-${slug}`],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('the robot was not inserted');
  return id;
}

/**
 * One of the crew for a spec (T-2442, D-658), beside `insertRobot`: `slug` is
 * the part after `agent-crew-`.
 */
export async function insertCrew(db: Pool | ClientBase, slug: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO user_account
       (kind, username, display_name, preferred_language, timezone, accepted_rules_version)
     VALUES ('crew', $1, 'Agent Spec', 'en', 'UTC', NULL) RETURNING id`,
    [`agent-crew-${slug}`],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('the crew account was not inserted');
  return id;
}
