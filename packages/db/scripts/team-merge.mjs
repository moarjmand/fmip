/**
 * Two clubs that are one, as an operator merges them (T-2013, D-483). Reached
 * through `catalog.mjs`, which parses the arguments and connects:
 *
 *     node scripts/catalog.mjs --merge-teams --from <loser uuid> --into <survivor uuid> \
 *       --reason "<why>" --by <admin e-mail> [--dry-run]
 *     node scripts/catalog.mjs --unmerge-team --merge <merge uuid> --reason "<why>" \
 *       --by <admin e-mail> [--dry-run]
 *
 * The shape of the person merge (`person-merge.mjs`, D-446, D-453): by UUID
 * only (rule 1), a judgement named with `--by` (an active administrator) and
 * a reason, one transaction through the database functions `merge_team` and
 * `merge_team_undo`, every refusal of theirs (SQLSTATE PL025) said in the
 * operator's words. A dry run runs the same function in a transaction it
 * rolls back, so it prints exactly what would move, or the refusal that would
 * stop it. After a merge it re-runs the check that nothing still references
 * the loser: an ingestion transaction that read the loser's mapping before
 * the merge committed can still write one row to it. The same command run
 * again for a pair already merged moves whatever still names the loser,
 * under the same merge (`merge_team_again`, audited `team.merge_again`): the
 * repair for that race, never an undo.
 *
 * An undo restores what the merge recorded, and only that (rev-2026-12-03-05):
 * what ingestion wrote for the survivor since the merge stays with it, so
 * `--unmerge-team` first says how many such rows there are.
 */

const ident = (name) => `"${String(name).replaceAll('"', '""')}"`;
const literal = (text) => `'${String(text).replaceAll("'", "''")}'`;

/** The verbs this file serves. */
export const TEAM_VERBS = ['merge-teams', 'unmerge-team'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const TEAM_USAGE = `  --merge-teams --from <loser team uuid> --into <survivor team uuid> --reason "<why>"
                --by <admin> [--dry-run]    (one club under two ids; the loser's page redirects)
  --unmerge-team --merge <team merge uuid> --reason "<why>" --by <admin> [--dry-run]`;

/** The team command in these flags, or the reason there is none. Pure. */
export function parseTeamArgs(verb, flags) {
  const text = (key) => {
    const value = flags.get(key);
    return typeof value === 'string' ? value.trim() : '';
  };
  const dryRun = flags.get('dry-run') === true;
  const by = text('by');
  const reason = text('reason');
  if (by === '') return { error: '--by is required: the administrator who confirms is audited.' };
  if (reason === '') return { error: '--reason is required: it is kept in the audit log.' };
  const uuid = (key, what) => {
    const value = text(key);
    if (value === '') return { error: `--${key} is required: ${what}.` };
    if (!UUID.test(value)) return { error: `--${key} is not a uuid: "${value}".` };
    return { value: value.toLowerCase() };
  };
  if (verb === 'merge-teams') {
    const loser = uuid('from', 'the team that becomes the tombstone');
    if (loser.error !== undefined) return loser;
    const survivor = uuid('into', 'the team that is kept');
    if (survivor.error !== undefined) return survivor;
    if (loser.value === survivor.value) return { error: '--from and --into are the same team.' };
    return { command: verb, by, reason, dryRun, from: loser.value, into: survivor.value };
  }
  const merge = uuid('merge', 'the merge id that --merge-teams printed');
  if (merge.error !== undefined) return merge;
  return { command: verb, by, reason, dryRun, merge: merge.value };
}

/**
 * What a refusal of `merge_team`, `merge_team_undo` or this file means, in
 * the operator's words (SQLSTATE PL025; the hint names the rule). Pure.
 */
export function teamRefusal(hint, facts = {}) {
  switch (hint) {
    case 'actor':
      return 'The merge needs the administrator who confirms it (--by).';
    case 'reason':
      return 'The merge needs a reason (--reason).';
    case 'same_team':
      return 'A merge needs two different teams.';
    case 'not_found':
      return `${facts.what ?? 'The team or merge'} does not exist.`;
    case 'already_merged':
      return (
        `${facts.from} is already merged into ${facts.into ?? 'another team'}` +
        (facts.merge === undefined
          ? '.'
          : ` (merge ${facts.merge}; --unmerge-team --merge ${facts.merge} first).`)
      );
    case 'into_merged':
      return (
        `${facts.into} is itself a tombstone merged into ${facts.target ?? 'another team'}: ` +
        `merge into ${facts.target ?? 'that team'} instead.`
      );
    case 'different_kind':
      return (
        'The two are not the same kind of side (club or national team, men or women, senior or ' +
        'an age group): two sides, never merged (D-483).'
      );
    case 'different_country':
      return 'The two belong to two countries: two clubs, never merged (D-483).';
    case 'shared_fixture':
      return (
        `The two play each other${facts.fixture === undefined ? '' : ` in fixture ${facts.fixture}`}: ` +
        'a club never plays itself, so these are two clubs and are never merged (D-483).'
      );
    case 'shared_season':
      return (
        `Both appear in one season${facts.season === undefined ? '' : ` (${facts.season})`}: its table ` +
        'holds a row for each, and a merge would add two rows of one table into one. That is a ' +
        'judgement about the table, not a duplicate id; it is refused here (D-483) and needs its own decision.'
      );
    case 'already_undone':
      return 'That merge was already undone.';
    case 'survivor_merged':
      return 'The survivor of that merge has been merged since: undo the later merge first.';
    case 'not_admin':
      return `${facts.by} is not an active administrator; a merge decision is recorded as theirs.`;
    default:
      return null;
  }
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

/** A PL025 error's hint, or null for any other error (which is thrown on). */
function pl025(error) {
  return error !== null && typeof error === 'object' && error.code === 'PL025'
    ? (error.hint ?? 'unknown')
    : null;
}

/** The facts behind a PL025 refusal, so the message says what to do. */
async function refusalFacts(client, hint, from, into) {
  if (hint === 'already_merged') {
    const { rows } = await client.query(
      `SELECT id, into_team_id FROM team_merge WHERE from_team_id = $1 AND undone_at IS NULL`,
      [from],
    );
    return { from, into: rows[0]?.into_team_id, merge: rows[0]?.id };
  }
  if (hint === 'into_merged') {
    const { rows } = await client.query(`SELECT team_merged_into($1) AS target`, [into]);
    return { into, target: rows[0]?.target ?? undefined };
  }
  if (hint === 'shared_fixture') {
    const { rows } = await client.query(`SELECT team_shared_fixture($1, $2) AS id`, [from, into]);
    return { fixture: rows[0]?.id ?? undefined };
  }
  if (hint === 'shared_season') {
    const { rows } = await client.query(
      `SELECT c.name || ' ' || se.label AS name
         FROM season se JOIN competition c ON c.id = se.competition_id
        WHERE se.id = team_shared_season($1, $2)`,
      [from, into],
    );
    return { season: rows[0]?.name ?? undefined };
  }
  if (hint === 'not_found') return { what: `Team ${from} or ${into}` };
  return {};
}

/** One line naming a team: its name, id, provider ids and fixtures. */
async function teamLine(client, id) {
  const { rows } = await client.query(
    `SELECT t.name,
            (SELECT string_agg(pm.provider || ' ' || pm.external_id, ', ' ORDER BY pm.provider, pm.external_id)
               FROM provider_mapping pm WHERE pm.entity_type = 'team' AND pm.internal_id = t.id) AS ids,
            (SELECT count(*)::int FROM fixture_participant fp WHERE fp.team_id = t.id) AS fixtures
       FROM team t WHERE t.id = $1`,
    [id],
  );
  const row = rows[0];
  return row === undefined
    ? `${id} (no such team)`
    : `${row.name} (${id}; ${row.ids ?? 'no provider id'}; ${row.fixtures} fixture(s))`;
}

/**
 * Every row that still names this team where a merge would have moved it:
 * each foreign-key column to `team` (read from the catalogue, so a column
 * added later is checked too) but the merge's own table, and the type-and-id
 * references a merge moves. Returns `[{ column, rows }]`.
 */
export async function teamReferencesTo(client, teamId) {
  const { rows: columns } = await client.query(
    `SELECT n.nspname AS schema, r.relname AS tbl, a.attname AS col
       FROM pg_constraint c
       JOIN pg_class r ON r.oid = c.conrelid
       JOIN pg_namespace n ON n.oid = r.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid = 'public.team'::regclass
        AND array_length(c.conkey, 1) = 1
        AND NOT (n.nspname = 'public' AND r.relname = 'team_merge')
      ORDER BY 1, 2, 3`,
  );
  const parts = [
    ...columns.map(
      ({ schema, tbl, col }) =>
        `SELECT ${literal(schema === 'public' ? `${tbl}.${col}` : `${schema}.${tbl}.${col}`)} AS col,
                count(*)::int AS n
           FROM ${ident(schema)}.${ident(tbl)} t WHERE t.${ident(col)} = $1::uuid`,
    ),
    ...['followed_entity', 'entity_alias', 'entity_media', 'article_entity'].map(
      (tbl) =>
        `SELECT '${tbl}.entity_id', count(*)::int FROM ${tbl} t
          WHERE t.entity_type = 'team' AND t.entity_id = $1::uuid`,
    ),
    `SELECT 'provider_mapping.internal_id', count(*)::int FROM provider_mapping t
      WHERE t.entity_type = 'team' AND t.internal_id = $1::uuid`,
    `SELECT 'notification_mute.target', count(*)::int FROM notification_mute t
      WHERE t.scope = 'team' AND t.target = $1::text`,
  ];
  const { rows } = await client.query(parts.join('\nUNION ALL\n'), [teamId]);
  return rows.filter((row) => row.n > 0).map((row) => ({ column: row.col, rows: row.n }));
}

/** What still names the loser, or the error that stopped the check. */
async function referencesOrError(client, loser) {
  try {
    return { left: await teamReferencesTo(client, loser) };
  } catch (error) {
    return { error };
  }
}

function sayReferences(loser, { left, error }) {
  if (error !== undefined) {
    console.error(
      `\nThe "nothing references the loser" check could not run (${error instanceof Error ? error.message : String(error)}); ` +
        `run it again for ${loser}.`,
    );
    return;
  }
  if (left.length === 0) {
    console.log('\nNothing references the loser any more (every column checked).');
    return;
  }
  // An editor's club-season line-up rule is never moved by a merge (T-2189,
  // D-533): it is made again on the survivor, not by running the merge again.
  const rules = left.filter((row) => row.column === 'lineup_override.team_id');
  // The loser's name reads as something else to the news (T-2264, D-561): said of
  // that name, so it stays with it, and an undone merge finds it in its place.
  const listed = left.some((row) => row.column === 'news_ambiguous_club.team_id');
  const raced = left.filter(
    (row) => !['lineup_override.team_id', 'news_ambiguous_club.team_id'].includes(row.column),
  );
  if (raced.length > 0) {
    console.log(
      '\nRows still naming the loser (an ingestion write that raced the merge): run the same --merge-teams command again; it moves them under this merge.',
    );
    for (const row of raced) console.log(`  ${row.column}: ${row.rows} row(s)`);
  }
  if (listed) {
    console.log(
      "\nThe loser stays in news_ambiguous_club, which is about its own name. If the survivor's name reads the same way, a migration lists it too.",
    );
  }
  for (const row of rules) {
    console.log(
      `\n${row.rows} line-up rule(s) of the loser's club-seasons stay on the loser: a merge never moves them. ` +
        `List them with lineup-fix.mjs --list --team ${loser}, set each again on the survivor and release the old one.`,
    );
  }
}

/** What a merge moved, from the audit row it wrote. */
async function mergeSummary(client, mergeId) {
  const { rows } = await client.query(
    `SELECT l.next FROM team_merge m JOIN audit_log l ON l.id = m.audit_log_id WHERE m.id = $1`,
    [mergeId],
  );
  const next = rows[0]?.next ?? {};
  const list = (object) =>
    Object.entries(object ?? {})
      .map(([key, n]) => `${key} ${n}`)
      .join(', ') || 'nothing';
  return [
    `  re-pointed: ${list(next.repointed)}`,
    `  kept aside: ${list(next.kept_aside)}`,
    `  filled on the survivor: ${Object.keys(next.filled ?? {}).join(', ') || 'nothing'}`,
  ];
}

/** `--merge-teams`: one pair, one transaction (a dry run's is rolled back). */
export async function mergeTeams(client, options) {
  const actor = await administrator(client, options.by);
  if (actor === null) {
    console.error(teamRefusal('not_admin', { by: options.by }));
    return 1;
  }
  // Already merged into this survivor: move what still names the loser.
  const { rows: live } = await client.query(
    `SELECT id FROM team_merge WHERE from_team_id = $1 AND into_team_id = $2 AND undone_at IS NULL`,
    [options.from, options.into],
  );
  if (live[0] !== undefined) return await mergeAgain(client, options, actor, live[0].id);
  const before = [await teamLine(client, options.from), await teamLine(client, options.into)];
  let mergeId;
  let summary;
  let references;
  await client.query('BEGIN');
  try {
    const { rows } = await client.query('SELECT merge_team($1, $2, $3, $4) AS id', [
      options.from,
      options.into,
      actor,
      options.reason,
    ]);
    mergeId = rows[0].id;
    summary = await mergeSummary(client, mergeId);
    // A dry run checks inside its own transaction, before the rollback.
    if (options.dryRun) references = await referencesOrError(client, options.from);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const hint = pl025(error);
    if (hint === null) throw error;
    const facts = await refusalFacts(client, hint, options.from, options.into).catch(() => ({}));
    console.error(
      `Refused: --from ${options.from} --into ${options.into}\n  ${teamRefusal(hint, facts) ?? error.message}\n  (${error.message})`,
    );
    return 1;
  }
  if (options.dryRun) {
    await client.query('ROLLBACK');
  } else {
    try {
      await client.query('COMMIT');
    } catch (error) {
      console.error(
        `The COMMIT failed, so the pair may or may not be merged (merge id ${mergeId}). ` +
          `Check with SELECT team_merged_into('${options.from}') before anything else.\n  (${error instanceof Error ? error.message : String(error)})`,
      );
      return 1;
    }
  }
  console.log(
    `${options.dryRun ? 'Would merge' : 'Merged'} ${before[0]}\n  into ${before[1]}` +
      (options.dryRun ? '' : `\n  merge id ${mergeId} (for --unmerge-team --merge ${mergeId})`),
  );
  for (const line of summary) console.log(line);
  sayReferences(options.from, references ?? (await referencesOrError(client, options.from)));
  console.log(
    options.dryRun
      ? '\nNothing was written. Run again without --dry-run.'
      : `\nAudited (team.merge). The loser is an inactive tombstone; its page redirects to ${options.into}.`,
  );
  return 0;
}

/**
 * `--merge-teams` for a pair already merged: `merge_team_again` moves what an
 * ingestion transaction wrote to the loser while the merge ran.
 */
async function mergeAgain(client, options, actor, mergeId) {
  let moves;
  let references;
  await client.query('BEGIN');
  try {
    const { rows } = await client.query('SELECT merge_team_again($1, $2, $3) AS moves', [
      mergeId,
      actor,
      options.reason,
    ]);
    moves = rows[0].moves;
    references = await referencesOrError(client, options.from);
    await client.query(options.dryRun ? 'ROLLBACK' : 'COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const hint = pl025(error);
    if (hint === null) throw error;
    console.error(`${teamRefusal(hint) ?? error.message}\n  (${error.message})`);
    return 1;
  }
  const list = (object) =>
    Object.entries(object ?? {})
      .map(([key, n]) => `${key} ${n}`)
      .join(', ') || 'nothing';
  console.log(
    `${options.from} is already merged into ${options.into} (merge ${mergeId}); ` +
      `${options.dryRun ? 'would move' : 'moved'} what still named it:`,
  );
  console.log(`  re-pointed: ${list(moves.repointed)}`);
  console.log(`  kept aside: ${list(moves.kept_aside)}`);
  sayReferences(options.from, references);
  console.log(
    options.dryRun
      ? '\nNothing was written. Run again without --dry-run.'
      : '\nAudited (team.merge_again), under the same merge.',
  );
  return 0;
}

/**
 * What ingestion wrote for the survivor since the merge, which an undo
 * leaves with it (rev-2026-12-03-05): new fixtures, and squads, season
 * statistics and transfers asked again.
 */
async function writtenSince(client, mergeId) {
  const { rows } = await client.query(
    `SELECT x.what, x.n FROM team_merge m CROSS JOIN LATERAL (VALUES
       ('fixtures', (SELECT count(*)::int FROM fixture_participant fp
                      WHERE fp.team_id = m.into_team_id AND fp.created_at > m.merged_at)),
       ('squad rows', (SELECT count(*)::int FROM team_squad_member s
                        WHERE s.team_id = m.into_team_id AND s.listed_at > m.merged_at)),
       ('season statistics', (SELECT count(*)::int FROM team_season_stat s
                               WHERE s.team_id = m.into_team_id AND s.fetched_at > m.merged_at)),
       ('transfers', (SELECT count(*)::int FROM transfer_listing t
                       WHERE t.subject_team_id = m.into_team_id AND t.fetched_at > m.merged_at))
     ) AS x (what, n)
     WHERE m.id = $1 AND x.n > 0`,
    [mergeId],
  );
  return rows;
}

/** `--unmerge-team`: `merge_team_undo`, with what it restores and what it cannot. */
export async function unmergeTeam(client, options) {
  const actor = await administrator(client, options.by);
  if (actor === null) {
    console.error(teamRefusal('not_admin', { by: options.by }));
    return 1;
  }
  const { rows: found } = await client.query(
    `SELECT from_team_id, into_team_id FROM team_merge WHERE id = $1`,
    [options.merge],
  );
  const merge = found[0];
  if (merge === undefined) {
    console.error(`No team merge ${options.merge}.`);
    return 1;
  }
  await client.query('BEGIN');
  try {
    const { rows: moved } = await client.query(
      `SELECT table_name, action, count(*)::int AS n FROM team_merge_moved
        WHERE merge_id = $1 GROUP BY 1, 2 ORDER BY 1, 2`,
      [options.merge],
    );
    const since = await writtenSince(client, options.merge);
    await client.query('SELECT merge_team_undo($1, $2, $3)', [
      options.merge,
      actor,
      options.reason,
    ]);
    await client.query(options.dryRun ? 'ROLLBACK' : 'COMMIT');
    console.log(
      `${options.dryRun ? 'Would undo' : 'Undid'} team merge ${options.merge}: ` +
        `${await teamLine(client, merge.from_team_id)} is ${options.dryRun ? 'to be ' : ''}its own team again, ` +
        `apart from ${await teamLine(client, merge.into_team_id)}.`,
    );
    for (const row of moved) console.log(`  ${row.table_name} (${row.action}): ${row.n} row(s)`);
    if (since.length > 0) {
      console.log(
        '\nWritten for the survivor since the merge, and left with it (an undo restores only what the merge recorded):',
      );
      for (const row of since) console.log(`  ${row.what}: ${row.n}`);
      console.log(
        "  The next polls write the loser's current matches back to it under its own id; past ones and the\n" +
          "  survivor's squad, statistics and transfers stay as they are until checked (docs/14-maintainer.md section 16).",
      );
    }
    console.log(
      options.dryRun
        ? '\nNothing was written. Run again without --dry-run.'
        : '\nAudited (team.unmerge).',
    );
    return 0;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const hint = pl025(error);
    if (hint === null) throw error;
    console.error(`${teamRefusal(hint) ?? error.message}\n  (${error.message})`);
    return 1;
  }
}
