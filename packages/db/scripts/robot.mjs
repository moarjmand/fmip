/**
 * Create, start, stop and list the site's robots (T-2358, D-610).
 *
 *     docker compose run --rm migrate node scripts/robot.mjs --list
 *     docker compose run --rm migrate node scripts/robot.mjs --check
 *     docker compose run --rm migrate node scripts/robot.mjs --create all \
 *       --by <administrator's address> --reason "<why>"
 *     docker compose run --rm migrate node scripts/robot.mjs --stop form \
 *       --by <administrator's address> --reason "<why>"
 *     docker compose run --rm migrate node scripts/robot.mjs --rule form \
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
 * `--rule` writes the list's newer version of a robot's rule beside the older
 * ones. Until then the running code, which has the newer one, makes no pick for
 * that robot (T-2361): a pick is kept under the version that made it.
 *
 * Every change names an administrator and a reason and writes one `audit_log`
 * row a robot (rule 10). `--list` and `--check` write nothing: the second looks
 * for a robot in every column closed to them, for a guard that is gone or off,
 * and for a pick with no note of who made it, and should find none.
 */

import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import pg from 'pg';

/** Who the robots are, and the rule each follows, in words. */
export const ROBOTS = JSON.parse(
  readFileSync(new URL('./data/robots.json', import.meta.url), 'utf8'),
);

const NAMES = ROBOTS.map((robot) => robot.name);
const COMMANDS = ['create', 'start', 'stop', 'rule'];

/**
 * How many columns the migrations close to robots, so that `--check` misses a
 * guard that is gone. The spec holds it to a migrated database.
 */
export const CLOSED_COLUMNS = 52;

const USAGE = `Usage:
  node scripts/robot.mjs --list
  node scripts/robot.mjs --check
  node scripts/robot.mjs --create|--start|--stop|--rule <name|all> --by <address> --reason "<why>"

  <name> is one of ${NAMES.join(', ')}.
  --by is the administrator making the change.`;

/** The command in these arguments, or the reason there is none. */
export function parseArgs(argv) {
  for (const look of ['list', 'check']) {
    if (argv.length === 1 && argv[0] === `--${look}`) return { command: look };
    if (argv.includes(`--${look}`)) return { error: `--${look} takes no other options.` };
  }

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
  if (asked.length !== 1)
    return { error: 'Give one of --list, --check, --create, --start, --stop or --rule.' };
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

/** Refused in words: all of the command is taken back. */
class Refused extends Error {}

async function act(client, robot, acting, actorId, reason) {
  const found = await standing(client, robot.name);
  if (found === null)
    throw new Refused(`${robot.display_name} has not been made yet. Nothing written.`);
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

/** The list's version of its rule, beside the older ones. */
async function newRule(client, robot, actorId, reason) {
  const found = await standing(client, robot.name);
  if (found === null)
    throw new Refused(`${robot.display_name} has not been made yet. Nothing written.`);
  const { rows } = await client.query(
    'SELECT version, rule_en, rule_fa FROM robot_rule WHERE robot_id = $1 ORDER BY version DESC LIMIT 1',
    [found.id],
  );
  const now = rows[0];
  if (robot.version < now.version)
    throw new Refused(
      `${robot.display_name} has version ${now.version} of its rule, newer than the list's ${robot.version}. Nothing written.`,
    );
  if (robot.version === now.version) {
    if (robot.rule_en === now.rule_en && robot.rule_fa === now.rule_fa)
      return `has version ${now.version} of its rule already. Nothing written.`;
    throw new Refused(
      `${robot.display_name}'s rule reads otherwise in the list under the same version, ${now.version}: a changed rule is a new version. Nothing written.`,
    );
  }
  await client.query(
    'INSERT INTO robot_rule (robot_id, version, rule_en, rule_fa) VALUES ($1, $2, $3, $4)',
    [found.id, robot.version, robot.rule_en, robot.rule_fa],
  );
  await audit(
    client,
    actorId,
    'robot.rule_changed',
    found.id,
    reason,
    { rule_version: now.version },
    { rule_version: robot.version },
  );
  return `follows version ${robot.version} of its rule from now on.`;
}

/** What each command does to one robot; what was done, in words. */
const DO = {
  create,
  start: (client, robot, actorId, reason) => act(client, robot, true, actorId, reason),
  stop: (client, robot, actorId, reason) => act(client, robot, false, actorId, reason),
  rule: newRule,
};

/**
 * Does it, all of it or nothing, and answers the exit code. `say` and `refuse`
 * are where the words go, so that a spec can read them.
 */
export async function change(
  client,
  options,
  say = console.log,
  refuse = console.error,
  robots = ROBOTS,
) {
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
    // The console's lock too: two people who change all of them take turns.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('robots'))`);
    for (const robot of robots.filter((one) => options.names.includes(one.name))) {
      const done = await DO[options.command](client, robot, actor.id, options.reason);
      lines.push(`${robot.display_name} (@${usernameOf(robot.name)}) ${done}`);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    if (!(error instanceof Refused)) throw error;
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

/**
 * Looks for a robot in every column closed to them (T-2351), as the database
 * itself lists those: the guard refuses such a row, and this says that none
 * came in another way. It says too when a column is no longer closed, and when
 * a robot's prediction stands with no `robot_call` that made it. Read only; the
 * exit code says whether anything was found.
 */
export async function check(client, say = console.log, refuse = console.error) {
  await client.query('BEGIN READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '60s'");
    const { rows: robots } = await client.query(
      "SELECT array_agg(id) AS ids FROM user_account WHERE kind = 'robot'",
    );
    const { rows: closed } = await client.query(
      `SELECT tgrelid::regclass::text AS relation, encode(tgargs, 'escape') AS columns
         FROM pg_trigger
        WHERE tgfoid = 'refuse_robot_row()'::regprocedure AND NOT tgisinternal
          AND tgenabled IN ('O', 'A')
        ORDER BY 1`,
    );
    const ids = robots[0].ids ?? [];
    let columns = 0;
    let found = 0;
    for (const { relation, columns: named } of closed) {
      for (const column of named.split('\\000').filter((one) => one !== '')) {
        columns += 1;
        const { rows } = await client.query(
          `SELECT count(*)::int AS robots FROM ${relation}
            WHERE ${client.escapeIdentifier(column)} = ANY($1::uuid[])`,
          [ids],
        );
        if (rows[0].robots === 0) continue;
        found += rows[0].robots;
        refuse(`${relation}.${column}: ${rows[0].robots} row(s) of a robot.`);
      }
    }
    if (columns !== CLOSED_COLUMNS)
      refuse(
        `${columns} column(s) are closed to robots, not ${CLOSED_COLUMNS}: a guard is missing or switched off.`,
      );
    const { rows: loose } = await client.query(
      `SELECT count(*)::int AS picks FROM user_prediction p
        WHERE p.user_id = ANY($1::uuid[])
          AND NOT EXISTS (SELECT 1 FROM robot_call c WHERE c.prediction_id = p.id)`,
      [ids],
    );
    if (loose[0].picks > 0)
      refuse(`${loose[0].picks} prediction(s) of a robot with no note of the rule that made it.`);
    say(`${ids.length} robot(s), ${columns} closed column(s), ${found} row(s) found.`);
    return found === 0 && columns === CLOSED_COLUMNS && loose[0].picks === 0 ? 0 : 1;
  } finally {
    await client.query('ROLLBACK');
  }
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
    if (parsed.command === 'list') return await list(client);
    if (parsed.command === 'check') return await check(client);
    return await change(client, parsed);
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
