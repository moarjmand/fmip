/**
 * Names stored as doubled UTF-8, put right (T-2015, D-484, aud-2026-12-03-11):
 *
 *     node scripts/name-repair.mjs --reason "<why>" --by <admin e-mail> [--dry-run]
 *
 * Highlightly sent some names as UTF-8 read once more as Windows-1252
 * ("Dani MartÃ­nez", "O. HÃ¸jlund"), and they reached `person`, `team`,
 * `venue` and the review queue (`unresolved_entity.payload->>'name'`). The
 * adapter now puts such text right as it reads it (`repairMojibake` in
 * `@fmip/ingestion`); this puts right what was stored before.
 *
 * The rule is the adapter's, copied here (`mojibake-twin`): this script runs
 * in the migrate image, which carries no built `@fmip/ingestion`, and
 * `name-repair.spec.ts` pins the two alike. It is strict, so a right name is
 * never touched: every character one byte in Windows-1252 or Latin-1, one at
 * least beyond ASCII, and the bytes valid UTF-8 decoding to something shorter.
 *
 * Every change is one `audit_log` row (`<type>.name_repair`, rule 10) naming
 * the administrator `--by`, the reason, and the column's previous and new
 * value. `--by` must be an active administrator. `--dry-run` runs everything
 * in a transaction it rolls back and prints what would change. A row that
 * changed between the read and the write is left alone (the write compares
 * the old value). Nothing is a key (rule 1): names are only printed.
 */

import { TextDecoder } from 'node:util';
import pg from 'pg';
import { connectionString } from './catalog.mjs';

/** Windows-1252's characters at 0x80-0x9F that are not the Latin-1 controls. */
const CP1252 = new Map([
  [0x20ac, 0x80],
  [0x201a, 0x82],
  [0x0192, 0x83],
  [0x201e, 0x84],
  [0x2026, 0x85],
  [0x2020, 0x86],
  [0x2021, 0x87],
  [0x02c6, 0x88],
  [0x2030, 0x89],
  [0x0160, 0x8a],
  [0x2039, 0x8b],
  [0x0152, 0x8c],
  [0x017d, 0x8e],
  [0x2018, 0x91],
  [0x2019, 0x92],
  [0x201c, 0x93],
  [0x201d, 0x94],
  [0x2022, 0x95],
  [0x2013, 0x96],
  [0x2014, 0x97],
  [0x02dc, 0x98],
  [0x2122, 0x99],
  [0x0161, 0x9a],
  [0x203a, 0x9b],
  [0x0153, 0x9c],
  [0x017e, 0x9e],
  [0x0178, 0x9f],
]);
const STRICT = new TextDecoder('utf-8', { fatal: true });

function undoOnce(text) {
  const bytes = [];
  let high = false;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const byte = code <= 0xff ? code : CP1252.get(code);
    if (byte === undefined) return null;
    if (byte >= 0x80) high = true;
    bytes.push(byte);
  }
  if (!high) return null;
  let decoded;
  try {
    decoded = STRICT.decode(Uint8Array.from(bytes));
  } catch {
    return null;
  }
  return decoded.length < text.length ? decoded : null;
}

/** The text put right if it is doubled UTF-8, otherwise the text itself (`mojibake-twin`). */
export function repairMojibake(text) {
  let current = text;
  for (let round = 0; round < 3; round += 1) {
    const next = undoOnce(current);
    if (next === null) break;
    current = next;
  }
  return current;
}

/**
 * The columns put right. `pre` narrows the scan to values holding a
 * character a doubled lead byte becomes (U+00C2 to U+00F4); the rule decides.
 */
export const TARGETS = [
  { table: 'person', column: 'full_name', type: 'person' },
  { table: 'person', column: 'known_as', type: 'person' },
  { table: 'team', column: 'name', type: 'team' },
  { table: 'team', column: 'short_name', type: 'team' },
  { table: 'venue', column: 'name', type: 'venue' },
  { table: 'venue', column: 'city', type: 'venue' },
];
const LEAD = `'[Â-ô]'`;

/** The command in these arguments, or the reason there is none. Pure. */
export function parseNameRepairArgs(argv) {
  const flags = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) return { error: `Unexpected argument: ${arg}` };
    const key = arg.slice(2);
    if (key === 'dry-run') {
      flags.set(key, true);
    } else if (key === 'reason' || key === 'by') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--'))
        return { error: `--${key} needs a value.` };
      flags.set(key, value);
      i += 1;
    } else {
      return { error: `Unknown option: --${key}` };
    }
  }
  const reason = String(flags.get('reason') ?? '').trim();
  const by = String(flags.get('by') ?? '').trim();
  if (reason === '') return { error: '--reason is required: it is kept in the audit log.' };
  if (by === '') return { error: '--by is required: an active administrator’s e-mail.' };
  return { reason, by, dryRun: flags.get('dry-run') === true };
}

async function administrator(client, by) {
  const { rows } = await client.query(
    `SELECT a.id, EXISTS (SELECT 1 FROM user_role r WHERE r.user_id = a.id AND r.role = 'admin') AS admin
       FROM user_account a
      WHERE lower(a.email) = lower($1) AND a.status = 'active'`,
    [by],
  );
  if (rows[0] === undefined || !rows[0].admin) return null;
  return rows[0].id;
}

/**
 * Puts right every doubled name, inside the caller's transaction, and
 * returns what changed: `{ refused }` when `--by` is not an administrator.
 */
export async function repairNames(client, options, say = console.log) {
  const actor = await administrator(client, options.by);
  if (actor === null) {
    return {
      refused: `${options.by} is not an active administrator; the repair is recorded as theirs.`,
    };
  }
  const changes = [];
  for (const { table, column, type } of TARGETS) {
    const { rows } = await client.query(
      `SELECT id, ${column} AS value FROM ${table} WHERE ${column} ~ ${LEAD} ORDER BY id`,
    );
    for (const row of rows) {
      const next = repairMojibake(row.value);
      if (next === row.value) continue;
      const { rowCount } = await client.query(
        `UPDATE ${table} SET ${column} = $2, updated_at = now() WHERE id = $1 AND ${column} = $3`,
        [row.id, next, row.value],
      );
      if (rowCount !== 1) continue;
      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          actor,
          `${type}.name_repair`,
          type,
          row.id,
          options.reason,
          JSON.stringify({ [column]: row.value }),
          JSON.stringify({ [column]: next }),
        ],
      );
      changes.push({ type, id: row.id, column, from: row.value, to: next });
      say(`  ${type} ${row.id} ${column}: ${JSON.stringify(row.value)} -> ${JSON.stringify(next)}`);
    }
  }
  // The review queue: the name a reviewer reads to identify the entity.
  const { rows: queued } = await client.query(
    `SELECT id, entity_type, payload->>'name' AS value FROM unresolved_entity
      WHERE payload->>'name' ~ ${LEAD} ORDER BY id`,
  );
  for (const row of queued) {
    const next = repairMojibake(row.value);
    if (next === row.value) continue;
    const { rowCount } = await client.query(
      `UPDATE unresolved_entity SET payload = jsonb_set(payload, '{name}', to_jsonb($2::text))
        WHERE id = $1 AND payload->>'name' = $3`,
      [row.id, next, row.value],
    );
    if (rowCount !== 1) continue;
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
       VALUES ($1, 'unresolved_entity.name_repair', 'unresolved_entity', $2, $3, $4, $5)`,
      [
        actor,
        String(row.id),
        options.reason,
        JSON.stringify({ name: row.value }),
        JSON.stringify({ name: next }),
      ],
    );
    changes.push({
      type: 'unresolved_entity',
      id: String(row.id),
      column: 'name',
      from: row.value,
      to: next,
    });
    say(
      `  queued ${row.entity_type} ${row.id} name: ${JSON.stringify(row.value)} -> ${JSON.stringify(next)}`,
    );
  }
  return { changes };
}

async function main() {
  const parsed = parseNameRepairArgs(process.argv.slice(2));
  if (parsed.error !== undefined) {
    console.error(parsed.error);
    console.error(
      'Usage: node scripts/name-repair.mjs --reason "<why>" --by <admin e-mail> [--dry-run]',
    );
    return 2;
  }
  const client = new pg.Client({ connectionString: connectionString() });
  await client.connect();
  try {
    await client.query('BEGIN');
    const result = await repairNames(client, parsed);
    if (result.refused !== undefined) {
      await client.query('ROLLBACK');
      console.error(result.refused);
      return 1;
    }
    await client.query(parsed.dryRun ? 'ROLLBACK' : 'COMMIT');
    const n = result.changes.length;
    console.log(
      parsed.dryRun
        ? `Dry run: ${n} name(s) would be put right; nothing was written.`
        : `${n} name(s) put right, each with an audit row.`,
    );
    return 0;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('name-repair.mjs')) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    },
  );
}
