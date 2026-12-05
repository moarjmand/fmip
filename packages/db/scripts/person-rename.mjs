/**
 * A person's name put right by an administrator (T-2020, D-487). Reached
 * through `catalog.mjs`, which parses the arguments and connects:
 *
 *     node scripts/catalog.mjs --rename-person --person <uuid> --name "<full name>" \
 *       [--short "<short form>"] [--expect-from "<name stored now>"] [--from-provider] \
 *       --reason "<why>" --by <admin e-mail> [--dry-run]
 *     node scripts/catalog.mjs --rename-persons --file <csv, or - for standard input> \
 *       --reason "<why>" --by <admin e-mail> [--dry-run]
 *
 * Why this exists (aud-2026-12-04-01..03). Before D-230 a coach and a player
 * of the same API-Football number shared one key, and 268 persons were
 * adopted under the coach's name though every row they hold -- line-ups,
 * incidents, transfers, career -- is the player's ("Chris Wilder" for Leonardo
 * Balerdi). D-230 moved the coach's references and mapping and did not guess
 * at the name; nothing could put it right since.
 *
 * What it does, for each person, in ONE transaction for the whole call
 * (a batch is all or nothing):
 * - `person.full_name` becomes the new name, compared against the name read
 *   (and against `--expect-from` / the file's fourth column when given).
 * - What the coach's name left behind is judged by the COACH's name, never
 *   by comparing the old and new names (rev-2026-12-04-03): the coach twin
 *   is the other person mapped `coach:<n>` for one of this person's bare
 *   api_football numbers. A `known_as`, or a universal search alias
 *   (`entity_alias`, language NULL, not a name row), is cleared when it
 *   holds a word of the coach's name (three letters or more, accents, case,
 *   hyphens and apostrophes aside) that the new name does not hold. A person
 *   with no coach twin keeps all of them.
 * - `--short` is added as a universal `abbreviation` alias, as the names job
 *   keeps the short form (D-213).
 * - every answered profile and name record but a `written` one is cleared
 *   (`person_bio_fetch`, `person_name_fetch`), so those jobs ask again by
 *   the person's ids: the `name_differs` they recorded was against the old
 *   name. What was cleared is kept in the audit row.
 * - one `audit_log` row, `person.rename` (rule 10), with the previous and the
 *   new name, known_as, the aliases removed and added, and the asks cleared.
 *
 * Language-specific aliases (the Persian name, a transliteration) are never
 * touched: whether one was made from the coach's name is a translator's
 * judgement. They are listed for review, those that equal or share a word
 * with the coach's own name in that language marked first.
 *
 * "From the provider" (`--from-provider`, or the file's fifth column `yes`)
 * says the new name is the provider's own name for the person's id: the names
 * job may then still replace a short form with the profile's full name
 * (D-213's agreement check). Otherwise the name is the administrator's, which
 * no job overwrites. In a file it is said line by line, never for the batch.
 *
 * What it will not do: touch a mapping, a merge, a line-up, or any other row
 * (rule 1: a name is never a key). A tombstone (a merged-away person) is
 * refused: rename the survivor.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The verbs this file serves. */
export const RENAME_VERBS = ['rename-person', 'rename-persons'];

/** The options each verb reads, for `catalog.mjs`'s VERB_OPTIONS. */
export const RENAME_OPTIONS = {
  'rename-person': [
    'person',
    'name',
    'short',
    'expect-from',
    'from-provider',
    'reason',
    'by',
    'dry-run',
  ],
  'rename-persons': ['file', 'reason', 'by', 'dry-run'],
};

export const RENAME_USAGE = `  --rename-person --person <uuid> --name "<full name>" [--short "<short form>"]
                  [--expect-from "<name stored now>"] [--from-provider]
                  --reason "<why>" --by <admin> [--dry-run]
                  (the name only: no mapping, merge or line-up is touched; audited person.rename)
  --rename-persons --file <csv of person_id,new_name[,short[,expect_from[,from_provider yes|no]]],
                  or -> --reason "<why>" --by <admin> [--dry-run]
                  (all in one transaction: any refusal and nothing is written; the dry run
                  prints every old -> new line)`;

/** A name as it is stored: trimmed, inner spaces single. Null when blank. */
export function tidyName(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text === '' ? null : text;
}

/** Why a name cannot be stored, or null. Pure. */
function badName(name) {
  if (name.length > 200) return 'is longer than 200 characters';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'holds a control character';
  if (!/\p{L}/u.test(name)) return 'holds no letter';
  return null;
}

/**
 * The rename command in these flags, or the reason there is none. Pure.
 * `flags` is `catalog.mjs`'s parsed map.
 */
export function parseRenameArgs(verb, flags) {
  const text = (key) => {
    const value = flags.get(key);
    return typeof value === 'string' ? value.trim() : '';
  };
  const dryRun = flags.get('dry-run') === true;
  const by = text('by');
  const reason = text('reason');
  if (by === '') return { error: '--by is required: the administrator who renames is audited.' };
  if (reason === '') return { error: '--reason is required: it is kept in the audit log.' };
  if (verb === 'rename-persons') {
    const file = text('file');
    if (file === '') {
      return { error: '--file is required: the reviewed CSV, or - for standard input.' };
    }
    return { command: verb, by, reason, dryRun, file, renames: null };
  }
  const person = text('person').toLowerCase();
  if (person === '') return { error: '--person is required: the person to rename.' };
  if (!UUID.test(person)) return { error: `--person is not a uuid: "${person}".` };
  const name = tidyName(flags.get('name'));
  if (name === null) return { error: '--name is required: the person’s right name.' };
  const why = badName(name);
  if (why !== null) return { error: `--name ${why}.` };
  const short = tidyName(flags.get('short'));
  if (short !== null && badName(short) !== null) return { error: `--short ${badName(short)}.` };
  const expectFrom = tidyName(flags.get('expect-from'));
  return {
    command: verb,
    by,
    reason,
    dryRun,
    file: null,
    renames: [
      {
        person,
        name,
        short,
        expectFrom,
        fromProvider: flags.get('from-provider') === true,
        line: null,
      },
    ],
  };
}

/** One CSV line's cells; a cell may be double-quoted, `""` inside is a quote. Pure. */
export function csvCells(line) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      cells.push(cell);
      cell = '';
    } else {
      cell += char;
    }
  }
  if (quoted) return null;
  cells.push(cell);
  return cells;
}

/**
 * A batch file: `person_id,new_name[,short[,expect_from[,from_provider]]]` a
 * line, `from_provider` `yes` or `no` (empty is `no`). A header (starting
 * `person_id`) and `#` comments are allowed; an empty short or expect_from
 * cell is none. Every error is said with its line number, and all of them at
 * once. Pure.
 */
export function parseRenames(text) {
  const lines = text
    .split(/\r?\n/)
    .map((line, index) => ({ text: line.trim(), number: index + 1 }))
    .filter((line) => line.text !== '' && !line.text.startsWith('#'));
  if (lines[0] !== undefined && /^person(_id)?\s*,/i.test(lines[0].text)) lines.shift();
  const renames = [];
  const errors = [];
  const seen = new Set();
  for (const line of lines) {
    const row = `line ${line.number}`;
    const cells = csvCells(line.text);
    if (cells === null) {
      errors.push(`${row}: an unclosed quote`);
      continue;
    }
    if (cells.length > 5) {
      errors.push(
        `${row}: ${cells.length} cells; at most person_id,new_name,short,expect_from,from_provider`,
      );
      continue;
    }
    const person = cells[0].trim().toLowerCase();
    if (!UUID.test(person)) {
      errors.push(`${row}: "${person}" is not a person uuid`);
      continue;
    }
    if (seen.has(person)) {
      errors.push(`${row}: ${person} is listed twice`);
      continue;
    }
    seen.add(person);
    const name = tidyName(cells[1]);
    if (name === null) {
      errors.push(`${row}: no new name`);
      continue;
    }
    const why = badName(name);
    if (why !== null) {
      errors.push(`${row}: the new name ${why}`);
      continue;
    }
    const short = tidyName(cells[2]);
    if (short !== null && badName(short) !== null) {
      errors.push(`${row}: the short form ${badName(short)}`);
      continue;
    }
    const provider = (cells[4] ?? '').trim().toLowerCase();
    if (!['', 'yes', 'no'].includes(provider)) {
      errors.push(`${row}: from_provider is "${cells[4]}", not yes or no`);
      continue;
    }
    renames.push({
      person,
      name,
      short,
      expectFrom: tidyName(cells[3]),
      fromProvider: provider === 'yes',
      line: line.number,
    });
  }
  if (errors.length > 0) return { errors };
  if (renames.length === 0) return { errors: ['no person_id,new_name line in the file'] };
  return { renames };
}

/**
 * The words of a name, the one way both sides are read: accents and case
 * folded, split on anything that is not a letter or a digit (spaces, dots,
 * hyphens, apostrophes). Pure.
 */
export function nameWords(name) {
  if (typeof name !== 'string') return [];
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');
}

/**
 * True when `text` holds a word of the coach's names (three letters or more:
 * not an initial, not "de") that the new name does not hold
 * (rev-2026-12-04-03). `coachNames` are the coach twin's full name and
 * `known_as`; none means nothing came from a coach. Pure.
 */
export function fromCoachName(text, coachNames, newName) {
  const kept = new Set(nameWords(newName));
  const coach = new Set(
    coachNames.flatMap((n) => nameWords(n)).filter((w) => w.length >= 3 && !kept.has(w)),
  );
  return nameWords(text).some((w) => coach.has(w));
}

/** The administrator `--by` names: an active account holding the admin role. */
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
 * The coach twins of a person: the other persons mapped `coach:<n>` for one
 * of his bare api_football numbers, with their names and language names.
 */
async function coachTwins(client, personId) {
  const { rows } = await client.query(
    `SELECT cp.id, cp.full_name, cp.known_as,
            coalesce(array_agg(ea.language || '|' || ea.alias) FILTER (WHERE ea.id IS NOT NULL), '{}') AS names
       FROM provider_mapping pm
       JOIN provider_mapping c ON c.provider = 'api_football' AND c.entity_type = 'person'
                              AND c.external_id = 'coach:' || pm.external_id
       JOIN person cp ON cp.id = c.internal_id AND cp.id <> pm.internal_id
       LEFT JOIN entity_alias ea ON ea.entity_type = 'person' AND ea.entity_id = cp.id
                                AND ea.kind = 'name' AND ea.language IS NOT NULL
      WHERE pm.provider = 'api_football' AND pm.entity_type = 'person'
        AND pm.internal_id = $1 AND pm.external_id NOT LIKE 'coach:%'
      GROUP BY cp.id, cp.full_name, cp.known_as
      ORDER BY cp.id`,
    [personId],
  );
  return rows.map((row) => ({
    id: row.id,
    names: [row.full_name, row.known_as].filter((n) => n !== null),
    localised: row.names.map((entry) => {
      const at = entry.indexOf('|');
      return { language: entry.slice(0, at), name: entry.slice(at + 1) };
    }),
  }));
}

/** Why this rename cannot go ahead against the stored row, or null. */
function refusalFor(rename, row) {
  if (row === undefined) return 'no such person';
  if (row.merged_into !== null) {
    return `is merged into ${row.merged_into}: rename the survivor instead`;
  }
  if (rename.expectFrom !== null && rename.expectFrom !== row.full_name) {
    return `is named "${row.full_name}" now, not "${rename.expectFrom}" as expected: read again`;
  }
  if (rename.name === row.full_name) return `is already named "${row.full_name}"`;
  return null;
}

/**
 * `--rename-person` and `--rename-persons`: every rename in one transaction,
 * committed only when every one of them could be made (and never under
 * `--dry-run`). Returns the exit code.
 */
export async function renamePersons(client, options, readFile, say = console.log) {
  let renames = options.renames;
  if (renames === null) {
    const parsed = parseRenames(readFile(options.file));
    if (parsed.errors !== undefined) {
      for (const error of parsed.errors) console.error(`${options.file}: ${error}`);
      return 2;
    }
    renames = parsed.renames;
  }
  const actor = await administrator(client, options.by);
  if (actor === null) {
    console.error(
      `${options.by} is not an active administrator; a rename is recorded as theirs (rule 10).`,
    );
    return 1;
  }

  const verb = options.dryRun ? 'would rename' : 'renamed';
  await client.query('BEGIN');
  let committed = false;
  try {
    const { rows: stored } = await client.query(
      `SELECT p.id, p.full_name, p.known_as, person_merged_into(p.id) AS merged_into,
              (SELECT count(*)::int FROM lineup l WHERE l.person_id = p.id) AS lineups
         FROM person p WHERE p.id = ANY($1::uuid[])
          FOR UPDATE OF p`,
      [renames.map((r) => r.person)],
    );
    const byId = new Map(stored.map((row) => [row.id, row]));
    const refused = [];
    for (const rename of renames) {
      const why = refusalFor(rename, byId.get(rename.person));
      if (why !== null) {
        refused.push(
          `${rename.line === null ? '' : `line ${rename.line}: `}${rename.person} ${why}`,
        );
      }
    }
    if (refused.length > 0) {
      await client.query('ROLLBACK');
      for (const line of refused) console.error(line);
      console.error(
        `\n${refused.length} of ${renames.length} refused; nothing was written. ` +
          'Correct the list and run again.',
      );
      return 1;
    }

    const coachMade = [];
    const otherLanguage = [];
    for (const [index, rename] of renames.entries()) {
      const row = byId.get(rename.person);
      const oldName = row.full_name;
      const twins = await coachTwins(client, rename.person);
      const coachNames = twins.flatMap((t) => t.names);
      const knownAsWrong =
        row.known_as !== null && fromCoachName(row.known_as, coachNames, rename.name);
      const knownAs = knownAsWrong ? null : row.known_as;
      const changed = await client.query(
        `UPDATE person SET full_name = $2, known_as = $3, updated_at = now()
          WHERE id = $1 AND full_name = $4`,
        [rename.person, rename.name, knownAs, oldName],
      );
      if (changed.rowCount !== 1) {
        throw new Error(`${rename.person}: the row changed under the lock; nothing was written`);
      }

      const { rows: aliases } = await client.query(
        `SELECT id, alias, language, kind, source FROM entity_alias
          WHERE entity_type = 'person' AND entity_id = $1 ORDER BY language NULLS FIRST, alias`,
        [rename.person],
      );
      const removed = aliases.filter(
        (a) =>
          a.language === null &&
          a.kind !== 'name' &&
          fromCoachName(a.alias, coachNames, rename.name),
      );
      if (removed.length > 0) {
        await client.query(`DELETE FROM entity_alias WHERE id = ANY($1::uuid[])`, [
          removed.map((a) => a.id),
        ]);
      }
      let added = null;
      if (rename.short !== null && rename.short.toLowerCase() !== rename.name.toLowerCase()) {
        const inserted = await client.query(
          `INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source)
           VALUES ('person', $1, $2, NULL, 'abbreviation', 'admin')
           ON CONFLICT DO NOTHING`,
          [rename.person, rename.short],
        );
        if ((inserted.rowCount ?? 0) === 1) added = rename.short;
      }
      const bios = await client.query(
        `DELETE FROM person_bio_fetch
          WHERE person_id = $1 AND answered_at IS NOT NULL AND outcome <> 'written'
          RETURNING provider, outcome, detail, answered_at`,
        [rename.person],
      );
      const names = await client.query(
        `DELETE FROM person_name_fetch
          WHERE person_id = $1 AND answered_at IS NOT NULL AND outcome <> 'written'
          RETURNING provider, outcome, detail, profile_name, answered_at`,
        [rename.person],
      );
      const cleared = [
        ...bios.rows.map((r) => ({ table: 'person_bio_fetch', ...r })),
        ...names.rows.map((r) => ({ table: 'person_name_fetch', ...r })),
      ];

      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
         VALUES ($1, 'person.rename', 'person', $2, $3, $4, $5)`,
        [
          actor,
          rename.person,
          options.reason,
          JSON.stringify({
            name: oldName,
            known_as: row.known_as,
            aliases_removed: removed.map((a) => ({
              alias: a.alias,
              kind: a.kind,
              source: a.source,
            })),
            coach_twins: twins.map((t) => ({ id: t.id, names: t.names })),
            answers_cleared: { count: cleared.length, rows: cleared },
          }),
          JSON.stringify({
            name: rename.name,
            known_as: knownAs,
            alias_added: added,
            from_provider: rename.fromProvider,
          }),
        ],
      );

      say(
        `${index + 1}/${renames.length} ${verb} ${rename.person} ${JSON.stringify(oldName)} -> ` +
          `${JSON.stringify(rename.name)} (${row.lineups} line-ups` +
          `${rename.fromProvider ? ', the provider’s name' : ', the administrator’s name'}` +
          `${twins.length === 0 ? ', no coach twin' : ''})`,
      );
      if (knownAsWrong) say(`      known_as ${JSON.stringify(row.known_as)} cleared`);
      else if (row.known_as !== null) say(`      known_as ${JSON.stringify(row.known_as)} kept`);
      for (const a of removed) {
        say(`      search alias removed: ${JSON.stringify(a.alias)} (${a.kind})`);
      }
      if (added !== null) say(`      search alias added: ${JSON.stringify(added)} (abbreviation)`);
      if (cleared.length > 0) say(`      profile answers asked again: ${cleared.length}`);

      for (const a of aliases.filter((x) => x.language !== null)) {
        const coachLocal = twins
          .flatMap((t) => t.localised)
          .filter((l) => l.language === a.language)
          .map((l) => l.name);
        const made =
          coachLocal.length > 0 &&
          (coachLocal.some((n) => nameWords(n).join(' ') === nameWords(a.alias).join(' ')) ||
            fromCoachName(a.alias, coachLocal, ''));
        const line =
          `  ${rename.person} ${JSON.stringify(rename.name)}: ${a.language} ${a.kind} ` +
          `«${a.alias}» (source ${a.source}; was "${oldName}"` +
          `${made ? `; the coach's ${a.language} name is «${coachLocal.join('», «')}»` : ''})`;
        (made ? coachMade : otherLanguage).push(line);
      }
    }

    if (coachMade.length > 0) {
      say(
        `\nLanguage names MADE FROM THE COACH'S NAME (they equal or share a word with the ` +
          `coach's own name in that language) -- left as they are, for the translators to ` +
          `replace:\n${coachMade.join('\n')}`,
      );
    }
    if (otherLanguage.length > 0) {
      say(
        `\nOther language names and aliases, left as they are -- check whether any was made ` +
          `from the old name (a translator's call):\n${otherLanguage.join('\n')}`,
      );
    }
    if (options.dryRun) {
      await client.query('ROLLBACK');
      say(
        `\n${renames.length} person(s) would be renamed; nothing was written. Run again without --dry-run.`,
      );
    } else {
      await client.query('COMMIT');
      committed = true;
      say(`\n${renames.length} person(s) renamed, each audited (person.rename).`);
    }
    return 0;
  } catch (error) {
    if (!committed) await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}
