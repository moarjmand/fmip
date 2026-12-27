/**
 * Create, start, stop and list the site's robots (T-2358, D-610).
 *
 *     docker compose run --rm migrate node scripts/robot.mjs --list
 *     docker compose run --rm migrate node scripts/robot.mjs --create all \
 *       --by <administrator's address> --reason "<why>"
 *     docker compose run --rm migrate node scripts/robot.mjs --stop form \
 *       --by <administrator's address> --reason "<why>"
 *
 * A robot is an account without a person behind it, so no page and no route
 * makes one: this command does, from the list in `data/robots.json` and from
 * nothing else. It is born stopped and hidden. The account's `suspended`
 * status hides it, `robot.acting` is false, and neither changes by itself.
 *
 * `--start` lets it predict new matches, unseen; `--stop` ends that, and the
 * picks it made are settled as before. Showing a robot to visitors is not
 * here: that waits for the maintainer's yes (T-2391).
 *
 * Every change names an administrator and a reason and writes one `audit_log`
 * row a robot (rule 10).
 */

import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import pg from 'pg';

/** Who the robots are, and the rule each follows, in words. */
export const ROBOTS = JSON.parse(
  readFileSync(new URL('./data/robots.json', import.meta.url), 'utf8'),
);

const NAMES = ROBOTS.map((robot) => robot.name);
const COMMANDS = ['create', 'start', 'stop'];

const USAGE = `Usage:
  node scripts/robot.mjs --list
  node scripts/robot.mjs --create|--start|--stop <name|all> --by <address> --reason "<why>"

  <name> is one of ${NAMES.join(', ')}.
  --by is the administrator making the change.`;

/** The command in these arguments, or the reason there is none. */
export function parseArgs(argv) {
  if (argv.length === 1 && argv[0] === '--list') return { command: 'list' };
  if (argv.includes('--list')) return { error: '--list takes no other options.' };

  const flags = new Map();
  for (let i = 0; i < argv.length; i += 2) {
    const [arg, value] = [argv[i], argv[i + 1]];
    if (!arg.startsWith('--')) return { error: `Unexpected argument: ${arg}` };
    const name = arg.slice(2);
    if (![...COMMANDS, 'by', 'reason'].includes(name)) return { error: `Unknown option: ${arg}` };
    if (flags.has(name)) return { error: `${arg} is given twice.` };
    if (value === undefined || value.startsWith('--')) return { error: `${arg} needs a value.` };
    flags.set(name, value);
  }

  const asked = COMMANDS.filter((command) => flags.has(command));
  if (asked.length !== 1) return { error: 'Give one of --list, --create, --start or --stop.' };
  const [command] = asked;
  const which = flags.get(command);
  if (which !== 'all' && !NAMES.includes(which)) {
    return { error: `There is no robot "${which}": it is one of ${NAMES.join(', ')}, or all.` };
  }
  const by = (flags.get('by') ?? '').trim();
  if (by === '') return { error: '--by is required: the administrator making the change.' };
  const reason = (flags.get('reason') ?? '').trim();
  if (reason === '') return { error: '--reason is required, and is recorded against the change.' };
  return { command, names: which === 'all' ? NAMES : [which], by, reason };
}

const usernameOf = (name) => `agent-${name}`;

/** What stands in the database for one of the list, locked until the commit; or null. */
async function standing(client, name) {
  const { rows } = await client.query(
    `SELECT u.id, u.status, r.acting
       FROM user_account u JOIN robot r ON r.user_id = u.id
      WHERE u.username = $1
        FOR UPDATE OF r`,
    [usernameOf(name)],
  );
  return rows[0] ?? null;
}

const audit = (client, actorId, action, robotId, reason, previous, next) =>
  client.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
     VALUES ($1, $2, 'robot', $3, $4, $5, $6)`,
    [
      actorId,
      action,
      robotId,
      reason,
      previous === null ? null : JSON.stringify(previous),
      JSON.stringify(next),
    ],
  );

/** One robot, stopped and hidden, with its rule; what was done, in words. */
async function create(client, robot, actorId, reason) {
  if ((await standing(client, robot.name)) !== null) return 'is there already. Nothing written.';
  const { rows } = await client.query(
    `INSERT INTO user_account
       (kind, username, display_name, preferred_language, timezone, accepted_rules_version, status)
     VALUES ('robot', $1, $2, 'en', 'UTC', NULL, 'suspended')
     RETURNING id`,
    [usernameOf(robot.name), robot.display_name],
  );
  const id = rows[0].id;
  await client.query('INSERT INTO robot (user_id) VALUES ($1)', [id]);
  await client.query(
    'INSERT INTO robot_rule (robot_id, version, rule_en, rule_fa) VALUES ($1, $2, $3, $4)',
    [id, robot.version, robot.rule_en, robot.rule_fa],
  );
  await audit(client, actorId, 'robot.created', id, reason, null, {
    username: usernameOf(robot.name),
    rule_version: robot.version,
    status: 'suspended',
    acting: false,
  });
  return 'is made, stopped and hidden.';
}

class NotMade extends Error {}

async function act(client, robot, acting, actorId, reason) {
  const found = await standing(client, robot.name);
  if (found === null)
    throw new NotMade(`${robot.display_name} has not been made yet. Nothing written.`);
  if (found.acting === acting) {
    return acting ? 'acts already. Nothing written.' : 'is stopped already. Nothing written.';
  }
  await client.query('UPDATE robot SET acting = $2 WHERE user_id = $1', [found.id, acting]);
  await audit(
    client,
    actorId,
    acting ? 'robot.started' : 'robot.stopped',
    found.id,
    reason,
    { acting: found.acting },
    { acting },
  );
  return acting ? 'predicts from its next look on.' : 'makes no new pick.';
}

/**
 * Does it, all of it or nothing, and answers the exit code. `say` and `refuse`
 * are where the words go, so that a spec can read them.
 */
export async function change(client, options, say = console.log, refuse = console.error) {
  const { rows } = await client.query(
    `SELECT u.id FROM user_account u
       JOIN user_role r ON r.user_id = u.id AND r.role = 'admin'
      WHERE lower(u.email) = lower($1) AND u.status = 'active'`,
    [options.by],
  );
  const actor = rows[0];
  if (actor === undefined) {
    refuse('--by names no active administrator of this site.');
    return 1;
  }
  const lines = [];
  await client.query('BEGIN');
  try {
    for (const robot of ROBOTS.filter((one) => options.names.includes(one.name))) {
      const done =
        options.command === 'create'
          ? await create(client, robot, actor.id, options.reason)
          : await act(client, robot, options.command === 'start', actor.id, options.reason);
      lines.push(`${robot.display_name} (@${usernameOf(robot.name)}) ${done}`);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    if (!(error instanceof NotMade)) throw error;
    refuse(error.message);
    return 1;
  }
  for (const line of lines) say(line);
  return 0;
}

export async function list(client, say = console.log) {
  const { rows } = await client.query(
    `SELECT u.username, u.display_name, u.status, r.acting,
            (SELECT max(version) FROM robot_rule WHERE robot_id = r.user_id) AS version,
            (SELECT count(*) FROM robot_call c WHERE c.robot_id = r.user_id AND c.outcome = 'picked')::int AS picks
       FROM robot r JOIN user_account u ON u.id = r.user_id
      ORDER BY u.username`,
  );
  if (rows.length === 0) say('No robot has been made on this deployment.');
  for (const row of rows) {
    say(
      `${row.display_name} (@${row.username}): ${row.acting ? 'acts' : 'stopped'}, ` +
        `${row.status === 'active' ? 'shown' : 'hidden'}, rule ${row.version}, ${row.picks} pick(s)`,
    );
  }
  return 0;
}

function connectionString() {
  const file = process.env.DATABASE_URL_FILE;
  if (file !== undefined && file !== '') return readFileSync(file, 'utf8').trim();
  const url = process.env.DATABASE_URL;
  if (url === undefined || url.trim() === '') {
    throw new Error('DATABASE_URL is not set. Run this through `docker compose run --rm migrate`.');
  }
  return url;
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error !== undefined) {
    console.error(parsed.error);
    console.error(`\n${USAGE}`);
    return 2;
  }
  const client = new pg.Client({ connectionString: connectionString() });
  await client.connect();
  try {
    return parsed.command === 'list' ? await list(client) : await change(client, parsed);
  } finally {
    await client.end();
  }
}

// Importable for the tests, runnable as a command.
if (process.argv[1] !== undefined && process.argv[1].endsWith('robot.mjs')) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
}
