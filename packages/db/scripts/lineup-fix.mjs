/**
 * A line-up place corrected by an administrator, kept by ingestion (T-2189, D-533):
 *
 *     node scripts/lineup-fix.mjs --correct --fixture <uuid> --team <uuid> \
 *       --external-id <id> --to <person uuid> [--from-person <uuid>] \
 *       --by <admin e-mail> --reason "<source>" [--dry-run]
 *     node scripts/lineup-fix.mjs --correct --team <uuid> --season <uuid> \
 *       --external-id <id> --to <person uuid> [--from-person <uuid>] \
 *       --by <admin e-mail> --reason "<source>" [--dry-run]
 *     node scripts/lineup-fix.mjs --drop (--fixture <uuid> | --season <uuid>) --team <uuid> \
 *       --external-id <id> [--from-person <uuid>] --by <admin e-mail> --reason "<source>" [--dry-run]
 *     node scripts/lineup-fix.mjs --add --fixture <uuid> --team <uuid> --person <uuid> \
 *       --role starter|bench [--shirt N] [--position goalkeeper|defender|midfielder|forward] \
 *       --by <admin e-mail> --reason "<source>" [--dry-run]
 *     node scripts/lineup-fix.mjs --add-person --name "<name>" --by <admin e-mail> --reason "<source>" [--dry-run]
 *     node scripts/lineup-fix.mjs --release --override <uuid> --by <admin e-mail> --reason "<why>" [--dry-run]
 *     node scripts/lineup-fix.mjs --list [--fixture <uuid> | --team <uuid>]
 *     node scripts/lineup-fix.mjs --dedupe-stats --fixture <uuid>[,<uuid>...] \
 *       --by <admin e-mail> --reason "<source>" [--dry-run]
 *
 * The provider sometimes files a player in one side's line-up under another
 * player's id, or leaves him out. Our mapping is right (the id names the
 * right person on his own club), so the correction is a rule in
 * `lineup_override` for that side -- one match, or every match of a club in
 * a season -- which ingestion applies before it looks the id up, so the next
 * ask keeps it. This command writes the rule and, in the same transaction,
 * moves the rows already written, recording each in `lineup_override_moved`.
 * Before correcting, `--list` shows where an id has appeared: an id wrong on
 * every club is a mapping of ours to fix (`catalog.mjs --map`, or a person
 * merge or split, D-446), not a rule.
 *
 * - `--correct`: the wrong person W is `--from-person` when given, else the
 *   one the id is mapped to (or, when nobody is, its unidentified place). On
 *   each side the rule covers, W's line-up row, statistics and every incident
 *   of that side naming W move to R; club-season, W's squad row of that club
 *   too. An own goal is read as ingestion reads it (T-2192, T-2194): its
 *   scorer is the player of the side `ownGoalScorerSide` gives, so one filed
 *   under the other side whose scorer is this side's W moves too, and one
 *   filed under this side whose scorer is the other side's W stays. W's
 *   other rows on the other side are never touched. Refused when R already
 *   has a line-up row or statistics on that side, or is in the other side's
 *   line-up.
 * - `--drop`: W's line-up row and statistics on that side go (club-season,
 *   his squad row of the club too). Refused while an incident of that side
 *   names W (an own goal read as for `--correct`): correct the incident's
 *   person first.
 * - `--add`: a player the feed left out, written with the rule that keeps
 *   him. Refused when he is on either side, or the shirt is held there.
 * - `--add-person`: a person with no provider id (D-472 point 5's pattern).
 * - `--release`: the rule stops applying, and its data goes back: every row
 *   the command moved is moved back exactly as it was, and on every side
 *   ingestion applied a `person` rule since, the rule's person's rows go back
 *   to W. Refused, with nothing changed, when a row would collide with one
 *   written since. Rules are never deleted.
 * - `--dedupe-stats` (T-2193): a data repair, not a rule. Before T-2192 a
 *   repeated wrong-way-round player-statistics answer left a player's numbers
 *   on both sides of a match (rev-2026-12-20-13). For each person with
 *   statistics on both sides, they end on the side whose line-up holds him:
 *   per metric the newer value (`updated_at`) is kept there, a metric only
 *   the other side holds moves over, the other side's rows are removed. A
 *   person in both line-ups or in neither is left as he is and named. One
 *   `lineup.stats_deduplicated` audit row per match that changed, its
 *   `previous` holding every row as it was (the kept rows whose value
 *   changed, the rows moved, the rows removed, and the persons left), so the
 *   repair can be read back and undone (D-533 addition, note 4).
 *
 * Every writing verb holds the `lineup_write` advisory lock of each match it
 * touches, the lock ingestion holds while it writes a line-up, its incidents
 * or its statistics, so the two never interleave. Every writing verb takes
 * `--by` (an active administrator, as D-531 and D-532) and `--reason`,
 * writes its audit rows (rule 10), and with `--dry-run` runs the whole
 * transaction, prints what it would move, and rolls it back. A verb that
 * moved no row says so. Entities by UUID only (rule 1).
 */
import pg from 'pg';
import { connectionString } from './catalog.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROVIDERS = ['api_football', 'football_data_org', 'highlightly'];
const ROLES = ['starter', 'bench'];
const POSITIONS = ['goalkeeper', 'defender', 'midfielder', 'forward'];
/** Who may correct a line-up: an administrator, as for every data tool (D-531, D-532). */
export const FIXER_ROLES = ['admin'];
/** How long after a match its line-up is asked again (`lineup-asks.ts`). */
const WINDOW_DAYS = 14;

const VERBS = ['correct', 'drop', 'add', 'add-person', 'release', 'list', 'dedupe-stats'];
const VALUED = [
  'fixture',
  'team',
  'season',
  'external-id',
  'to',
  'from-person',
  'person',
  'role',
  'shirt',
  'position',
  'name',
  'override',
  'provider',
  'by',
  'reason',
];
/** The flags each verb takes, beside `--dry-run`. */
const TAKES = {
  correct: [
    'fixture',
    'team',
    'season',
    'external-id',
    'to',
    'from-person',
    'provider',
    'by',
    'reason',
  ],
  drop: ['fixture', 'team', 'season', 'external-id', 'from-person', 'provider', 'by', 'reason'],
  add: ['fixture', 'team', 'person', 'role', 'shirt', 'position', 'provider', 'by', 'reason'],
  'add-person': ['name', 'by', 'reason'],
  release: ['override', 'by', 'reason'],
  list: ['fixture', 'team'],
  'dedupe-stats': ['fixture', 'by', 'reason'],
};

export const USAGE = `Usage:
  lineup-fix.mjs --correct (--fixture <uuid> | --season <uuid>) --team <uuid> --external-id <id> --to <person uuid> [--from-person <uuid>] --by <admin e-mail> --reason "<source>" [--dry-run]
  lineup-fix.mjs --drop (--fixture <uuid> | --season <uuid>) --team <uuid> --external-id <id> [--from-person <uuid>] --by <admin e-mail> --reason "<source>" [--dry-run]
  lineup-fix.mjs --add --fixture <uuid> --team <uuid> --person <uuid> --role starter|bench [--shirt N] [--position ...] --by <admin e-mail> --reason "<source>" [--dry-run]
  lineup-fix.mjs --add-person --name "<name>" --by <admin e-mail> --reason "<source>" [--dry-run]
  lineup-fix.mjs --release --override <uuid> --by <admin e-mail> --reason "<why>" [--dry-run]
  lineup-fix.mjs --list [--fixture <uuid> | --team <uuid>]
  lineup-fix.mjs --dedupe-stats --fixture <uuid>[,<uuid>...] --by <admin e-mail> --reason "<source>" [--dry-run]
  (--provider defaults to api_football)`;

/** The command in these arguments, or the reason there is none. Pure. */
export function parseLineupFixArgs(argv) {
  const verbs = [];
  const flags = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) return { error: `Unexpected argument: ${arg}` };
    const key = arg.slice(2);
    if (VERBS.includes(key)) {
      verbs.push(key);
    } else if (key === 'dry-run') {
      flags.set(key, true);
    } else if (VALUED.includes(key)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        return { error: `--${key} needs a value.` };
      }
      flags.set(key, value.trim());
      i += 1;
    } else {
      return { error: `Unknown option: --${key}` };
    }
  }
  if (verbs.length !== 1) return { error: `Name one of --${VERBS.join(', --')}.` };
  const verb = verbs[0];
  for (const key of flags.keys()) {
    if (key === 'dry-run' ? verb === 'list' : !TAKES[verb].includes(key)) {
      return { error: `--${verb} does not take --${key}.` };
    }
  }
  const get = (key) => {
    const value = flags.get(key);
    return typeof value === 'string' && value !== '' ? value : null;
  };
  const uuid = (key) => {
    const value = get(key)?.toLowerCase() ?? null;
    return value === null || UUID.test(value) ? { value } : { error: `--${key} must be a uuid.` };
  };
  const ids = {};
  let fixtures = null;
  if (verb === 'dedupe-stats') {
    // A list of matches, comma separated.
    const text = get('fixture');
    if (text === null) return { error: '--dedupe-stats needs --fixture <uuid>[,<uuid>...].' };
    fixtures = [
      ...new Set(
        text
          .split(',')
          .map((part) => part.trim().toLowerCase())
          .filter((part) => part !== ''),
      ),
    ];
    if (fixtures.length === 0 || fixtures.some((id) => !UUID.test(id))) {
      return { error: '--fixture must be a uuid, or uuids separated by commas.' };
    }
  }
  for (const key of [
    verb === 'dedupe-stats' ? null : 'fixture',
    'team',
    'season',
    'to',
    'person',
    'override',
    'from-person',
  ]) {
    if (key === null) continue;
    const parsed = uuid(key);
    if (parsed.error !== undefined) return { error: parsed.error };
    ids[key] = parsed.value;
  }

  if (verb === 'list') {
    if (ids.fixture !== null && ids.team !== null) {
      return { error: '--list takes --fixture or --team, not both.' };
    }
    return { verb, fixture: ids.fixture, team: ids.team };
  }

  const reason = get('reason');
  const by = get('by');
  if (reason === null) return { error: '--reason is required: it is kept in the audit log.' };
  if (by === null) return { error: '--by is required: an active administrator’s e-mail.' };
  const common = { verb, by, reason, dryRun: flags.get('dry-run') === true };

  if (verb === 'add-person') {
    const name = get('name');
    if (name === null) return { error: '--add-person needs --name.' };
    return { ...common, name };
  }
  if (verb === 'release') {
    if (ids.override === null) return { error: '--release needs --override <uuid>.' };
    return { ...common, override: ids.override };
  }
  if (verb === 'dedupe-stats') return { ...common, fixtures };

  const provider = get('provider') ?? 'api_football';
  if (!PROVIDERS.includes(provider)) {
    return { error: `--provider must be one of ${PROVIDERS.join(', ')}.` };
  }
  if (ids.team === null) return { error: `--${verb} needs --team <uuid>.` };

  if (verb === 'add') {
    if (ids.fixture === null)
      return { error: '--add needs --fixture <uuid>: an add is one match’s.' };
    if (ids.person === null) return { error: '--add needs --person <uuid>.' };
    const role = get('role');
    if (role === null || !ROLES.includes(role))
      return { error: '--role must be starter or bench.' };
    const shirtText = get('shirt');
    const shirt = shirtText === null ? null : Number(shirtText);
    if (shirt !== null && !(Number.isInteger(shirt) && shirt >= 1 && shirt <= 99)) {
      return { error: '--shirt must be a whole number from 1 to 99.' };
    }
    const position = get('position');
    if (position !== null && !POSITIONS.includes(position)) {
      return { error: `--position must be one of ${POSITIONS.join(', ')}.` };
    }
    return {
      ...common,
      provider,
      fixture: ids.fixture,
      team: ids.team,
      person: ids.person,
      role,
      shirt,
      position,
    };
  }

  // --correct and --drop: one match, or a club in a season.
  if ((ids.fixture === null) === (ids.season === null)) {
    return {
      error: `--${verb} takes --fixture (one match) or --season (every match of the club in it).`,
    };
  }
  const externalId = get('external-id');
  if (externalId === null) return { error: `--${verb} needs --external-id <the provider's id>.` };
  if (verb === 'correct' && ids.to === null)
    return { error: '--correct needs --to <person uuid>.' };
  if (verb === 'correct' && ids['from-person'] !== null && ids['from-person'] === ids.to) {
    return { error: '--from-person and --to name the same person.' };
  }
  return {
    ...common,
    provider,
    team: ids.team,
    fixture: ids.fixture,
    season: ids.season,
    externalId,
    fromPerson: ids['from-person'],
    ...(verb === 'correct' ? { to: ids.to } : {}),
  };
}

/** The active administrator `--by` names, or null. */
async function administrator(client, by) {
  const { rows } = await client.query(
    `SELECT a.id
       FROM user_account a
      WHERE lower(a.email) = lower($1) AND a.status = 'active'
        AND EXISTS (SELECT 1 FROM user_role r WHERE r.user_id = a.id AND r.role = ANY($2::text[]))`,
    [by, FIXER_ROLES],
  );
  return rows[0]?.id ?? null;
}

async function audit(client, actor, action, targetType, targetId, reason, previous, next) {
  await client.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      actor,
      action,
      targetType,
      targetId,
      reason,
      previous === null ? null : JSON.stringify(previous),
      next === null ? null : JSON.stringify(next),
    ],
  );
}

/**
 * The `lineup_write` lock of each match, in one order: the lock ingestion
 * holds while it writes a line-up, its incidents or its statistics (T-2189).
 */
async function lockFixtures(client, fixtureIds) {
  for (const fixture of [...new Set(fixtureIds)].sort()) {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext('lineup_write'), hashtext($1::text))`,
      [fixture],
    );
  }
}

/** One row the command moved, as it was, so a release can move it back. */
async function record(client, ruleId, table, action, row) {
  await client.query(
    `INSERT INTO lineup_override_moved (override_id, table_name, action, row) VALUES ($1, $2, $3, $4)`,
    [ruleId, table, action, JSON.stringify(row)],
  );
}

/** A person that exists and is no tombstone, or the refusal. */
async function livePerson(client, personId) {
  const { rows } = await client.query(
    `SELECT p.id, p.full_name, person_merged_into(p.id) AS merged_into
       FROM person p WHERE p.id = $1`,
    [personId],
  );
  const row = rows[0];
  if (row === undefined) return { refused: `No person ${personId}.` };
  if (row.merged_into !== null) {
    return { refused: `Person ${personId} is merged into ${row.merged_into}; name that one.` };
  }
  return { person: row };
}

/**
 * The sides a rule covers, each match's line-up lock held first and then the
 * rows locked: the club's participant in one match, or in every match of the
 * season. Each with its fixture, its kick-off and the other side.
 */
async function sidesOf(client, options) {
  const scope = options.fixture !== null ? 'p.fixture_id = $2' : 'f.season_id = $2';
  const values = [options.team, options.fixture ?? options.season];
  const { rows: fixtures } = await client.query(
    `SELECT DISTINCT p.fixture_id FROM fixture_participant p JOIN fixture f ON f.id = p.fixture_id
      WHERE p.team_id = $1 AND ${scope}`,
    values,
  );
  await lockFixtures(
    client,
    fixtures.map((row) => row.fixture_id),
  );
  const { rows } = await client.query(
    `SELECT p.id, p.fixture_id, p.side, f.kickoff_at, f.season_id,
            (SELECT o.id FROM fixture_participant o
              WHERE o.fixture_id = p.fixture_id AND o.id <> p.id) AS other_id
       FROM fixture_participant p
       JOIN fixture f ON f.id = p.fixture_id
      WHERE p.team_id = $1 AND ${scope}
      ORDER BY f.kickoff_at, p.fixture_id
        FOR UPDATE OF p`,
    values,
  );
  return rows;
}

/** The person our mapping gives the provider id, or null. */
async function mappedPerson(client, provider, externalId) {
  const { rows } = await client.query(
    `SELECT internal_id FROM provider_mapping
      WHERE provider = $1 AND entity_type = 'person' AND external_id = $2`,
    [provider, externalId],
  );
  return rows[0]?.internal_id ?? null;
}

/** An active rule already naming this id in this scope, or null. */
async function activeRule(client, options) {
  const { rows } = await client.query(
    options.fixture !== null
      ? `SELECT o.id FROM lineup_override o
           JOIN fixture_participant p ON p.id = o.participant_id
          WHERE p.fixture_id = $1 AND p.team_id = $2 AND o.provider = $3
            AND o.external_id = $4 AND o.released_at IS NULL`
      : `SELECT o.id FROM lineup_override o
          WHERE o.season_id = $1 AND o.team_id = $2 AND o.provider = $3
            AND o.external_id = $4 AND o.released_at IS NULL`,
    [options.fixture ?? options.season, options.team, options.provider, options.externalId],
  );
  return rows[0]?.id ?? null;
}

/**
 * The side whose player an own goal's scorer is (T-2192, T-2194): the same
 * rule as ingestion's `ownGoalRuleSide`
 * (`apps/api/src/modules/ingestion/internal/lineup-override.ts`), kept
 * identical; this plain script cannot import it. The contract files an own
 * goal under the side credited, so its scorer is the other side's player;
 * only a scorer found in the filed side's line-up and not in the other's says
 * the feed filed it under the scorer. `listed.filed` / `listed.other`: the
 * person is in the filed / the other side's line-up. Pure.
 */
export function ownGoalScorerSide(filed, listed) {
  const other = filed === 'home' ? 'away' : 'home';
  return listed.filed && !listed.other ? filed : other;
}

/**
 * How the other side reads a ruled id, as ingestion's `ownGoalSide` does: its
 * own active rule for the id (a match rule before a club-season one; a
 * `drop` reads nobody, `null`), else `fallback`, the person the stored row
 * names. The rule's person is followed through a merge (D-446).
 */
async function otherSideReading(client, participantId, provider, externalId, fallback) {
  if (participantId === null || externalId === null) return fallback;
  const { rows } = await client.query(
    `SELECT o.kind, COALESCE(person_merged_into(o.person_id), o.person_id) AS person_id
       FROM fixture_participant p
       JOIN fixture f ON f.id = p.fixture_id
       JOIN lineup_override o
         ON o.participant_id = p.id
         OR (o.participant_id IS NULL AND o.team_id = p.team_id AND o.season_id = f.season_id)
      WHERE p.id = $1 AND o.provider = $2 AND o.external_id = $3
        AND o.kind IN ('person', 'drop') AND o.released_at IS NULL
      ORDER BY (o.participant_id IS NULL), o.created_at
      LIMIT 1`,
    [participantId, provider, externalId],
  );
  if (rows.length === 0) return fallback;
  return rows[0].kind === 'drop' ? null : rows[0].person_id;
}

/**
 * The incidents a side's rule covers for a person, each with the columns
 * that name him there: an incident filed under the side, as player or
 * related player, except an own goal whose scorer is the other side's
 * player; and an own goal filed under the other side whose scorer is this
 * side's (`ownGoalScorerSide`, read from the line-ups as they stand: this
 * side reads the id as `personId`, the other side as its own rule, else the
 * same person, `otherSideReading`). The related player keeps the filed
 * side's rule, as ingestion reads it. `ruled` is the rule's provider and id.
 */
async function incidentsOf(client, side, personId, ruled) {
  const both = [side.id, side.other_id].filter((id) => id !== null);
  const otherReads = await otherSideReading(
    client,
    side.other_id,
    ruled.provider,
    ruled.externalId,
    personId,
  );
  const listedOn = async (participantId, person) => {
    if (participantId === null || person === null) return false;
    const { rowCount } = await client.query(
      `SELECT 1 FROM lineup WHERE participant_id = $1 AND person_id = $2`,
      [participantId, person],
    );
    return (rowCount ?? 0) > 0;
  };
  const inLineup = new Set();
  if (await listedOn(side.id, personId)) inLineup.add(side.id);
  if (await listedOn(side.other_id, otherReads)) inLineup.add(side.other_id);
  const { rows } = await client.query(
    `SELECT id, participant_id, sequence, kind, minute, person_id, related_person_id FROM incident
      WHERE participant_id = ANY($1::uuid[]) AND (person_id = $2 OR related_person_id = $2)
      ORDER BY sequence`,
    [both, personId],
  );
  const covered = [];
  for (const row of rows) {
    const filedHere = row.participant_id === side.id;
    const columns = [];
    if (row.person_id === personId) {
      let scorerHere = filedHere;
      if (row.kind === 'own_goal') {
        const filedSide = filedHere ? side.side : side.side === 'home' ? 'away' : 'home';
        const otherId = filedHere ? side.other_id : side.id;
        scorerHere =
          ownGoalScorerSide(filedSide, {
            filed: inLineup.has(row.participant_id),
            other: inLineup.has(otherId),
          }) === side.side;
      }
      if (scorerHere) columns.push('person_id');
    }
    if (filedHere && row.related_person_id === personId) columns.push('related_person_id');
    if (columns.length > 0) covered.push({ ...row, columns });
  }
  return covered;
}

/** What one side holds of a person (or of an unidentified place), for the audit row. */
async function heldOnSide(client, side, personId, provider, externalId) {
  const participantId = side.id;
  const of = async (sql) =>
    personId === null ? [] : (await client.query(sql, [participantId, personId])).rows;
  const lineup = await of(
    `SELECT id, role, shirt_number, position, is_captain, grid_row, grid_col
       FROM lineup WHERE participant_id = $1 AND person_id = $2`,
  );
  const stats = await of(
    `SELECT id, metric, value FROM fixture_player_stat
      WHERE participant_id = $1 AND person_id = $2 ORDER BY metric`,
  );
  const incidents =
    personId === null ? [] : await incidentsOf(client, side, personId, { provider, externalId });
  const unidentified = (
    await client.query(
      `SELECT name, role, shirt_number, position FROM lineup_unidentified
        WHERE participant_id = $1 AND provider = $2 AND external_id = $3`,
      [participantId, provider, externalId],
    )
  ).rows;
  return { lineup, stats, incidents, unidentified };
}

const nothingHeld = (held) =>
  held.lineup.length === 0 &&
  held.stats.length === 0 &&
  held.incidents.length === 0 &&
  held.unidentified.length === 0;

async function writeRule(client, actor, options, fields, say) {
  const { rows } = await client.query(
    `INSERT INTO lineup_override
       (provider, kind, participant_id, team_id, season_id, external_id, person_id,
        role, shirt_number, position, reason, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id, provider, kind, participant_id, team_id, season_id, external_id, person_id,
               role, shirt_number, position`,
    [
      options.provider,
      fields.kind,
      fields.participantId ?? null,
      fields.teamId ?? null,
      fields.seasonId ?? null,
      fields.externalId ?? null,
      fields.personId ?? null,
      fields.role ?? null,
      fields.shirt ?? null,
      fields.position ?? null,
      options.reason,
      actor,
    ],
  );
  const rule = rows[0];
  await audit(
    client,
    actor,
    'lineup.override_set',
    'lineup_override',
    rule.id,
    options.reason,
    null,
    rule,
  );
  say(`  rule ${rule.id}: ${describeRule(rule)}`);
  return rule;
}

function describeRule(rule) {
  const scope =
    rule.participant_id !== null
      ? `side ${rule.participant_id}`
      : `club ${rule.team_id} in season ${rule.season_id}`;
  if (rule.kind === 'add') return `add ${rule.person_id} (${rule.role}) on ${scope}`;
  if (rule.kind === 'drop') return `${rule.provider} id ${rule.external_id} is nobody on ${scope}`;
  return `${rule.provider} id ${rule.external_id} is ${rule.person_id} on ${scope}`;
}

/** The common opening of --correct and --drop: who is wrong, and on which sides. */
async function prepare(client, options) {
  if ((await activeRule(client, options)) !== null) {
    return {
      refused: `An active rule already names ${options.provider} id ${options.externalId} here; release it first (--list shows it).`,
    };
  }
  const { rows: team } = await client.query(`SELECT id FROM team WHERE id = $1`, [options.team]);
  if (team.length === 0) return { refused: `No team ${options.team}.` };
  if (options.season !== null) {
    const { rows } = await client.query(`SELECT id FROM season WHERE id = $1`, [options.season]);
    if (rows.length === 0) return { refused: `No season ${options.season}.` };
  }
  let wrong;
  if ((options.fromPerson ?? null) !== null) {
    const from = await livePerson(client, options.fromPerson);
    if (from.refused !== undefined) return from;
    wrong = options.fromPerson;
  } else {
    wrong = await mappedPerson(client, options.provider, options.externalId);
  }
  const sides = await sidesOf(client, options);
  if (options.fixture !== null && sides.length === 0) {
    return { refused: `Team ${options.team} does not play in fixture ${options.fixture}.` };
  }
  return { sides, wrong };
}

async function correct(client, actor, options, say) {
  const right = await livePerson(client, options.to);
  if (right.refused !== undefined) return right;
  const prepared = await prepare(client, options);
  if (prepared.refused !== undefined) return prepared;
  const { sides, wrong } = prepared;
  if (wrong === options.to) {
    return {
      refused: `${options.provider} id ${options.externalId} is already mapped to ${options.to}: nothing to correct (or pass --from-person).`,
    };
  }

  // Every refusal first, so a club-season command moves all or nothing.
  const plans = [];
  for (const side of sides) {
    const held = await heldOnSide(client, side, wrong, options.provider, options.externalId);
    if (nothingHeld(held)) continue;
    const { rows: clash } = await client.query(
      `SELECT (SELECT count(*)::int FROM lineup WHERE participant_id = $1 AND person_id = $3) AS lineup,
              (SELECT count(*)::int FROM fixture_player_stat
                WHERE participant_id = $1 AND person_id = $3) AS stats,
              (SELECT count(*)::int FROM lineup WHERE participant_id = $2 AND person_id = $3) AS other`,
      [side.id, side.other_id, options.to],
    );
    if (clash[0].lineup > 0 || clash[0].stats > 0) {
      return {
        refused: `${right.person.full_name} (${options.to}) already has a line-up row or statistics on this side of fixture ${side.fixture_id}: two rows for one person need a judgement.`,
      };
    }
    if (clash[0].other > 0) {
      return {
        refused: `${right.person.full_name} (${options.to}) is in the other side's line-up of fixture ${side.fixture_id}.`,
      };
    }
    if (held.lineup.length === 0 && held.unidentified.length > 0) {
      const place = held.unidentified[0];
      if (place.shirt_number !== null) {
        const { rows } = await client.query(
          `SELECT 1 FROM lineup WHERE participant_id = $1 AND shirt_number = $2`,
          [side.id, place.shirt_number],
        );
        if (rows.length > 0) {
          return {
            refused: `Shirt ${place.shirt_number} is held on this side of fixture ${side.fixture_id}; the unidentified place cannot take it.`,
          };
        }
      }
    }
    plans.push({ side, held });
  }

  const rule = await writeRule(
    client,
    actor,
    options,
    options.fixture !== null
      ? {
          kind: 'person',
          participantId: sides[0].id,
          externalId: options.externalId,
          personId: options.to,
        }
      : {
          kind: 'person',
          teamId: options.team,
          seasonId: options.season,
          externalId: options.externalId,
          personId: options.to,
        },
    say,
  );

  let moved = 0;
  for (const { side, held } of plans) {
    if (wrong !== null) {
      moved += await repoint(client, rule.id, side.id, wrong, options.to, held.incidents);
    }
    // An id nobody has mapped: its unidentified place becomes R's row.
    if (held.lineup.length === 0 && held.unidentified.length > 0) {
      const place = held.unidentified[0];
      const { rows: inserted } = await client.query(
        `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [side.id, options.to, place.role, place.shirt_number, place.position],
      );
      await record(client, rule.id, 'lineup', 'inserted', {
        id: inserted[0].id,
        participant_id: side.id,
        person_id: options.to,
      });
      moved += 1 + (await removeUnidentified(client, rule.id, side.id, options));
    }
    await audit(
      client,
      actor,
      'lineup.person_corrected',
      'fixture',
      side.fixture_id,
      options.reason,
      {
        participant_id: side.id,
        team_id: options.team,
        provider: options.provider,
        external_id: options.externalId,
        person_id: wrong,
        ...held,
      },
      { participant_id: side.id, person_id: options.to, override_id: rule.id },
    );
    say(
      `  fixture ${side.fixture_id} (${side.side}): ${held.lineup.length} line-up row(s), ` +
        `${held.stats.length} statistic(s), ${held.incidents.length} incident(s)` +
        `${held.unidentified.length > 0 ? ', the unidentified place' : ''} ${wrong ?? 'unmapped'} -> ${options.to}`,
    );
  }

  if (options.season !== null && wrong !== null) {
    moved += await moveSquadRow(client, actor, rule.id, options, wrong, options.to, say);
  }
  return { rule: rule.id, matches: plans.length, moved, wrong };
}

/**
 * W's line-up row, statistics and the incidents the side's rule covers
 * (`incidentsOf`, read before the line-up row moved) re-pointed to R, each
 * recorded under the incident's own side, so a release moves it back exactly.
 */
async function repoint(client, ruleId, participantId, from, to, incidents) {
  let moved = 0;
  const { rows: lineup } = await client.query(
    `UPDATE lineup SET person_id = $3 WHERE participant_id = $1 AND person_id = $2 RETURNING id`,
    [participantId, from, to],
  );
  for (const row of lineup) {
    await record(client, ruleId, 'lineup', 'repointed', {
      id: row.id,
      participant_id: participantId,
      from,
      to,
    });
  }
  const { rows: stats } = await client.query(
    `UPDATE fixture_player_stat SET person_id = $3
      WHERE participant_id = $1 AND person_id = $2 RETURNING id`,
    [participantId, from, to],
  );
  for (const row of stats) {
    await record(client, ruleId, 'fixture_player_stat', 'repointed', {
      id: row.id,
      participant_id: participantId,
      from,
      to,
    });
  }
  moved += lineup.length + stats.length;
  for (const incident of incidents) {
    for (const column of incident.columns) {
      const { rows } = await client.query(
        `UPDATE incident SET ${column} = $3 WHERE id = $1 AND ${column} = $2 RETURNING id`,
        [incident.id, from, to],
      );
      for (const row of rows) {
        await record(client, ruleId, 'incident', 'repointed', {
          id: row.id,
          participant_id: incident.participant_id,
          column,
          from,
          to,
        });
      }
      moved += rows.length;
    }
  }
  return moved;
}

async function removeUnidentified(client, ruleId, participantId, options) {
  const { rows } = await client.query(
    `DELETE FROM lineup_unidentified u
      WHERE participant_id = $1 AND provider = $2 AND external_id = $3
      RETURNING to_jsonb(u.*) AS row`,
    [participantId, options.provider, options.externalId],
  );
  for (const { row } of rows) await record(client, ruleId, 'lineup_unidentified', 'removed', row);
  return rows.length;
}

/** W's squad row of the club: to R, or gone when R is listed already (or for a drop). */
async function moveSquadRow(client, actor, ruleId, options, wrong, right, say) {
  const { rows } = await client.query(
    `SELECT to_jsonb(m.*) AS row FROM team_squad_member m WHERE team_id = $1 AND person_id = $2`,
    [options.team, wrong],
  );
  if (rows.length === 0) return 0;
  const before = rows[0].row;
  const listed =
    right !== null &&
    (
      await client.query(`SELECT 1 FROM team_squad_member WHERE team_id = $1 AND person_id = $2`, [
        options.team,
        right,
      ])
    ).rows.length > 0;
  if (right === null || listed) {
    await client.query(`DELETE FROM team_squad_member WHERE team_id = $1 AND person_id = $2`, [
      options.team,
      wrong,
    ]);
    await record(client, ruleId, 'team_squad_member', 'removed', before);
  } else {
    await client.query(
      `UPDATE team_squad_member SET person_id = $3 WHERE team_id = $1 AND person_id = $2`,
      [options.team, wrong, right],
    );
    await record(client, ruleId, 'team_squad_member', 'repointed', {
      team_id: options.team,
      from: wrong,
      to: right,
    });
  }
  const removed = right === null || listed;
  await audit(
    client,
    actor,
    removed ? 'lineup.squad_removed' : 'lineup.squad_corrected',
    'team',
    options.team,
    options.reason,
    before,
    removed ? null : { ...before, person_id: right },
  );
  say(`  squad row of ${wrong} at this club ${removed ? 'removed' : `moved to ${right}`}`);
  return 1;
}

async function drop(client, actor, options, say) {
  const prepared = await prepare(client, options);
  if (prepared.refused !== undefined) return prepared;
  const { sides, wrong } = prepared;

  const plans = [];
  for (const side of sides) {
    const held = await heldOnSide(client, side, wrong, options.provider, options.externalId);
    if (nothingHeld(held)) continue;
    if (held.incidents.length > 0) {
      return {
        refused: `${held.incidents.length} incident(s) of fixture ${side.fixture_id} name ${wrong} as this side's player (an own goal by its scorer's side): correct the incident's person first; a goal is not removed with a phantom place.`,
      };
    }
    plans.push({ side, held });
  }
  const rule = await writeRule(
    client,
    actor,
    options,
    options.fixture !== null
      ? { kind: 'drop', participantId: sides[0].id, externalId: options.externalId }
      : {
          kind: 'drop',
          teamId: options.team,
          seasonId: options.season,
          externalId: options.externalId,
        },
    say,
  );
  let moved = 0;
  for (const { side, held } of plans) {
    if (wrong !== null) {
      for (const table of ['lineup', 'fixture_player_stat']) {
        const { rows } = await client.query(
          `DELETE FROM ${table} t WHERE participant_id = $1 AND person_id = $2
           RETURNING to_jsonb(t.*) AS row`,
          [side.id, wrong],
        );
        for (const { row } of rows) await record(client, rule.id, table, 'removed', row);
        moved += rows.length;
      }
    }
    moved += await removeUnidentified(client, rule.id, side.id, options);
    await audit(
      client,
      actor,
      'lineup.removed',
      'fixture',
      side.fixture_id,
      options.reason,
      {
        participant_id: side.id,
        team_id: options.team,
        provider: options.provider,
        external_id: options.externalId,
        person_id: wrong,
        ...held,
      },
      { override_id: rule.id },
    );
    say(
      `  fixture ${side.fixture_id} (${side.side}): ${held.lineup.length} line-up row(s), ` +
        `${held.stats.length} statistic(s)${held.unidentified.length > 0 ? ', the unidentified place' : ''} of ${wrong ?? 'unmapped'} removed`,
    );
  }
  if (options.season !== null && wrong !== null) {
    moved += await moveSquadRow(client, actor, rule.id, options, wrong, null, say);
  }
  return { rule: rule.id, matches: plans.length, moved, wrong };
}

async function add(client, actor, options, say) {
  const added = await livePerson(client, options.person);
  if (added.refused !== undefined) return added;
  const sides = await sidesOf(client, { ...options, season: null });
  const side = sides[0];
  if (side === undefined) {
    return { refused: `Team ${options.team} does not play in fixture ${options.fixture}.` };
  }
  const { rows: on } = await client.query(
    `SELECT 1 FROM lineup WHERE participant_id = ANY($1::uuid[]) AND person_id = $2`,
    [[side.id, side.other_id].filter((id) => id !== null), options.person],
  );
  if (on.length > 0) {
    return {
      refused: `${added.person.full_name} (${options.person}) is already in this match's line-ups.`,
    };
  }
  if (options.shirt !== null) {
    const { rows } = await client.query(
      `SELECT person_id FROM lineup WHERE participant_id = $1 AND shirt_number = $2`,
      [side.id, options.shirt],
    );
    if (rows.length > 0) {
      return { refused: `Shirt ${options.shirt} is held on this side by ${rows[0].person_id}.` };
    }
  }
  const rule = await writeRule(
    client,
    actor,
    options,
    {
      kind: 'add',
      participantId: side.id,
      personId: options.person,
      role: options.role,
      shirt: options.shirt,
      position: options.position,
    },
    say,
  );
  const { rows: written } = await client.query(
    `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, participant_id, person_id, role, shirt_number, position`,
    [side.id, options.person, options.role, options.shirt, options.position],
  );
  await record(client, rule.id, 'lineup', 'inserted', {
    id: written[0].id,
    participant_id: side.id,
    person_id: options.person,
  });
  await audit(
    client,
    actor,
    'lineup.added',
    'fixture',
    options.fixture,
    options.reason,
    null,
    written[0],
  );
  say(`  ${added.person.full_name} added to the ${side.side} side as ${options.role}`);
  return { rule: rule.id, matches: 1, moved: 1 };
}

async function addPerson(client, actor, options, say) {
  const { rows } = await client.query(
    `INSERT INTO person (full_name) VALUES ($1) RETURNING id, full_name`,
    [options.name],
  );
  await audit(
    client,
    actor,
    'catalog.person_added',
    'person',
    rows[0].id,
    options.reason,
    null,
    rows[0],
  );
  say(
    `  person ${rows[0].id}: ${rows[0].full_name} (no provider id; its photo and profile are not supplied)`,
  );
  return { person: rows[0].id };
}

/**
 * Runs one statement under its own savepoint: `'conflict'` when a unique or
 * check constraint refuses it, so a release can name the row instead of
 * failing the transaction.
 */
async function attempt(client, sql, values) {
  await client.query('SAVEPOINT lineup_fix_row');
  try {
    const result = await client.query(sql, values);
    await client.query('RELEASE SAVEPOINT lineup_fix_row');
    return result;
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT lineup_fix_row');
    if (error?.code === '23505' || error?.code === '23514' || error?.code === '23503') {
      return 'conflict';
    }
    throw error;
  }
}

/** Moves one recorded row back. Returns `'restored'`, `'gone'` or `{ refused }`. */
async function undoMoved(client, moved) {
  const { table_name: table, action, row } = moved;
  if (action === 'removed') {
    const result = await attempt(
      client,
      `INSERT INTO ${table} SELECT * FROM jsonb_populate_record(NULL::${table}, $1::jsonb)`,
      [JSON.stringify(row)],
    );
    if (result === 'conflict') {
      return {
        refused: `A ${table} row removed by the rule cannot come back: a row written since holds its place (${JSON.stringify(row)}).`,
      };
    }
    return 'restored';
  }
  if (action === 'inserted') {
    const { rowCount } = await client.query(`DELETE FROM lineup WHERE id = $1 AND person_id = $2`, [
      row.id,
      row.person_id,
    ]);
    return rowCount === 0 ? 'gone' : 'restored';
  }
  // repointed
  if (table === 'team_squad_member') {
    const result = await attempt(
      client,
      `UPDATE team_squad_member SET person_id = $3 WHERE team_id = $1 AND person_id = $2`,
      [row.team_id, row.to, row.from],
    );
    if (result === 'conflict') {
      return { refused: `${row.from} is listed in the squad of ${row.team_id} again since.` };
    }
    return result.rowCount === 0 ? 'gone' : 'restored';
  }
  const column = table === 'incident' ? row.column : 'person_id';
  const { rows: now } = await client.query(
    `SELECT ${column} AS person FROM ${table} WHERE id = $1`,
    [row.id],
  );
  if (now.length === 0) return 'gone';
  if (now[0].person !== row.to) {
    return {
      refused: `${table} row ${row.id} names ${now[0].person} now, not ${row.to}: it was rewritten since; correct it by hand first.`,
    };
  }
  const result = await attempt(client, `UPDATE ${table} SET ${column} = $2 WHERE id = $1`, [
    row.id,
    row.from,
  ]);
  if (result === 'conflict') {
    return {
      refused: `${table} row ${row.id} cannot go back to ${row.from}: a row of ${row.from} written since holds its place on that side.`,
    };
  }
  return 'restored';
}

/**
 * The side an applied rule's rows are handed back on, and the incidents its
 * rule covers for the rule's person there (`incidentsOf`). Read before
 * anything is moved back (rev-2026-12-20-16): `undoMoved` returns the
 * corrected line-up row to W, after which the rule's person is in no
 * line-up and an own goal ingestion wrote with him under his own side would
 * read as the other side's.
 */
async function handBackPlan(client, participantId, rule) {
  const { rows: sides } = await client.query(
    `SELECT p.id, p.side,
            (SELECT o.id FROM fixture_participant o
              WHERE o.fixture_id = p.fixture_id AND o.id <> p.id) AS other_id
       FROM fixture_participant p WHERE p.id = $1`,
    [participantId],
  );
  if (sides.length === 0) return [];
  return incidentsOf(client, sides[0], rule.person_id, {
    provider: rule.provider,
    externalId: rule.external_id,
  });
}

/**
 * On a side ingestion applied a `person` rule on, the rule's person's rows
 * go back to W: line-up, statistics and the incidents the side's rule covers
 * (`incidents`, from `handBackPlan`, read before the release moved anything:
 * an own goal by its scorer's side, T-2194). `{ refused }` when W has a row
 * there that would collide.
 */
async function handBack(client, participantId, from, to, incidents) {
  const { rows: clash } = await client.query(
    `SELECT (SELECT count(*)::int FROM lineup WHERE participant_id = $1 AND person_id = $2) AS lineup,
            (SELECT count(*)::int FROM fixture_player_stat s
              WHERE s.participant_id = $1 AND s.person_id = $2
                AND EXISTS (SELECT 1 FROM fixture_player_stat r
                             WHERE r.participant_id = $1 AND r.person_id = $3
                               AND r.metric = s.metric)) AS stats`,
    [participantId, from, to],
  );
  const { rows: held } = await client.query(
    `SELECT count(*)::int AS n FROM lineup WHERE participant_id = $1 AND person_id = $2`,
    [participantId, to],
  );
  if (held[0].n > 0 && clash[0].lineup > 0) {
    return { refused: `${from} has a line-up row on side ${participantId} beside ${to}'s.` };
  }
  if (clash[0].stats > 0) {
    return {
      refused: `${from} has statistics on side ${participantId} that ${to}'s would collide with.`,
    };
  }
  // Each incident by id, and only while it still names the rule's person (a
  // recorded one `undoMoved` already returned is left as it is).
  let moved = 0;
  for (const incident of incidents) {
    for (const column of incident.columns) {
      const { rowCount } = await client.query(
        `UPDATE incident SET ${column} = $3 WHERE id = $1 AND ${column} = $2`,
        [incident.id, to, from],
      );
      moved += rowCount ?? 0;
    }
  }
  for (const table of ['lineup', 'fixture_player_stat']) {
    const { rowCount } = await client.query(
      `UPDATE ${table} SET person_id = $3 WHERE participant_id = $1 AND person_id = $2`,
      [participantId, to, from],
    );
    moved += rowCount ?? 0;
  }
  return { moved };
}

async function release(client, actor, options, say) {
  // The matches of the rule's scope first (rev-2026-12-20-09): their line-up
  // locks in fixture-id order, before any row is locked or read, as every
  // other verb and ingestion take them. Ingestion inserts into
  // `lineup_override_applied` only under such a lock, so what is read below
  // is complete, and no ingestion write holding a lock waits on this rule.
  const { rows: scope } = await client.query(
    `SELECT f.id AS fixture_id
       FROM lineup_override o
       JOIN fixture_participant p
         ON p.id = o.participant_id
         OR (o.participant_id IS NULL AND p.team_id = o.team_id)
       JOIN fixture f ON f.id = p.fixture_id
      WHERE o.id = $1 AND (o.participant_id IS NOT NULL OR f.season_id = o.season_id)`,
    [options.override],
  );
  await lockFixtures(
    client,
    scope.map((row) => row.fixture_id),
  );
  // NO KEY UPDATE: the release columns are no key, so ingestion's foreign
  // key checks (KEY SHARE) on this rule are never blocked by it.
  const { rows } = await client.query(
    `SELECT o.*, f.kickoff_at
       FROM lineup_override o
       LEFT JOIN fixture_participant p ON p.id = o.participant_id
       LEFT JOIN fixture f ON f.id = p.fixture_id
      WHERE o.id = $1
        FOR NO KEY UPDATE OF o`,
    [options.override],
  );
  const rule = rows[0];
  if (rule === undefined) return { refused: `No line-up rule ${options.override}.` };
  if (rule.released_at !== null) {
    return {
      refused: `Rule ${options.override} was released on ${rule.released_at.toISOString()}.`,
    };
  }
  const { rows: moved } = await client.query(
    `SELECT id, table_name, action, row FROM lineup_override_moved
      WHERE override_id = $1 ORDER BY id DESC`,
    [options.override],
  );
  const { rows: applied } = await client.query(
    `SELECT participant_id FROM lineup_override_applied WHERE override_id = $1`,
    [options.override],
  );
  const participants = [
    ...moved.map((m) => m.row.participant_id).filter((id) => id !== undefined),
    ...applied.map((a) => a.participant_id),
  ];
  const { rows: fixtures } = await client.query(
    `SELECT id, fixture_id FROM fixture_participant WHERE id = ANY($1::uuid[])`,
    [participants],
  );
  // A side outside the scope now (its club merged away since, D-483) is
  // locked too; none is, unless a merge moved it.
  const locked = new Set(scope.map((row) => row.fixture_id));
  await lockFixtures(
    client,
    fixtures.map((row) => row.fixture_id).filter((id) => !locked.has(id)),
  );
  const fixtureOf = new Map(fixtures.map((row) => [row.id, row.fixture_id]));

  // The incidents to hand back on each applied side, read before anything
  // moves back (rev-2026-12-20-16).
  const plans = new Map();
  if (rule.kind === 'person') {
    for (const { participant_id: participantId } of applied) {
      plans.set(participantId, await handBackPlan(client, participantId, rule));
    }
  }

  // What the command moved, back exactly, newest first.
  const restored = new Map();
  const gone = [];
  const note = (participantId, entry) => {
    const key = fixtureOf.get(participantId) ?? null;
    if (!restored.has(key)) restored.set(key, []);
    restored.get(key).push(entry);
  };
  for (const entry of moved) {
    const outcome = await undoMoved(client, entry);
    if (typeof outcome === 'object') return outcome;
    if (outcome === 'gone') gone.push({ table: entry.table_name, row: entry.row });
    else
      note(entry.row.participant_id ?? null, {
        table: entry.table_name,
        action: entry.action,
        row: entry.row,
      });
  }

  // The sides ingestion applied a `person` rule on: its person's rows go back to W.
  let handedBack = 0;
  const unmapped = [];
  if (rule.kind === 'person' && applied.length > 0) {
    const repointed = moved.find((m) => m.action === 'repointed' && m.row.from !== undefined);
    const wrong =
      repointed?.row.from ?? (await mappedPerson(client, rule.provider, rule.external_id));
    for (const { participant_id: participantId } of applied) {
      if (wrong === null) {
        unmapped.push(participantId);
        continue;
      }
      const outcome = await handBack(
        client,
        participantId,
        wrong,
        rule.person_id,
        plans.get(participantId) ?? [],
      );
      if (outcome.refused !== undefined) return outcome;
      handedBack += outcome.moved;
      if (outcome.moved > 0)
        note(participantId, { handed_back: outcome.moved, from: rule.person_id, to: wrong });
    }
  }

  const { rows: released } = await client.query(
    `UPDATE lineup_override
        SET released_at = now(), released_by = $2, release_reason = $3
      WHERE id = $1
      RETURNING released_at, released_by, release_reason`,
    [options.override, actor, options.reason],
  );
  const { kickoff_at: kickoff, ...previous } = rule;
  const count = [...restored.values()].reduce((n, list) => n + list.length, 0);
  for (const [fixture, entries] of restored) {
    if (fixture === null) continue;
    await audit(
      client,
      actor,
      'lineup.restored',
      'fixture',
      fixture,
      options.reason,
      {
        override_id: options.override,
        rows: entries,
      },
      null,
    );
  }
  await audit(
    client,
    actor,
    'lineup.override_released',
    'lineup_override',
    options.override,
    options.reason,
    previous,
    { ...released[0], restored: count, handed_back: handedBack, gone, unmapped },
  );
  say(`  rule ${options.override} released: ${describeRule(rule)}`);
  const rowsBack = moved.length - gone.length + handedBack;
  say(
    rowsBack === 0
      ? '  No row was moved back.'
      : `  ${moved.length - gone.length} recorded row(s) moved back, ${handedBack} row(s) on sides ingestion applied the rule on handed back.`,
  );
  if (gone.length > 0)
    say(`  ${gone.length} recorded row(s) are no longer there; nothing to move back for them.`);
  if (unmapped.length > 0) {
    say(
      `  The id is mapped to nobody: ${unmapped.length} side(s) keep ${rule.person_id}'s rows until their next ask.`,
    );
  }
  let window = null;
  if (kickoff instanceof Date) {
    window =
      Date.now() - kickoff.getTime() <= WINDOW_DAYS * 24 * 60 * 60 * 1000
        ? 'The match is inside the 14-day window: its next ask writes the feed’s version.'
        : 'The match is past the 14-day window: the rows stay as moved back until it is re-asked (D-110).';
  }
  return { released: options.override, moved: rowsBack, note: window };
}

/**
 * T-2193: a person's statistics stored on both sides of a match (before
 * T-2192, rev-2026-12-20-13) end on the side whose line-up holds him. Before
 * T-2192 a repeat, in-play polls included, updated only the side it was
 * filed under, so the other side's number may be the newer one: per metric
 * the newer value (`updated_at`; a tie keeps the line-up side's) is the one
 * kept, written into the line-up side's row; a metric only the other side
 * holds moves to the line-up side; every other row there is removed. Each
 * match's line-up lock first, in fixture-id order; every refusal before
 * anything changes; one audit row per match that changed, with every row as
 * it was; one `fixture_change` notification per such match, as the row
 * triggers raise for a line-up (`fixture_player_stat` has none).
 */
async function dedupeStats(client, actor, options, say) {
  await lockFixtures(client, options.fixtures);
  const plans = [];
  for (const fixture of [...options.fixtures].sort()) {
    // KEY SHARE: the sides must not go away; their own columns are not ours.
    const { rows: sides } = await client.query(
      `SELECT id, side, team_id FROM fixture_participant WHERE fixture_id = $1
        ORDER BY side FOR KEY SHARE`,
      [fixture],
    );
    if (sides.length === 0) return { refused: `No fixture ${fixture}, or it has no sides.` };
    if (sides.length !== 2) {
      return { refused: `Fixture ${fixture} has ${sides.length} side(s), not two.` };
    }
    const [a, b] = sides;
    const { rows: persons } = await client.query(
      `SELECT s.person_id,
              EXISTS (SELECT 1 FROM lineup l WHERE l.participant_id = $1 AND l.person_id = s.person_id) AS in_a,
              EXISTS (SELECT 1 FROM lineup l WHERE l.participant_id = $2 AND l.person_id = s.person_id) AS in_b
         FROM fixture_player_stat s
        WHERE s.participant_id IN ($1, $2)
        GROUP BY s.person_id
       HAVING count(DISTINCT s.participant_id) = 2
        ORDER BY s.person_id`,
      [a.id, b.id],
    );
    plans.push({ fixture, a, b, persons });
  }

  const total = { removed: 0, updated: 0, moved: 0, persons: 0, left: 0, matches: 0 };
  for (const { fixture, a, b, persons } of plans) {
    const repaired = [];
    const left = [];
    const counts = { removed: 0, updated: 0, moved: 0 };
    for (const person of persons) {
      if (person.in_a === person.in_b) {
        const why = person.in_a ? 'in both line-ups' : 'in neither line-up';
        left.push({ person_id: person.person_id, why });
        say(`  fixture ${fixture}: ${person.person_id} left on both sides (${why})`);
        continue;
      }
      const [kept, other] = person.in_a ? [a, b] : [b, a];
      const { rows } = await client.query(
        `SELECT participant_id, to_jsonb(t.*) AS row FROM fixture_player_stat t
          WHERE participant_id IN ($1, $2) AND person_id = $3
          ORDER BY metric FOR UPDATE`,
        [kept.id, other.id, person.person_id],
      );
      const keptRows = new Map(
        rows.filter((r) => r.participant_id === kept.id).map((r) => [r.row.metric, r.row]),
      );
      const entry = {
        person_id: person.person_id,
        kept_participant_id: kept.id,
        removed_participant_id: other.id,
        // Each as it was before the repair.
        updated: [],
        moved: [],
        removed: [],
      };
      for (const { row } of rows.filter((r) => r.participant_id === other.id)) {
        const mine = keptRows.get(row.metric);
        if (mine === undefined) {
          await client.query(`UPDATE fixture_player_stat SET participant_id = $2 WHERE id = $1`, [
            row.id,
            kept.id,
          ]);
          entry.moved.push(row);
          continue;
        }
        const newer = new Date(row.updated_at).getTime() > new Date(mine.updated_at).getTime();
        if (newer && Number(row.value) !== Number(mine.value)) {
          await client.query(`UPDATE fixture_player_stat SET value = $2 WHERE id = $1`, [
            mine.id,
            row.value,
          ]);
          entry.updated.push({ ...mine, new_value: row.value, from_row: row.id });
        }
        await client.query(`DELETE FROM fixture_player_stat WHERE id = $1`, [row.id]);
        entry.removed.push(row);
      }
      repaired.push(entry);
      counts.removed += entry.removed.length;
      counts.updated += entry.updated.length;
      counts.moved += entry.moved.length;
      say(
        `  fixture ${fixture}: ${person.person_id} kept on the ${kept.side} side (its line-up): ` +
          `${entry.updated.length} value(s) taken from the newer ${other.side} row, ` +
          `${entry.moved.length} metric(s) moved over, ${entry.removed.length} row(s) removed` +
          (entry.updated.length > 0
            ? ` (${entry.updated.map((u) => `${u.metric} ${u.value} -> ${u.new_value}`).join(', ')})`
            : '') +
          (entry.moved.length > 0
            ? ` (moved: ${entry.moved.map((m) => m.metric).join(', ')})`
            : ''),
      );
    }
    total.persons += repaired.length;
    total.left += left.length;
    total.removed += counts.removed;
    total.updated += counts.updated;
    total.moved += counts.moved;
    if (repaired.length > 0) {
      total.matches += 1;
      await audit(
        client,
        actor,
        'lineup.stats_deduplicated',
        'fixture',
        fixture,
        options.reason,
        { sides: { [a.side]: a.id, [b.side]: b.id }, repaired, left },
        {
          persons: repaired.length,
          values_updated: counts.updated,
          metrics_moved: counts.moved,
          rows_removed: counts.removed,
          left: left.length,
        },
      );
      await client.query(
        `SELECT pg_notify('fixture_change', json_build_object(
                  'fixture_id', $1::uuid,
                  'table', 'fixture_player_stat',
                  'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))::text)`,
        [fixture],
      );
    }
    say(
      `  fixture ${fixture}: ${persons.length} person(s) on both sides, ${repaired.length} repaired ` +
        `(${counts.updated} value(s) changed, ${counts.moved} metric(s) moved, ${counts.removed} row(s) removed), ` +
        `${left.length} left`,
    );
  }
  return {
    matches: total.matches,
    fixtures: plans.length,
    persons: total.persons,
    left: total.left,
    updated: total.updated,
    shifted: total.moved,
    removed: total.removed,
    moved: total.removed + total.moved + total.updated,
  };
}

/** Read only: the rules, and where each id has appeared, by club. */
export async function listRules(client, options, say = console.log) {
  const where =
    options.fixture !== null
      ? 'WHERE p.fixture_id = $1 OR (o.season_id = f2.season_id AND o.team_id IN (SELECT team_id FROM fixture_participant WHERE fixture_id = $1))'
      : options.team !== null
        ? 'WHERE o.team_id = $1 OR p.team_id = $1'
        : '';
  const { rows } = await client.query(
    `SELECT o.id, o.provider, o.kind, o.participant_id, coalesce(o.team_id, p.team_id) AS team_id,
            o.season_id, p.fixture_id, o.external_id, o.person_id, o.role, o.shirt_number,
            o.reason, o.created_at, o.released_at, o.release_reason,
            (SELECT count(*)::int FROM lineup_override_moved m WHERE m.override_id = o.id) AS moved,
            (SELECT count(*)::int FROM lineup_override_applied a WHERE a.override_id = o.id) AS applied
       FROM lineup_override o
       LEFT JOIN fixture_participant p ON p.id = o.participant_id
       ${options.fixture !== null ? 'LEFT JOIN fixture f2 ON f2.id = $1' : ''}
       ${where}
      ORDER BY o.released_at IS NOT NULL, o.created_at`,
    options.fixture !== null ? [options.fixture] : options.team !== null ? [options.team] : [],
  );
  if (rows.length === 0) say('No line-up rule here.');
  for (const rule of rows) {
    const state =
      rule.released_at === null ? 'active' : `released ${rule.released_at.toISOString()}`;
    say(
      `${rule.id}  ${state}  ${describeRule(rule)}${rule.fixture_id ? ` (fixture ${rule.fixture_id})` : ''}`,
    );
    say(
      `    why: ${rule.reason}${rule.release_reason ? `; released: ${rule.release_reason}` : ''}; ` +
        `${rule.moved} row(s) moved by the command, applied by ingestion on ${rule.applied} side(s)`,
    );
    if (rule.external_id === null) continue;
    const { rows: seen } = await client.query(
      `SELECT pm.internal_id AS person_id, fp.team_id, count(*)::int AS lineups
         FROM provider_mapping pm
         JOIN lineup l ON l.person_id = pm.internal_id
         JOIN fixture_participant fp ON fp.id = l.participant_id
        WHERE pm.provider = $1 AND pm.entity_type = 'person' AND pm.external_id = $2
        GROUP BY 1, 2 ORDER BY 3 DESC`,
      [rule.provider, rule.external_id],
    );
    if (seen.length === 0) say(`    id ${rule.external_id} is mapped to nobody, or in no line-up`);
    for (const row of seen) {
      say(
        `    id ${rule.external_id} -> ${row.person_id}: ${row.lineups} line-up(s) with club ${row.team_id}`,
      );
    }
  }
  return rows;
}

/**
 * Runs a writing verb inside the caller's transaction. With `dryRun`, the
 * work runs under a savepoint that is rolled back. Returns `{ refused }` or
 * what changed.
 */
export async function fixLineup(client, options, say = console.log) {
  const actor = await administrator(client, options.by);
  if (actor === null) {
    return {
      refused: `${options.by} is not an active administrator; a line-up correction is an administrator's (D-531, D-532, D-533).`,
    };
  }
  await client.query(`SET LOCAL lock_timeout = '5s'`);
  await client.query('SAVEPOINT lineup_fix');
  let result;
  try {
    if (options.verb === 'correct') result = await correct(client, actor, options, say);
    else if (options.verb === 'drop') result = await drop(client, actor, options, say);
    else if (options.verb === 'add') result = await add(client, actor, options, say);
    else if (options.verb === 'add-person') result = await addPerson(client, actor, options, say);
    else if (options.verb === 'release') result = await release(client, actor, options, say);
    else if (options.verb === 'dedupe-stats')
      result = await dedupeStats(client, actor, options, say);
    else throw new Error(`Not a writing verb: ${options.verb}`);
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT lineup_fix');
    throw error;
  }
  if (result.refused !== undefined || options.dryRun) {
    await client.query('ROLLBACK TO SAVEPOINT lineup_fix');
  } else {
    await client.query('RELEASE SAVEPOINT lineup_fix');
  }
  return result;
}

/** The last line a run prints: what it did, in plain words, never a bare "Done". Pure. */
export function outcomeLine(options, result) {
  const would = options.dryRun ? 'Dry run, nothing written: it would have ' : '';
  if (options.verb === 'add-person') {
    return `${options.dryRun ? 'Dry run, nothing written: it would have added' : 'Added'} person ${result.person}.`;
  }
  if (options.verb === 'release') {
    const verb = options.dryRun ? 'released' : 'Released';
    const head = `${would}${verb} rule ${result.released}`;
    return result.moved === 0
      ? `${head}; no row was moved back.`
      : `${head} and moved ${result.moved} row(s) back.`;
  }
  if (options.verb === 'dedupe-stats') {
    const left =
      result.left > 0
        ? ` ${result.left} person(s) in both line-ups or in neither were left as they are.`
        : '';
    if (result.moved === 0) {
      return `${options.dryRun ? 'Dry run, nothing written: ' : ''}No statistic was changed in ${result.fixtures} match(es): no person on both sides is in only one line-up.${left}`;
    }
    return `${would}${options.dryRun ? 'repaired' : 'Repaired'} the statistics of ${result.persons} person(s) onto the side whose line-up holds them, in ${result.matches} of ${result.fixtures} match(es): ${result.updated} value(s) taken from the newer other side, ${result.shifted} metric(s) moved over, ${result.removed} row(s) removed, each match with its audit row.${left}`;
  }
  const where = `${result.matches} match(es)`;
  if (result.moved === 0) {
    return `${would}${options.dryRun ? 'written' : 'Wrote'} rule ${result.rule}; no row was moved: nothing stored matched. Ingestion applies the rule from each match's next ask.`;
  }
  return `${would}${options.dryRun ? 'written' : 'Wrote'} rule ${result.rule} and moved ${result.moved} row(s) in ${where}, each with its audit row.`;
}

async function main() {
  const parsed = parseLineupFixArgs(process.argv.slice(2));
  if (parsed.error !== undefined) {
    console.error(parsed.error);
    console.error(USAGE);
    return 2;
  }
  const client = new pg.Client({ connectionString: connectionString() });
  await client.connect();
  try {
    if (parsed.verb === 'list') {
      await listRules(client, parsed);
      return 0;
    }
    await client.query('BEGIN');
    const result = await fixLineup(client, parsed);
    if (result.refused !== undefined) {
      await client.query('ROLLBACK');
      console.error(result.refused);
      return 1;
    }
    await client.query('COMMIT');
    if (result.note !== undefined && result.note !== null) console.log(result.note);
    console.log(outcomeLine(parsed, result));
    return 0;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('lineup-fix.mjs')) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    },
  );
}
