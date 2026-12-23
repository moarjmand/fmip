/**
 * An administrator's corrections to the catalogue and to one match (T-2188,
 * D-532). Reached through `catalog.mjs`, which parses the arguments, connects,
 * and runs a `--dry-run` inside a transaction it always rolls back:
 *
 *     node scripts/catalog.mjs --set-team-name --team <uuid> --language en|fa --name "<name>" \
 *       --by <admin e-mail> --reason "<source>" [--dry-run]
 *     node scripts/catalog.mjs --set-season-label --season <uuid> --label 2026 ...
 *     node scripts/catalog.mjs --set-status --fixture <uuid> --status postponed ...
 *     node scripts/catalog.mjs --set-kickoff --fixture <uuid> --at 2026-12-20T18:00Z ...
 *     node scripts/catalog.mjs --release-status | --release-kickoff --fixture <uuid> ...
 *     node scripts/catalog.mjs --set-code --team <uuid> --code ARS ...
 *     node scripts/catalog.mjs --add-search-name --team <uuid> --language fa --name "<name>" ...
 *
 * The shape of `--set-venue` (T-1986, D-472) and `--link-stage` (T-2008,
 * D-480): every row named by its UUID only (rule 1), a decision an active
 * administrator owns (`--by`) with a reason, one transaction, and one
 * `audit_log` row per change holding the value before and after (rule 10).
 * A status or a kick-off set here is the editor's (`fixture.status_source`,
 * `fixture.kickoff_source`), which `IngestStore.saveFixture` never
 * overwrites until it is released.
 */

/** The verbs this file serves. */
export const EDITOR_VERBS = [
  'set-team-name',
  'set-season-label',
  'set-status',
  'release-status',
  'set-kickoff',
  'release-kickoff',
  'set-code',
  'add-search-name',
];

/** The options each verb reads, for `catalog.mjs`'s `VERB_OPTIONS`. */
const WRITE = ['reason', 'by', 'dry-run'];
export const EDITOR_OPTIONS = {
  'set-team-name': ['team', 'language', 'name', ...WRITE],
  'set-season-label': ['season', 'label', ...WRITE],
  'set-status': ['fixture', 'status', ...WRITE],
  'release-status': ['fixture', ...WRITE],
  'set-kickoff': ['fixture', 'at', ...WRITE],
  'release-kickoff': ['fixture', ...WRITE],
  'set-code': ['team', 'code', ...WRITE],
  'add-search-name': ['team', 'language', 'name', ...WRITE],
};

/** The options this file adds to `catalog.mjs`'s valued ones. */
export const EDITOR_VALUED = ['language', 'season', 'status', 'at'];

/** The languages a team's display name is written in (`localised_name`). */
export const NAME_LANGUAGES = ['en', 'fa'];

/**
 * The statuses an administrator may set (D-532 point 4): those that carry no
 * score. While a status is the editor's the feed's scores are held, so a
 * result (`finished`, `awarded`) or a match in play (`live`, `suspended`)
 * set by hand would never get its score: those stay the feed's. `awarded` is
 * the exception (T-2219, D-536): only on a match held `finished` whose
 * awarded score is stored already, so nothing is left for the feed to send.
 */
export const EDITOR_STATUSES = ['scheduled', 'postponed', 'cancelled', 'abandoned', 'awarded'];
/** The statuses `fixture_status_check` allows that only the feed sets. */
const FEED_STATUSES = ['live', 'suspended', 'finished'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** "2026", "2026/27" or "2026/2027": the catalogue's season labels. */
const SEASON_LABEL = /^(\d{4})(?:\/(\d{2}|\d{4}))?$/;
/** A moment with its offset said, so nobody's local clock decides it. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
/** Mirrors `team_code_format`. */
const TEAM_CODE = /^[A-Z0-9]{2,4}$/;

export const EDITOR_USAGE = `  --set-team-name --team <team uuid> --language ${NAME_LANGUAGES.join('|')} --name "<name>"
              --by <admin> --reason "<source>"   (the team's display name in that language)
  --set-season-label --season <season uuid> --label <2026 or 2026/27> --by <admin>
              --reason "<why>"   (the start year stays; the providers' label is kept for the feed)
  --set-status --fixture <fixture uuid> --status <${EDITOR_STATUSES.join('|')}>
              --by <admin> --reason "<source>"   (the feed holds the state until --release-status)
  --set-kickoff --fixture <fixture uuid> --at <ISO time with Z or an offset, e.g. 2026-12-20T18:00Z>
              --by <admin> --reason "<source>"   (the feed keeps it until --release-kickoff)
  --release-status | --release-kickoff --fixture <fixture uuid> --by <admin> --reason "<why>"
              (hands the field back: the value stays until the feed's next answer for the match)
  --set-code --team <team uuid> --code <2 to 4 letters or digits, or none> --by <admin>
              --reason "<why>"   (the short name shown where the full one does not fit)
  --add-search-name --team <team uuid> --language ${NAME_LANGUAGES.join('|')} --name "<another spelling>"
              --by <admin> --reason "<why>"   (search finds the team by it, and from
              five letters on the news linker reads it as the team; never shown in place of its name)`;

/** A name as a row stores it (T-1711): spaces collapsed, trimmed. */
const tidy = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

/**
 * The start year a label names and, for a two-year label, whether its end is
 * the next year; `null` for no label. Pure.
 */
export function labelYears(label) {
  const match = SEASON_LABEL.exec(label);
  if (match === null) return null;
  const start = Number(match[1]);
  const end = match[2];
  if (end === undefined) return { start, twoYear: false };
  const next = end.length === 2 ? String((start + 1) % 100).padStart(2, '0') : String(start + 1);
  return end === next ? { start, twoYear: true } : null;
}

/** The editor command in these flags, or the reason there is none. Pure. */
export function parseEditorArgs(verb, flags) {
  const text = (key) => {
    const value = flags.get(key);
    return typeof value === 'string' ? value.trim() : '';
  };
  const by = text('by');
  const reason = text('reason');
  if (by === '') return { error: '--by is required: the administrator who decides is audited.' };
  if (reason === '') {
    return { error: '--reason is required: name the source; it is kept in the audit log.' };
  }
  const uuid = (key, what) => {
    const value = text(key);
    if (!UUID.test(value)) return { error: `--${key} is ${what}'s internal id (a UUID).` };
    return { value: value.toLowerCase() };
  };
  const base = { command: verb, by, reason };

  if (verb === 'set-team-name' || verb === 'set-code' || verb === 'add-search-name') {
    const team = uuid('team', 'the team');
    if (team.error !== undefined) return team;
    if (verb === 'set-code') {
      const raw = text('code');
      if (raw.toLowerCase() === 'none') return { ...base, team: team.value, code: null };
      const code = raw.toUpperCase();
      if (!TEAM_CODE.test(code)) {
        return {
          error: '--code is 2 to 4 letters or digits (ARS, PSG, B04), or none to clear it.',
        };
      }
      return { ...base, team: team.value, code };
    }
    const language = text('language').toLowerCase();
    if (!NAME_LANGUAGES.includes(language)) {
      return { error: `--language is one of ${NAME_LANGUAGES.join(', ')}.` };
    }
    const name = tidy(flags.get('name'));
    if (name === '')
      return { error: '--name is required: the team as it is written in that language.' };
    return { ...base, team: team.value, language, name };
  }
  if (verb === 'set-season-label') {
    const season = uuid('season', 'the season');
    if (season.error !== undefined) return season;
    const label = text('label');
    if (labelYears(label) === null) {
      return { error: '--label is a year (2027) or a start and end year (2026/27, 2026/2027).' };
    }
    return { ...base, season: season.value, label };
  }
  const fixture = uuid('fixture', 'the match');
  if (fixture.error !== undefined) return fixture;
  if (verb === 'set-status') {
    const status = text('status').toLowerCase();
    if (!EDITOR_STATUSES.includes(status)) {
      return {
        error:
          `--status is one of ${EDITOR_STATUSES.join(', ')}` +
          (FEED_STATUSES.includes(status)
            ? `: ${status} carries a clock or a score, which only the feed sends ` +
              '(release the status, or ask the match again: POST /admin/data-quality/refetch).'
            : '.'),
      };
    }
    return { ...base, fixture: fixture.value, status };
  }
  if (verb === 'set-kickoff') {
    const at = text('at');
    const when = new Date(at);
    if (!INSTANT.test(at) || Number.isNaN(when.getTime())) {
      return { error: '--at is an ISO time with Z or an offset: 2026-12-20T18:00Z.' };
    }
    return { ...base, fixture: fixture.value, at: when.toISOString() };
  }
  return { ...base, fixture: fixture.value };
}

/** The account `--by` names when it is an active administrator, or null. */
async function administrator(client, by) {
  const { rows } = await client.query(
    `SELECT a.id
       FROM user_account a
      WHERE lower(a.email) = lower($1) AND a.status = 'active'
        AND EXISTS (SELECT 1 FROM user_role r WHERE r.user_id = a.id AND r.role = 'admin')`,
    [by],
  );
  return rows[0]?.id ?? null;
}

async function writeAudit(client, actor, action, targetType, targetId, reason, before, after) {
  await client.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [actor, action, targetType, targetId, reason, JSON.stringify(before), JSON.stringify(after)],
  );
}

/**
 * One transaction: the administrator checked, then `change(actor)`, which
 * returns its exit code, or a refusal string (rolled back, said on stderr).
 */
async function decided(client, options, change) {
  await client.query('BEGIN');
  try {
    const actor = await administrator(client, options.by);
    if (actor === null) {
      await client.query('ROLLBACK');
      console.error(
        `${options.by} is not an active administrator, so the change is refused ` +
          '(it is recorded under the person who decides it). Nothing was written.',
      );
      return 1;
    }
    const outcome = await change(actor);
    if (typeof outcome === 'string') {
      await client.query('ROLLBACK');
      console.error(`${outcome} Nothing was written.`);
      return 1;
    }
    await client.query('COMMIT');
    return outcome;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/**
 * A team's display name in one language: its `entity_alias` row of kind
 * `name` (`entity_alias_one_name_per_language`), written or replaced, source
 * `admin`, as migration 1765861000000 wrote English names. Audited
 * `team.name` with the name before. Another alias of the team that search
 * already reads the same way (`entity_alias_unique` is on `search_key`)
 * refuses it, naming that row.
 */
export async function setTeamName(client, options) {
  return decided(client, options, async (actor) => {
    const { rows: teams } = await client.query(`SELECT name FROM team WHERE id = $1 FOR UPDATE`, [
      options.team,
    ]);
    if (teams[0] === undefined) return `No team ${options.team} is held.`;
    const { rows: held } = await client.query(
      `SELECT id, alias, source FROM entity_alias
        WHERE entity_type = 'team' AND entity_id = $1 AND kind = 'name' AND language = $2
          FOR UPDATE`,
      [options.team, options.language],
    );
    const before = held[0] ?? null;
    if (before !== null && before.alias === options.name) {
      console.log(`${teams[0].name}: the ${options.language} name is already "${options.name}".`);
      return 0;
    }
    const { rows: clashes } = await client.query(
      `SELECT alias, kind, language FROM entity_alias
        WHERE entity_type = 'team' AND entity_id = $1 AND search_key(alias) = search_key($2)
          AND id IS DISTINCT FROM $3::uuid`,
      [options.team, options.name, before?.id ?? null],
    );
    if (clashes[0] !== undefined) {
      const c = clashes[0];
      return (
        `${teams[0].name} already has "${c.alias}" (${c.kind}` +
        `${c.language === null ? '' : `, ${c.language}`}), which search reads as the same name.`
      );
    }
    if (before === null) {
      await client.query(
        `INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source)
         VALUES ('team', $1, $2, $3, 'name', 'admin')`,
        [options.team, options.name, options.language],
      );
    } else {
      await client.query(`UPDATE entity_alias SET alias = $2, source = 'admin' WHERE id = $1`, [
        before.id,
        options.name,
      ]);
    }
    await writeAudit(
      client,
      actor,
      'team.name',
      'team',
      options.team,
      options.reason,
      { language: options.language, name: before?.alias ?? null, source: before?.source ?? null },
      { language: options.language, name: options.name, source: 'admin' },
    );
    console.log(
      `${teams[0].name} (${options.language}): ${before === null ? 'no name' : `"${before.alias}"`}` +
        ` -> "${options.name}".`,
    );
    return 0;
  });
}

/**
 * Another spelling a team is searched by (T-2221): an `entity_alias` row of
 * kind `alias`, never shown in place of its name ("ام‌کی دانز" beside the name "میلتون کینز
 * دانز"). A spelling search already reads for the team writes nothing.
 * One another team is already found by is refused: the news linker would file
 * a story under both. Audited `team.search_name`.
 */
export async function addSearchName(client, options) {
  return decided(client, options, async (actor) => {
    const { rows: teams } = await client.query(`SELECT name FROM team WHERE id = $1 FOR UPDATE`, [
      options.team,
    ]);
    if (teams[0] === undefined) return `No team ${options.team} is held.`;
    const { rows: held } = await client.query(
      `SELECT alias, kind FROM entity_alias
        WHERE entity_type = 'team' AND entity_id = $1 AND search_key(alias) = search_key($2)`,
      [options.team, options.name],
    );
    if (held[0] !== undefined) {
      console.log(`${teams[0].name}: already found by "${held[0].alias}" (${held[0].kind}).`);
      return 0;
    }
    const { rows: others } = await client.query(
      `SELECT t.id, t.name FROM team t
        WHERE t.id <> $1
          AND (search_key(t.name) = search_key($2)
               OR EXISTS (SELECT 1 FROM entity_alias e
                           WHERE e.entity_type = 'team' AND e.entity_id = t.id
                             AND search_key(e.alias) = search_key($2)))
        LIMIT 1`,
      [options.team, options.name],
    );
    if (others[0] !== undefined) {
      return `"${options.name}" already finds another team, ${others[0].name} (${others[0].id}).`;
    }
    await client.query(
      `INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source)
       VALUES ('team', $1, $2, $3, 'alias', 'admin')`,
      [options.team, options.name, options.language],
    );
    await writeAudit(
      client,
      actor,
      'team.search_name',
      'team',
      options.team,
      options.reason,
      {},
      { language: options.language, alias: options.name, source: 'admin' },
    );
    console.log(`${teams[0].name}: also found by "${options.name}" (${options.language}).`);
    return 0;
  });
}

/**
 * A season's label (`season.label`), unique in its competition. The
 * ingestion finds a season by the label the providers give it ("2026/27"),
 * so the first rename keeps that label in `provider_label`, which
 * `IngestStore.seasonId` also matches; the start year must stay, since every
 * adapter asks for a season by the label's first year (`seasonYear`). A
 * competition with a football-data.co.uk division keeps the two-year form:
 * the model's training store keys and fetches its seasons that way
 * (`season_code`). Audited `season.label`.
 */
export async function setSeasonLabel(client, options) {
  return decided(client, options, async (actor) => {
    const { rows } = await client.query(
      `SELECT s.label, s.provider_label, s.competition_id, c.name AS competition,
              c.football_data_division
         FROM season s
         JOIN competition c ON c.id = s.competition_id
        WHERE s.id = $1
          FOR UPDATE OF s`,
      [options.season],
    );
    const season = rows[0];
    if (season === undefined) return `No season ${options.season} is held.`;
    if (season.label === options.label) {
      console.log(`${season.competition} ${season.label}: already labelled so.`);
      return 0;
    }
    const providers = season.provider_label ?? season.label;
    const wanted = labelYears(options.label);
    const theirs = labelYears(providers);
    if (theirs !== null && wanted.start !== theirs.start) {
      return (
        `${season.competition} ${season.label} starts in ${theirs.start}, and the feed asks for ` +
        `it by that year; "${options.label}" would ask for ${wanted.start}.`
      );
    }
    if (season.football_data_division !== null && !/^\d{4}\/\d{2}$/.test(options.label)) {
      return (
        `${season.competition} feeds the model's ${season.football_data_division} division, ` +
        'whose seasons are keyed as 2026/27.'
      );
    }
    const { rows: taken } = await client.query(
      `SELECT label FROM season
        WHERE competition_id = $1 AND id <> $2
          AND ($3 IN (label, provider_label) OR $4 IN (label, provider_label))`,
      [season.competition_id, options.season, options.label, providers],
    );
    if (taken[0] !== undefined) {
      return `${season.competition} already has a season ${taken[0].label} answering to that label.`;
    }
    const providerLabel = options.label === providers ? null : providers;
    await client.query(`UPDATE season SET label = $2, provider_label = $3 WHERE id = $1`, [
      options.season,
      options.label,
      providerLabel,
    ]);
    await writeAudit(
      client,
      actor,
      'season.label',
      'season',
      options.season,
      options.reason,
      { label: season.label, provider_label: season.provider_label },
      { label: options.label, provider_label: providerLabel },
    );
    console.log(
      `${season.competition}: ${season.label} -> ${options.label}` +
        (providerLabel === null ? '.' : ` (the feed's label ${providerLabel} still finds it).`),
    );
    return 0;
  });
}

/** A match's status and kick-off as the audit rows hold them, the row locked. */
async function stateOf(client, fixtureId) {
  // The lock every write of a fixture holds to its commit (rev-2026-12-20-06):
  // `IngestStore.saveFixture` takes it before it reads `status_source` and
  // keeps it through its update and scores, so the two never interleave.
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext('fixture_write'), hashtext($1::text))`,
    [fixtureId],
  );
  const { rows } = await client.query(
    `SELECT status, status_source, minute,
            to_char(kickoff_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS kickoff_at,
            kickoff_source
       FROM fixture WHERE id = $1
        FOR UPDATE`,
    [fixtureId],
  );
  return rows[0] ?? null;
}

const RELEASE_NOTE = [
  '  The value stays as it is, now the feed’s: the next answer for the match decides it.',
  '  A match outside the fixtures window (2 days back, 7 ahead) gets no answer unless it is',
  '  re-asked (POST /admin/data-quality/refetch, D-110).',
].join('\n');

/**
 * A match's status, set by an administrator: `status_source = 'editor'`,
 * which `IngestStore.saveFixture` reads as holding the in-play state and the
 * scores until `--release-status`. None of these statuses is in play, so the
 * minute and the half-time mark are cleared (`fixture_minute_only_when_in_play`).
 * Audited `fixture.status`.
 */
export async function setStatus(client, options) {
  return decided(client, options, async (actor) => {
    const before = await stateOf(client, options.fixture);
    if (before === null) return `No match ${options.fixture} is held.`;
    if (before.status === options.status && before.status_source === 'editor') {
      console.log(`${options.fixture}: already ${options.status} by hand; nothing to do.`);
      return 0;
    }
    if (options.status === 'awarded') {
      if (before.status !== 'finished') {
        return `The match is ${before.status}: only a finished match is marked awarded.`;
      }
      const { rows: scores } = await client.query(
        `SELECT home, away FROM fixture_score WHERE fixture_id = $1 AND kind = 'current'`,
        [options.fixture],
      );
      if (scores[0] === undefined) return 'The match has no result stored to call awarded.';
      console.log(`  The awarded result is the one stored: ${scores[0].home}-${scores[0].away}.`);
    }
    const minute = null;
    await client.query(
      `UPDATE fixture SET status = $2, status_source = 'editor', minute = $3, at_half_time = false
        WHERE id = $1`,
      [options.fixture, options.status, minute],
    );
    await writeAudit(
      client,
      actor,
      'fixture.status',
      'fixture',
      options.fixture,
      options.reason,
      { status: before.status, status_source: before.status_source, minute: before.minute },
      { status: options.status, status_source: 'editor', minute },
    );
    console.log(
      `${options.fixture}: ${before.status} (${before.status_source}'s) -> ${options.status} (editor's).`,
    );
    console.log('  The feed no longer moves its state or scores; --release-status hands it back.');
    return 0;
  });
}

/** A match's kick-off, set by an administrator (`kickoff_source = 'editor'`). */
export async function setKickoff(client, options) {
  return decided(client, options, async (actor) => {
    const before = await stateOf(client, options.fixture);
    if (before === null) return `No match ${options.fixture} is held.`;
    const at = options.at.replace(/\.000Z$/, 'Z');
    if (before.kickoff_at === at && before.kickoff_source === 'editor') {
      console.log(`${options.fixture}: already kicks off at ${at} by hand; nothing to do.`);
      return 0;
    }
    await client.query(
      `UPDATE fixture SET kickoff_at = $2, kickoff_source = 'editor' WHERE id = $1`,
      [options.fixture, options.at],
    );
    await writeAudit(
      client,
      actor,
      'fixture.kickoff',
      'fixture',
      options.fixture,
      options.reason,
      { kickoff_at: before.kickoff_at, kickoff_source: before.kickoff_source },
      { kickoff_at: at, kickoff_source: 'editor' },
    );
    console.log(
      `${options.fixture}: ${before.kickoff_at} (${before.kickoff_source}'s) -> ${at} (editor's).`,
    );
    console.log('  The feed no longer moves the kick-off; --release-kickoff hands it back.');
    return 0;
  });
}

/**
 * Hands a match's status or kick-off back to the feed: the source becomes
 * `provider` and the value stays until the next answer names one, as
 * `--release-venue` does. Audited as the setting is.
 */
export async function releaseField(client, options) {
  const field = options.command === 'release-status' ? 'status' : 'kickoff';
  const column = `${field}_source`;
  const value = field === 'status' ? 'status' : 'kickoff_at';
  return decided(client, options, async (actor) => {
    const before = await stateOf(client, options.fixture);
    if (before === null) return `No match ${options.fixture} is held.`;
    if (before[column] !== 'editor') {
      console.log(`${options.fixture}: the ${field} is already the feed's; nothing to release.`);
      return 0;
    }
    await client.query(`UPDATE fixture SET ${column} = 'provider' WHERE id = $1`, [
      options.fixture,
    ]);
    await writeAudit(
      client,
      actor,
      `fixture.${field}`,
      'fixture',
      options.fixture,
      options.reason,
      { [value]: before[value], [column]: 'editor' },
      { [value]: before[value], [column]: 'provider' },
    );
    console.log(`${options.fixture}: the ${field} ${before[value]} is the feed's again.`);
    console.log(RELEASE_NOTE);
    return 0;
  });
}

/** A team's short code (`team.code`, `team_code_format`), or none. Audited `team.code`. */
export async function setCode(client, options) {
  return decided(client, options, async (actor) => {
    const { rows } = await client.query(`SELECT name, code FROM team WHERE id = $1 FOR UPDATE`, [
      options.team,
    ]);
    const team = rows[0];
    if (team === undefined) return `No team ${options.team} is held.`;
    if (team.code === options.code) {
      console.log(`${team.name}: the code is already ${options.code ?? 'none'}.`);
      return 0;
    }
    await client.query(`UPDATE team SET code = $2 WHERE id = $1`, [options.team, options.code]);
    await writeAudit(
      client,
      actor,
      'team.code',
      'team',
      options.team,
      options.reason,
      { code: team.code },
      { code: options.code },
    );
    console.log(`${team.name}: ${team.code ?? 'no code'} -> ${options.code ?? 'no code'}.`);
    return 0;
  });
}

/** The verb `parseEditorArgs` chose, run on this client. */
export function runEditor(client, options) {
  switch (options.command) {
    case 'set-team-name':
      return setTeamName(client, options);
    case 'set-season-label':
      return setSeasonLabel(client, options);
    case 'set-status':
      return setStatus(client, options);
    case 'set-kickoff':
      return setKickoff(client, options);
    case 'set-code':
      return setCode(client, options);
    case 'add-search-name':
      return addSearchName(client, options);
    default:
      return releaseField(client, options);
  }
}
