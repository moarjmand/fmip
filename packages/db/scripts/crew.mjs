/**
 * Make, start, stop and list the crew, and say who it may speak with (T-2451, D-658).
 *
 *     docker compose run --rm migrate node scripts/crew.mjs --list
 *     docker compose run --rm migrate node scripts/crew.mjs --check
 *     docker compose run --rm migrate node scripts/crew.mjs --create all \
 *       --by <administrator's address> --reason "<why>"
 *     docker compose run --rm migrate node scripts/crew.mjs --start rabona \
 *       --by <administrator's address> --reason "<why>"
 *     docker compose run --rm migrate node scripts/crew.mjs --contact <username> \
 *       --by <administrator's address> --reason "<why>"
 *
 * One of the crew is an account without a person behind it, so no page and no
 * route makes one: this command does, from the list in `data/crew.json` and
 * from nothing else. It is born stopped, and its account hidden (`suspended`).
 *
 * `--start` shows its account and lets it act; `--stop` ends both what it does
 * and the sessions it does it with, and its account stays to be seen. Whom to
 * stop is read from the database, never from the list: `--stop all` stops every
 * one there is, one no longer in the list too, and is not refused because some
 * have not been made yet. It ends when no act of theirs is under way, or says
 * how many are.
 *
 * `--persona` writes the list's newer version of a persona beside the older
 * ones: an act names the version that did it, so a persona is never changed.
 *
 * `--contact` puts a member on the list of those the crew may speak with, and
 * `--no-contact` takes one off. Only their words may reach the language model
 * (D-658 point 6). `--contact every-member` is every active member of today,
 * not of tomorrow; no username has a hyphen, so it is nobody's name.
 *
 * Every change names an administrator and a reason, and writes one `audit_log`
 * row each (rule 10). `--list` and `--check` write nothing: the second looks
 * for one of the crew in every column closed to it, for a guard that is gone,
 * and for a persona that is not the list's, and should find none.
 */

import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { URL } from 'node:url';
import pg from 'pg';

/** Who the crew are. */
export const CREW = JSON.parse(readFileSync(new URL('./data/crew.json', import.meta.url), 'utf8'));

const NAMES = CREW.map((one) => one.name);
const OF_THE_CREW = ['create', 'start', 'stop', 'persona'];
const OF_MEMBERS = ['contact', 'no-contact'];
const COMMANDS = [...OF_THE_CREW, ...OF_MEMBERS];

const USAGE = `Usage:
  node scripts/crew.mjs --list
  node scripts/crew.mjs --check
  node scripts/crew.mjs --create|--start|--stop|--persona <name|all> --by <address> --reason "<why>"
  node scripts/crew.mjs --contact|--no-contact <username|every-member> --by <address> --reason "<why>"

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
    return {
      error: `Give one of --list, --check, ${COMMANDS.map((one) => `--${one}`).join(', ')}.`,
    };
  const [command] = asked;
  const which = flags.get(command).trim();
  // Whom to stop is the database's to say: one may have left the list and act still.
  const known = command === 'stop' ? which !== '' : which === 'all' || NAMES.includes(which);
  if (OF_THE_CREW.includes(command) && !known) {
    return {
      error: `There is no "${which}" in the crew: it is one of ${NAMES.join(', ')}, or all.`,
    };
  }
  const by = (flags.get('by') ?? '').trim();
  if (by === '') return { error: '--by is required: the administrator making the change.' };
  const reason = (flags.get('reason') ?? '').trim();
  if (reason === '') return { error: '--reason is required, and is recorded against the change.' };
  if (which === '') return { error: `--${command} needs a username, or every-member.` };
  if (command === 'stop') return { command, names: which, by, reason };
  return OF_MEMBERS.includes(command)
    ? { command, member: which, by, reason }
    : { command, names: which === 'all' ? NAMES : [which], by, reason };
}

const usernameOf = (name) => `agent-crew-${name}`;
const titled = (one) => `${one.display_name} (@${usernameOf(one.name)})`;

/** Refused in words: all of the command is taken back. */
class Refused extends Error {}

/** What stands in the database for one of the list, locked until the commit; or null. */
async function standing(client, name) {
  const { rows } = await client.query(
    `SELECT c.user_id AS id, c.acting, u.status,
            (SELECT max(version) FROM crew_persona p WHERE p.name = c.name) AS version
       FROM crew_member c LEFT JOIN user_account u ON u.id = c.user_id
      WHERE c.name = $1
        FOR UPDATE OF c`,
    [name],
  );
  return rows[0] ?? null;
}

/** The same, refused in words where it has no account. */
async function made(client, one) {
  const found = await standing(client, one.name);
  if (found === null || found.id === null)
    throw new Refused(`${titled(one)} has not been made yet. Nothing written.`);
  return found;
}

const audit = (client, who, action, type, id, previous, next) =>
  client.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      who.actorId,
      action,
      type,
      id,
      who.reason,
      previous === null ? null : JSON.stringify(previous),
      JSON.stringify(next),
    ],
  );

/** A persona as it is stored: the row has the name and the version. */
const personaOf = (one) => {
  const persona = { ...one };
  delete persona.name;
  delete persona.version;
  return persona;
};

/** Whether two personas say the same, whatever the order of their keys. */
const same = (a, b) => {
  const sorted = (value) =>
    Array.isArray(value)
      ? value.map(sorted)
      : value !== null && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, sorted(value[key])]),
          )
        : value;
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
};

/** The list's version of a persona, written unless it is there; whether it was written. */
async function writePersona(client, one) {
  const { rows } = await client.query(
    'SELECT version, persona FROM crew_persona WHERE name = $1 ORDER BY version DESC LIMIT 1',
    [one.name],
  );
  const now = rows[0];
  if (now !== undefined && one.version < now.version)
    throw new Refused(
      `${titled(one)} has version ${now.version} of its persona, newer than the list's ${one.version}. Nothing written.`,
    );
  if (now !== undefined && one.version === now.version) {
    if (same(personaOf(one), now.persona)) return null;
    throw new Refused(
      `${titled(one)}'s persona reads otherwise in the list under the same version, ${now.version}: a changed persona is a new version. Nothing written.`,
    );
  }
  await client.query('INSERT INTO crew_persona (name, version, persona) VALUES ($1, $2, $3)', [
    one.name,
    one.version,
    JSON.stringify(personaOf(one)),
  ]);
  return { from: now?.version ?? null };
}

/** One of the crew, stopped and hidden, with its persona; what was done, in words. */
async function create(client, one, who) {
  const found = await standing(client, one.name);
  if (found !== null && found.id !== null) return 'is there already. Nothing written.';
  const { rows } = await client.query(
    `INSERT INTO user_account
       (kind, username, display_name, preferred_language, timezone, accepted_rules_at,
        accepted_rules_version, status)
     VALUES ('crew', $1, $2, $3, 'UTC', NULL, NULL, 'suspended')
     RETURNING id`,
    [usernameOf(one.name), one.display_name, one.language],
  );
  const id = rows[0].id;
  // A name whose account was removed keeps its row, and its journal with it.
  await client.query(
    `INSERT INTO crew_member (name, user_id) VALUES ($1, $2)
     ON CONFLICT (name) DO UPDATE SET user_id = excluded.user_id`,
    [one.name, id],
  );
  await writePersona(client, one);
  await audit(client, who, 'crew.created', 'crew', id, null, {
    username: usernameOf(one.name),
    persona_version: one.version,
    status: 'suspended',
    acting: false,
  });
  return 'is made, stopped and hidden.';
}

async function start(client, one, who) {
  const found = await made(client, one);
  if (found.acting && found.status === 'active') return 'acts already. Nothing written.';
  // What it does names the version that did it, so it starts with the list's.
  if (found.version !== one.version)
    throw new Refused(
      `${titled(one)} has version ${found.version} of its persona, and the list ${one.version}: --persona first. Nothing written.`,
    );
  await client.query(`UPDATE user_account SET status = 'active' WHERE id = $1`, [found.id]);
  await client.query('UPDATE crew_member SET acting = true WHERE name = $1', [one.name]);
  await audit(
    client,
    who,
    'crew.started',
    'crew',
    found.id,
    { acting: found.acting, status: found.status },
    { acting: true, status: 'active' },
  );
  return 'acts from its next turn on.';
}

/** One of them, by the name it has in the database; what was done, in words. */
async function stop(client, name, who) {
  const found = await standing(client, name);
  if (found === null || found.id === null) return 'has no account, so it does nothing.';
  // Of one that is stopped already too: no session of it is left open.
  const { rowCount: ended } = await client.query(
    'UPDATE session SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
    [found.id],
  );
  if (!found.acting && ended === 0) return 'is stopped already. Nothing written.';
  await client.query('UPDATE crew_member SET acting = false WHERE name = $1', [name]);
  await audit(
    client,
    who,
    'crew.stopped',
    'crew',
    found.id,
    { acting: found.acting },
    { acting: false, sessions_ended: ended },
  );
  return `does nothing more. Session(s) ended: ${ended}.`;
}

async function persona(client, one, who) {
  const found = await made(client, one);
  const written = await writePersona(client, one);
  if (written === null) return `has version ${one.version} of its persona already.`;
  await audit(
    client,
    who,
    'crew.persona_changed',
    'crew',
    found.id,
    { persona_version: written.from },
    { persona_version: one.version },
  );
  return `is version ${one.version} of its persona from now on.`;
}

/** Every one that has been made, or the one of this name; what was done, in words. */
async function stops(client, names, who, crew) {
  const { rows } = await client.query(
    `SELECT name FROM crew_member WHERE $1 = 'all' OR name = $1 ORDER BY name`,
    [names],
  );
  if (rows.length === 0) {
    if (names !== 'all' && !crew.some(({ name }) => name === names))
      throw new Refused(`There is no "${names}" in the crew. Nothing written.`);
    return [
      names === 'all'
        ? 'Nobody to stop: none has been made on this deployment.'
        : `Nobody to stop: "${names}" has not been made on this deployment.`,
    ];
  }
  const lines = [];
  for (const { name } of rows) lines.push(`@${usernameOf(name)} ${await stop(client, name, who)}`);
  return lines;
}

/** What each other command does to one of the crew; what was done, in words. */
const DO = { create, start, persona };

/** The list of members the crew may speak with; what was done, in words, without addresses. */
async function contacts(client, { command, member }, who) {
  const add = command === 'contact';
  // Held to the end: an account that goes meanwhile would fail the whole command.
  const { rows: members } = await client.query(
    `SELECT u.id, u.username, u.kind, u.status, c.member_id IS NOT NULL AS listed
       FROM user_account u LEFT JOIN crew_contact c ON c.member_id = u.id
      WHERE CASE WHEN $1 = 'every-member'
                 THEN u.kind = 'person' AND (u.status = 'active' OR c.member_id IS NOT NULL)
                 ELSE u.username = $1 END
      ORDER BY u.username
        FOR KEY SHARE OF u`,
    [member],
  );
  // Not repeated: somebody may have typed an address.
  if (members.length === 0) throw new Refused('There is no member of that name. Nothing written.');
  const lines = [];
  for (const one of members) {
    if (one.kind !== 'person')
      throw new Refused(`@${one.username} is no person: the list is of members. Nothing written.`);
    if (one.listed === add) {
      lines.push(`@${one.username} is ${add ? 'on' : 'off'} the list already.`);
      continue;
    }
    if (add && one.status !== 'active') {
      if (member === 'every-member') continue;
      throw new Refused(`@${one.username} is not active. Nothing written.`);
    }
    if (add)
      await client.query(
        'INSERT INTO crew_contact (member_id, added_by, reason) VALUES ($1, $2, $3)',
        [one.id, who.actorId, who.reason],
      );
    else await client.query('DELETE FROM crew_contact WHERE member_id = $1', [one.id]);
    await audit(
      client,
      who,
      add ? 'crew.contact_added' : 'crew.contact_removed',
      'user_account',
      one.id,
      { crew_contact: !add },
      { crew_contact: add },
    );
    lines.push(
      add
        ? `@${one.username} may be spoken with by the crew.`
        : `@${one.username} is off the list: the crew starts nothing with them and answers nothing.`,
    );
  }
  return lines;
}

/**
 * Does it, all of it or nothing, and answers the exit code. `say` and `refuse`
 * are where the words go, so that a spec can read them.
 */
export async function change(
  client,
  options,
  say = console.log,
  refuse = console.error,
  crew = CREW,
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
  const who = { actorId: actor.id, reason: options.reason };
  let lines = [];
  await client.query('BEGIN');
  try {
    // The console's lock too: two people who change all of them take turns.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('crew'))`);
    if (options.member !== undefined) lines = await contacts(client, options, who);
    else if (options.command === 'stop') lines = await stops(client, options.names, who, crew);
    else
      for (const one of crew.filter(({ name }) => options.names.includes(name)))
        lines.push(`${titled(one)} ${await DO[options.command](client, one, who)}`);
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

/**
 * After a stop, waits until nothing of theirs is under way (T-2461): no act is
 * begun any more, but one that had begun may still be waiting for its answer.
 * Says what it found; 1 when an act was still under way at the end.
 */
export async function quiet(client, name, say = console.log, seconds = 90) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const { rows } = await client.query(
      `SELECT count(*)::int AS n FROM crew_action
        WHERE status = 'running' AND ($1 = 'all' OR name = $1)`,
      [name],
    );
    if (rows[0].n === 0) {
      say('Nothing of it is under way.');
      return 0;
    }
    if (Date.now() >= until) {
      say(
        `${rows[0].n} act(s) still under way after ${seconds} seconds. One that a restart cut off ` +
          'is closed by the next turn, within half an hour; ask again with --stop.',
      );
      return 1;
    }
    await wait(1000);
  }
}

export async function list(client, say = console.log) {
  const { rows } = await client.query(
    `SELECT c.name, u.username, u.display_name, u.status, c.acting,
            (SELECT max(version) FROM crew_persona p WHERE p.name = c.name) AS version,
            (SELECT count(*) FROM crew_action a WHERE a.name = c.name AND a.status = 'done')::int AS acts
       FROM crew_member c LEFT JOIN user_account u ON u.id = c.user_id
      ORDER BY c.name`,
  );
  if (rows.length === 0) say('None of the crew has been made on this deployment.');
  for (const row of rows) {
    say(
      row.username === null
        ? `${row.name}: its account has been removed, ${row.acts} act(s) in the journal`
        : `${row.display_name} (@${row.username}): ${row.acting ? 'acts' : 'stopped'}, ` +
            `${row.status === 'active' ? 'shown' : 'hidden'}, persona ${row.version}, ${row.acts} act(s)`,
    );
  }
  const { rows: contact } = await client.query('SELECT count(*)::int AS n FROM crew_contact');
  say(`The crew may speak with ${contact[0].n} member(s).`);
  return 0;
}

/**
 * Looks for one of the crew in every guarded column it is not let into
 * (T-2441), as the database itself lists those: the guard refuses such a row,
 * and this says that none came in another way. It says too when a column of the
 * open list has no guard, when a guard is off, and when a persona is not the
 * list's. Read only; the exit code says whether anything was found.
 */
export async function check(client, say = console.log, refuse = console.error, crew = CREW) {
  await client.query('BEGIN READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '60s'");
    const { rows: members } = await client.query(
      "SELECT array_agg(id) AS ids FROM user_account WHERE kind = 'crew'",
    );
    const { rows: guarded } = await client.query(
      `SELECT g.relation, m.member AS "column", g.on,
              g.relation || '.' || m.member = ANY (crew_open_columns()) AS open
         FROM (SELECT tgrelid::regclass::text AS relation, encode(tgargs, 'escape') AS columns,
                      tgenabled IN ('O', 'A') AS on
                 FROM pg_trigger
                WHERE tgfoid = 'refuse_robot_row()'::regprocedure AND NOT tgisinternal) g
        CROSS JOIN LATERAL unnest(string_to_array(g.columns, '\\000')) AS m(member)
        WHERE m.member <> ''
        ORDER BY 1, 2`,
    );
    const ids = members[0].ids ?? [];
    const closed = guarded.filter((one) => !one.open);
    let wrong = 0;
    const found = (message) => {
      wrong += 1;
      refuse(message);
    };
    for (const { relation, column } of closed) {
      const { rows } = await client.query(
        `SELECT count(*)::int AS crew FROM ${relation}
          WHERE ${client.escapeIdentifier(column)} = ANY($1::uuid[])`,
        [ids],
      );
      if (rows[0].crew > 0) found(`${relation}.${column}: ${rows[0].crew} row(s) of the crew.`);
    }
    for (const { relation, column, on } of guarded)
      if (!on) found(`${relation}.${column}: its guard is switched off.`);
    const { rows: unguarded } = await client.query(
      `SELECT open FROM unnest(crew_open_columns()) AS open WHERE open <> ALL ($1::text[]) ORDER BY 1`,
      [guarded.map((one) => `${one.relation}.${one.column}`)],
    );
    for (const { open } of unguarded) found(`${open}: open to the crew, and its guard is gone.`);
    const { rows: loose } = await client.query(
      `SELECT u.username FROM user_account u
        WHERE u.kind = 'crew' AND u.status <> 'deleted'
          AND NOT EXISTS (SELECT 1 FROM crew_member c WHERE c.user_id = u.id)
        ORDER BY 1`,
    );
    for (const { username } of loose) found(`@${username}: a crew account that is nobody's.`);
    const { rows: personas } = await client.query(
      'SELECT DISTINCT ON (name) name, version, persona FROM crew_persona ORDER BY name, version DESC',
    );
    for (const { name, version, persona: stored } of personas) {
      const one = crew.find((listed) => listed.name === name);
      if (one === undefined || one.version !== version || !same(personaOf(one), stored))
        found(`${name}: its persona, version ${version}, is not the list's.`);
    }
    say(
      `${ids.length} of the crew, ${closed.length} column(s) closed to it, ${wrong} thing(s) found.`,
    );
    return wrong === 0 ? 0 : 1;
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
    const code = await change(client, parsed);
    return code === 0 && parsed.command === 'stop' ? await quiet(client, parsed.names) : code;
  } finally {
    await client.end();
  }
}

// Importable for the tests, runnable as a command.
if (process.argv[1] !== undefined && process.argv[1].endsWith('crew.mjs')) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
}
