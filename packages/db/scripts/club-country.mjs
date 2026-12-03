/**
 * A club's country from the domestic competitions it plays in (T-2014, D-484),
 * reached through `catalog.mjs --derive-club-country`.
 *
 * Why this exists. An adopted club arrives with no country (the queue knows
 * only a name, `catalog.mjs`), so every club in production had none: search
 * printed two "Neftchi" rows with nothing to tell them apart (aud-2026-12-03-09).
 * A domestic competition must state its country, so a club seen only in one
 * country's domestic competitions -- whatever international ones it also
 * plays -- takes that country. Nothing else is guessed:
 *
 * - a club in an exception list by provider id (a Welsh club in the English
 *   league, a Canadian one in MLS, Monaco, Vaduz, ...) takes the list's
 *   country, or is left without one when the list names none;
 * - a club seen in two countries' domestic competitions is left and listed;
 * - a club seen only in international competitions is left (rule 3: a
 *   continental cup says nothing about where a club is from);
 * - a club that already has a country is never touched, so a run is
 *   idempotent and an editor's country stays.
 *
 * Every write is one `team.country` row in `audit_log` (rule 10), with the
 * country before (none) and after, where it came from, and the run's id.
 * `--dry-run` runs the same code in a transaction that is rolled back
 * (`catalog.mjs`) and lists every club it would set, with its country, so a
 * mistake is seen before it is written. `--undo-club-country --run <id>`
 * clears what one run set, audited, wherever the country is still the one it
 * set. The exception list holds api_football ids only, so the verb is refused
 * for any other provider (`catalog.mjs`).
 */

import { randomUUID } from 'node:crypto';

/** The `source` an audit row names for a country. */
export const COUNTRY_SOURCES = { domestic: 'domestic_competition', exception: 'exception_list' };

const TRIGRAM = /^[A-Z]{3}$/;

/**
 * The exception list: `provider_team_id,country,note`, `#` lines and blank
 * lines skipped, the header optional. `country` is a FIFA trigram or empty
 * (leave the club without one). Pure, so every refusal is tested without a
 * database.
 */
export function parseExceptions(text) {
  const rows = new Map();
  const errors = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    const [id = '', country = ''] = line.split(',').map((part) => part.trim());
    const note = line.split(',').slice(2).join(',').trim();
    if (index === 0 && id === 'provider_team_id') return;
    const where = `line ${index + 1}`;
    if (!/^\d+$/.test(id)) {
      errors.push(`${where}: "${id}" is not a provider team id.`);
      return;
    }
    const code = country.toUpperCase();
    if (code !== '' && !TRIGRAM.test(code)) {
      errors.push(`${where}: "${country}" is not a FIFA trigram (or empty to leave the club).`);
      return;
    }
    if (rows.has(id)) {
      errors.push(`${where}: ${id} is listed twice.`);
      return;
    }
    rows.set(id, { country: code === '' ? null : code, note });
  });
  return errors.length > 0 ? { errors } : { exceptions: rows };
}

/**
 * What happens to one club with no country. `club.external_ids` are its
 * provider ids, `club.domestic` the FIFA trigrams of the domestic
 * competitions it has matches in, `club.international` whether it has any
 * in another competition. Pure.
 */
export function planClub(club, exceptions) {
  const listed = club.external_ids.find((id) => exceptions.has(id));
  if (listed !== undefined) {
    const entry = exceptions.get(listed);
    return entry.country === null
      ? { action: 'held', note: entry.note }
      : { action: 'set', country: entry.country, source: COUNTRY_SOURCES.exception };
  }
  if (club.domestic.length === 1) {
    return { action: 'set', country: club.domestic[0], source: COUNTRY_SOURCES.domestic };
  }
  if (club.domestic.length > 1) return { action: 'two_countries' };
  return { action: club.international ? 'international_only' : 'no_matches' };
}

/** Every club with no country, with what `planClub` reads. */
const CLUBS_SQL = `
  WITH seen AS (
    SELECT DISTINCT fp.team_id, c.scope, co.code
      FROM team t
      JOIN fixture_participant fp ON fp.team_id = t.id
      JOIN fixture f ON f.id = fp.fixture_id
      JOIN season s ON s.id = f.season_id
      JOIN competition c ON c.id = s.competition_id
      LEFT JOIN country co ON co.id = c.country_id
     WHERE t.kind = 'club' AND t.country_id IS NULL
       AND ($2::uuid[] IS NULL OR t.id = ANY($2::uuid[]))
  )
  SELECT t.id, t.name,
         coalesce((SELECT array_agg(m.external_id ORDER BY m.external_id) FROM provider_mapping m
                    WHERE m.provider = $1 AND m.entity_type = 'team' AND m.internal_id = t.id),
                  '{}') AS external_ids,
         coalesce((SELECT array_agg(DISTINCT seen.code ORDER BY seen.code) FROM seen
                    WHERE seen.team_id = t.id AND seen.scope = 'domestic' AND seen.code IS NOT NULL),
                  '{}') AS domestic,
         EXISTS (SELECT 1 FROM seen WHERE seen.team_id = t.id AND seen.scope <> 'domestic')
           AS international
    FROM team t
   WHERE t.kind = 'club' AND t.country_id IS NULL
     AND ($2::uuid[] IS NULL OR t.id = ANY($2::uuid[]))
   ORDER BY t.name, t.id`;

async function activeAdmin(client, by) {
  const { rows } = await client.query(
    `SELECT a.id
       FROM user_account a
      WHERE lower(a.email) = lower($1) AND a.status = 'active'
        AND EXISTS (SELECT 1 FROM user_role r WHERE r.user_id = a.id AND r.role = 'admin')`,
    [by],
  );
  return rows[0]?.id ?? null;
}

const SHOWN = 25;

function listed(title, clubs, line) {
  if (clubs.length === 0) return;
  console.log(`${title} (${clubs.length}):`);
  for (const club of clubs.slice(0, SHOWN)) console.log(`  ${line(club)}`);
  if (clubs.length > SHOWN) console.log(`  ... and ${clubs.length - SHOWN} more`);
}

/**
 * `--derive-club-country`: sets the country of every club with none that
 * `planClub` places, audited, in one transaction. 0 on success, 1 on a
 * refusal (nothing written). `options.only` (team UUIDs) narrows the run to
 * those clubs; the command line never sets it (the tests do, so they touch
 * no club but their own).
 */
export async function deriveClubCountries(client, options, readText) {
  const parsed = parseExceptions(readText(options.file));
  if (parsed.errors !== undefined) {
    for (const error of parsed.errors) console.error(`${options.file}: ${error}`);
    console.error('The exception list is refused; nothing was written.');
    return 1;
  }
  const { exceptions } = parsed;
  await client.query('BEGIN');
  try {
    const actor = await activeAdmin(client, options.by);
    if (actor === null) {
      await client.query('ROLLBACK');
      console.error(
        `${options.by} is not an active administrator, so the countries are not set ` +
          '(each is recorded under the person who decides it). Nothing was written.',
      );
      return 1;
    }
    const { rows: countries } = await client.query(`SELECT id, code FROM country`);
    const countryId = new Map(countries.map((row) => [row.code, row.id]));
    const unknown = [...exceptions.entries()].filter(
      ([, entry]) => entry.country !== null && !countryId.has(entry.country),
    );
    if (unknown.length > 0) {
      await client.query('ROLLBACK');
      for (const [id, entry] of unknown) {
        console.error(`${id}: no country ${entry.country} is held (add it with --add-country).`);
      }
      console.error('Nothing was written.');
      return 1;
    }

    const { rows: clubs } = await client.query(CLUBS_SQL, [options.provider, options.only ?? null]);
    const plans = clubs.map((club) => ({ club, plan: planClub(club, exceptions) }));
    const toSet = plans.filter(({ plan }) => plan.action === 'set');
    const of = (action) => plans.filter(({ plan }) => plan.action === action);

    const run = randomUUID();
    let written = 0;
    if (toSet.length > 0) {
      const ids = toSet.map(({ club }) => club.id);
      const target = toSet.map(({ plan }) => countryId.get(plan.country));
      // Only a club still without a country is written, so a run beside
      // another (or an editor's change since the read) is never overwritten.
      const { rows: updated } = await client.query(
        `UPDATE team t SET country_id = x.country_id
           FROM unnest($1::uuid[], $2::uuid[]) AS x(id, country_id)
          WHERE t.id = x.id AND t.country_id IS NULL
          RETURNING t.id`,
        [ids, target],
      );
      const done = new Set(updated.map((row) => row.id));
      const audited = toSet.filter(({ club }) => done.has(club.id));
      written = audited.length;
      if (written > 0) {
        await client.query(
          `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
           SELECT $1, 'team.country', 'team', x.id, $2, '{"country": null}'::jsonb, x.next
             FROM unnest($3::text[], $4::jsonb[]) AS x(id, next)`,
          [
            actor,
            options.reason,
            audited.map(({ club }) => club.id),
            audited.map(({ club, plan }) =>
              JSON.stringify({
                country: plan.country,
                source: plan.source,
                domestic_countries: club.domestic,
                run,
              }),
            ),
          ],
        );
      }
    }
    await client.query('COMMIT');

    const fromCompetition = toSet.filter(({ plan }) => plan.source === COUNTRY_SOURCES.domestic);
    const fromList = toSet.filter(({ plan }) => plan.source === COUNTRY_SOURCES.exception);
    const byCountry = new Map();
    for (const { plan } of toSet)
      byCountry.set(plan.country, (byCountry.get(plan.country) ?? 0) + 1);
    console.log(`Clubs without a country: ${clubs.length}.`);
    console.log(
      `Country set: ${written} (${fromCompetition.length} from their domestic competitions, ` +
        `${fromList.length} from the exception list), each audited as team.country.`,
    );
    if (written < toSet.length) {
      console.log(
        `  ${toSet.length - written} were given a country by someone else meanwhile; left as they are.`,
      );
    }
    if (byCountry.size > 0) {
      console.log(
        `  by country: ${[...byCountry.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([code, n]) => `${code} ${n}`)
          .join(', ')}`,
      );
    }
    const left = clubs.length - toSet.length;
    console.log(
      `Left without a country: ${left} -- international competitions only ` +
        `${of('international_only').length}, two countries' domestic competitions ` +
        `${of('two_countries').length}, held by the exception list ${of('held').length}, ` +
        `no match stored ${of('no_matches').length}.`,
    );
    if (options.dryRun === true) {
      // Every club the run would set, by country then name: the operator's
      // chance to see a cross-border club the list does not name yet.
      const lines = [...toSet].sort(
        (a, b) =>
          a.plan.country.localeCompare(b.plan.country) || a.club.name.localeCompare(b.club.name),
      );
      console.log(`Every club it would set (${lines.length}):`);
      for (const { club, plan } of lines) {
        console.log(
          `  ${plan.country}  ${club.name} (${club.external_ids.join(',') || 'no provider id'})` +
            (plan.source === COUNTRY_SOURCES.exception ? '  [exception list]' : ''),
        );
      }
    } else if (written > 0) {
      console.log(
        `Run ${run}. To undo it: --undo-club-country --run ${run} --by <admin> --reason "<why>"`,
      );
    }
    listed(
      'From the exception list',
      fromList,
      ({ club, plan }) => `${club.name} (${club.external_ids.join(',')}): ${plan.country}`,
    );
    listed(
      'Held by the exception list',
      of('held'),
      ({ club, plan }) => `${club.name} (${club.external_ids.join(',')}): ${plan.note}`,
    );
    listed(
      "In two countries' domestic competitions (add them to the list)",
      of('two_countries'),
      ({ club }) => `${club.name} (${club.external_ids.join(',')}): ${club.domestic.join(', ')}`,
    );
    return 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/**
 * `--undo-club-country --run <id>`: clears the countries one
 * `--derive-club-country` run set, wherever the club still has the country it
 * set (one changed since is left and counted), one `team.country` audit row
 * each with the country before and the run undone. 0 on success, 1 on a
 * refusal (nothing written).
 */
export async function undoClubCountries(client, options) {
  await client.query('BEGIN');
  try {
    const actor = await activeAdmin(client, options.by);
    if (actor === null) {
      await client.query('ROLLBACK');
      console.error(
        `${options.by} is not an active administrator, so nothing is undone. Nothing was written.`,
      );
      return 1;
    }
    const { rows } = await client.query(
      `SELECT a.target_id AS id, a.next->>'country' AS set_to, co.code AS now
         FROM audit_log a
         JOIN team t ON t.id = a.target_id::uuid
         LEFT JOIN country co ON co.id = t.country_id
        WHERE a.action = 'team.country' AND a.target_type = 'team' AND a.next->>'run' = $1`,
      [options.run],
    );
    if (rows.length === 0) {
      await client.query('ROLLBACK');
      console.error(`No country was set by run ${options.run}. Nothing was written.`);
      return 1;
    }
    const due = rows.filter((row) => row.now !== null && row.now === row.set_to);
    let cleared = [];
    if (due.length > 0) {
      const { rows: done } = await client.query(
        `UPDATE team t SET country_id = NULL
           FROM unnest($1::uuid[], $2::text[]) AS x(id, code)
           JOIN country co ON co.code = x.code
          WHERE t.id = x.id AND t.country_id = co.id
          RETURNING t.id::text AS id`,
        [due.map((row) => row.id), due.map((row) => row.set_to)],
      );
      const ids = new Set(done.map((row) => row.id));
      cleared = due.filter((row) => ids.has(row.id));
      if (cleared.length > 0) {
        await client.query(
          `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
           SELECT $1, 'team.country', 'team', x.id, $2,
                  jsonb_build_object('country', x.code),
                  jsonb_build_object('country', NULL, 'undo_of_run', $3::text)
             FROM unnest($4::text[], $5::text[]) AS x(id, code)`,
          [
            actor,
            options.reason,
            options.run,
            cleared.map((row) => row.id),
            cleared.map((row) => row.set_to),
          ],
        );
      }
    }
    await client.query('COMMIT');
    console.log(
      `Run ${options.run}: ${cleared.length} of ${rows.length} countries cleared, each audited as ` +
        `team.country; ${rows.length - cleared.length} left (their country changed since the run).`,
    );
    return 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
