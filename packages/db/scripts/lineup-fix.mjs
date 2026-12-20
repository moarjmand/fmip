/**
 * A line-up place corrected by an editor, kept by ingestion (T-2189, D-533):
 *
 *     node scripts/lineup-fix.mjs --correct --fixture <uuid> --team <uuid> \
 *       --external-id <id> --to <person uuid> --by <e-mail> --reason "<source>" [--dry-run]
 *     node scripts/lineup-fix.mjs --correct --team <uuid> --season <uuid> \
 *       --external-id <id> --to <person uuid> --by <e-mail> --reason "<source>" [--dry-run]
 *     node scripts/lineup-fix.mjs --drop (--fixture <uuid> | --season <uuid>) --team <uuid> \
 *       --external-id <id> --by <e-mail> --reason "<source>" [--dry-run]
 *     node scripts/lineup-fix.mjs --add --fixture <uuid> --team <uuid> --person <uuid> \
 *       --role starter|bench [--shirt N] [--position goalkeeper|defender|midfielder|forward] \
 *       --by <e-mail> --reason "<source>" [--dry-run]
 *     node scripts/lineup-fix.mjs --add-person --name "<name>" --by <e-mail> --reason "<source>" [--dry-run]
 *     node scripts/lineup-fix.mjs --release --override <uuid> --by <e-mail> --reason "<why>" [--dry-run]
 *     node scripts/lineup-fix.mjs --list [--fixture <uuid> | --team <uuid>]
 *
 * The provider sometimes files a player in one side's line-up under another
 * player's id, or leaves him out. Our mapping is right (the id names the
 * right person on his own club), so the correction is a rule in
 * `lineup_override` for that side -- one match, or every match of a club in
 * a season -- which ingestion applies before it looks the id up, so the next
 * ask keeps it. This command writes the rule and, in the same transaction,
 * moves the rows already written. Before correcting, `--list` shows where an
 * id has appeared: an id wrong on every club is a mapping of ours to fix
 * (`catalog.mjs --map`, or a person merge or split, D-446), not a rule.
 *
 * - `--correct`: the wrong person W is the one the id is mapped to (or, when
 *   nobody is, its unidentified place). On each side the rule covers, W's
 *   line-up row, statistics and every incident of that side naming W move to
 *   R; club-season, W's squad row of that club too. W's rows on the other
 *   side are never touched. Refused when R already has a line-up row or
 *   statistics on that side, or is in the other side's line-up.
 * - `--drop`: W's line-up row and statistics on that side go (club-season,
 *   his squad row of the club too). Refused while an incident of that side
 *   names W: correct the incident's person first.
 * - `--add`: a player the feed left out, written with the rule that keeps
 *   him. Refused when he is on either side, or the shirt is held there.
 * - `--add-person`: a person with no provider id (D-472 point 5's pattern).
 * - `--release`: the rule stops applying. It moves no row: inside the
 *   14-day window the next ask writes the feed's version; outside it the
 *   corrected rows stay until a re-ask (D-110). Rules are never deleted.
 *
 * Every writing verb takes `--by` (an active editor or administrator) and
 * `--reason`, writes its audit rows (rule 10), and with `--dry-run` runs the
 * whole transaction, prints what it would move, and rolls it back. Entities
 * by UUID only (rule 1).
 */
import pg from 'pg';
import { connectionString } from './catalog.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROVIDERS = ['api_football', 'football_data_org', 'highlightly'];
const ROLES = ['starter', 'bench'];
const POSITIONS = ['goalkeeper', 'defender', 'midfielder', 'forward'];
/** Who may correct a line-up. */
export const EDITOR_ROLES = ['editor', 'admin'];
/** How long after a match its line-up is asked again (`lineup-asks.ts`). */
const WINDOW_DAYS = 14;

const VERBS = ['correct', 'drop', 'add', 'add-person', 'release', 'list'];
const VALUED = [
  'fixture',
  'team',
  'season',
  'external-id',
  'to',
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
  correct: ['fixture', 'team', 'season', 'external-id', 'to', 'provider', 'by', 'reason'],
  drop: ['fixture', 'team', 'season', 'external-id', 'provider', 'by', 'reason'],
  add: ['fixture', 'team', 'person', 'role', 'shirt', 'position', 'provider', 'by', 'reason'],
  'add-person': ['name', 'by', 'reason'],
  release: ['override', 'by', 'reason'],
  list: ['fixture', 'team'],
};

export const USAGE = `Usage:
  lineup-fix.mjs --correct (--fixture <uuid> | --season <uuid>) --team <uuid> --external-id <id> --to <person uuid> --by <e-mail> --reason "<source>" [--dry-run]
  lineup-fix.mjs --drop (--fixture <uuid> | --season <uuid>) --team <uuid> --external-id <id> --by <e-mail> --reason "<source>" [--dry-run]
  lineup-fix.mjs --add --fixture <uuid> --team <uuid> --person <uuid> --role starter|bench [--shirt N] [--position ...] --by <e-mail> --reason "<source>" [--dry-run]
  lineup-fix.mjs --add-person --name "<name>" --by <e-mail> --reason "<source>" [--dry-run]
  lineup-fix.mjs --release --override <uuid> --by <e-mail> --reason "<why>" [--dry-run]
  lineup-fix.mjs --list [--fixture <uuid> | --team <uuid>]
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
  for (const key of ['fixture', 'team', 'season', 'to', 'person', 'override']) {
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
  if (by === null)
    return { error: '--by is required: an active editor’s or administrator’s e-mail.' };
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
  return {
    ...common,
    provider,
    team: ids.team,
    fixture: ids.fixture,
    season: ids.season,
    externalId,
    ...(verb === 'correct' ? { to: ids.to } : {}),
  };
}

/** The active editor or administrator `--by` names, or null. */
async function editor(client, by) {
  const { rows } = await client.query(
    `SELECT a.id
       FROM user_account a
      WHERE lower(a.email) = lower($1) AND a.status = 'active'
        AND EXISTS (SELECT 1 FROM user_role r WHERE r.user_id = a.id AND r.role = ANY($2::text[]))`,
    [by, EDITOR_ROLES],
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
 * The sides a rule covers, locked: the club's participant in one match, or
 * in every match of the season. Each with its fixture, its kick-off and the
 * other side's participant.
 */
async function sidesOf(client, options) {
  const { rows } = await client.query(
    `SELECT p.id, p.fixture_id, p.side, f.kickoff_at, f.season_id,
            (SELECT o.id FROM fixture_participant o
              WHERE o.fixture_id = p.fixture_id AND o.id <> p.id) AS other_id
       FROM fixture_participant p
       JOIN fixture f ON f.id = p.fixture_id
      WHERE p.team_id = $1
        AND ${options.fixture !== null ? 'p.fixture_id = $2' : 'f.season_id = $2'}
      ORDER BY f.kickoff_at, p.fixture_id
        FOR UPDATE OF p`,
    [options.team, options.fixture ?? options.season],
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

/** What one side holds of a person (or of an unidentified place), for the audit row. */
async function heldOnSide(client, participantId, personId, provider, externalId) {
  const lineup =
    personId === null
      ? []
      : (
          await client.query(
            `SELECT id, role, shirt_number, position, is_captain, grid_row, grid_col
               FROM lineup WHERE participant_id = $1 AND person_id = $2`,
            [participantId, personId],
          )
        ).rows;
  const stats =
    personId === null
      ? []
      : (
          await client.query(
            `SELECT metric, value FROM fixture_player_stat
              WHERE participant_id = $1 AND person_id = $2 ORDER BY metric`,
            [participantId, personId],
          )
        ).rows;
  const incidents =
    personId === null
      ? []
      : (
          await client.query(
            `SELECT id, sequence, kind, minute, person_id, related_person_id FROM incident
              WHERE participant_id = $1 AND (person_id = $2 OR related_person_id = $2)
              ORDER BY sequence`,
            [participantId, personId],
          )
        ).rows;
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
  const sides = await sidesOf(client, options);
  if (options.fixture !== null && sides.length === 0) {
    return { refused: `Team ${options.team} does not play in fixture ${options.fixture}.` };
  }
  const wrong = await mappedPerson(client, options.provider, options.externalId);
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
      refused: `${options.provider} id ${options.externalId} is already mapped to ${options.to}: nothing to correct.`,
    };
  }

  // Every refusal first, so a club-season command moves all or nothing.
  const plans = [];
  for (const side of sides) {
    const held = await heldOnSide(client, side.id, wrong, options.provider, options.externalId);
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

  for (const { side, held } of plans) {
    if (wrong !== null) {
      await client.query(
        `UPDATE lineup SET person_id = $3 WHERE participant_id = $1 AND person_id = $2`,
        [side.id, wrong, options.to],
      );
      await client.query(
        `UPDATE fixture_player_stat SET person_id = $3 WHERE participant_id = $1 AND person_id = $2`,
        [side.id, wrong, options.to],
      );
      await client.query(
        `UPDATE incident SET person_id = $3 WHERE participant_id = $1 AND person_id = $2`,
        [side.id, wrong, options.to],
      );
      await client.query(
        `UPDATE incident SET related_person_id = $3
          WHERE participant_id = $1 AND related_person_id = $2`,
        [side.id, wrong, options.to],
      );
    }
    // An id nobody has mapped: its unidentified place becomes R's row.
    if (held.lineup.length === 0 && held.unidentified.length > 0) {
      const place = held.unidentified[0];
      await client.query(
        `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position)
         VALUES ($1, $2, $3, $4, $5)`,
        [side.id, options.to, place.role, place.shirt_number, place.position],
      );
      await client.query(
        `DELETE FROM lineup_unidentified
          WHERE participant_id = $1 AND provider = $2 AND external_id = $3`,
        [side.id, options.provider, options.externalId],
      );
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
      { participant_id: side.id, person_id: options.to },
    );
    say(
      `  fixture ${side.fixture_id} (${side.side}): ${held.lineup.length} line-up row(s), ` +
        `${held.stats.length} statistic(s), ${held.incidents.length} incident(s)` +
        `${held.unidentified.length > 0 ? ', the unidentified place' : ''} ${wrong ?? 'unmapped'} -> ${options.to}`,
    );
  }

  let squad = null;
  if (options.season !== null && wrong !== null)
    squad = await moveSquadRow(client, actor, options, wrong, options.to);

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
  if (squad !== null) say(`  squad row of ${wrong} at this club ${squad}`);
  return { rule: rule.id, matches: plans.length, wrong };
}

/** W's squad row of the club: to R, or gone when R is listed already. Audited with the rule. */
async function moveSquadRow(client, actor, options, wrong, right) {
  const { rows } = await client.query(
    `SELECT team_id, person_id, provider, shirt_number, position FROM team_squad_member
      WHERE team_id = $1 AND person_id = $2`,
    [options.team, wrong],
  );
  if (rows.length === 0) return null;
  const listed =
    right === null
      ? false
      : (
          await client.query(
            `SELECT 1 FROM team_squad_member WHERE team_id = $1 AND person_id = $2`,
            [options.team, right],
          )
        ).rows.length > 0;
  if (right === null || listed) {
    await client.query(`DELETE FROM team_squad_member WHERE team_id = $1 AND person_id = $2`, [
      options.team,
      wrong,
    ]);
  } else {
    await client.query(
      `UPDATE team_squad_member SET person_id = $3 WHERE team_id = $1 AND person_id = $2`,
      [options.team, wrong, right],
    );
  }
  await audit(
    client,
    actor,
    right === null ? 'lineup.squad_removed' : 'lineup.squad_corrected',
    'team',
    options.team,
    options.reason,
    rows[0],
    right === null || listed ? null : { ...rows[0], person_id: right },
  );
  return right === null || listed ? 'removed' : `moved to ${right}`;
}

async function drop(client, actor, options, say) {
  const prepared = await prepare(client, options);
  if (prepared.refused !== undefined) return prepared;
  const { sides, wrong } = prepared;

  const plans = [];
  for (const side of sides) {
    const held = await heldOnSide(client, side.id, wrong, options.provider, options.externalId);
    if (nothingHeld(held)) continue;
    if (held.incidents.length > 0) {
      return {
        refused: `${held.incidents.length} incident(s) of this side of fixture ${side.fixture_id} name ${wrong}: correct the incident's person first; a goal is not removed with a phantom place.`,
      };
    }
    plans.push({ side, held });
  }
  for (const { side, held } of plans) {
    if (wrong !== null) {
      await client.query(`DELETE FROM lineup WHERE participant_id = $1 AND person_id = $2`, [
        side.id,
        wrong,
      ]);
      await client.query(
        `DELETE FROM fixture_player_stat WHERE participant_id = $1 AND person_id = $2`,
        [side.id, wrong],
      );
    }
    await client.query(
      `DELETE FROM lineup_unidentified
        WHERE participant_id = $1 AND provider = $2 AND external_id = $3`,
      [side.id, options.provider, options.externalId],
    );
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
      null,
    );
    say(
      `  fixture ${side.fixture_id} (${side.side}): ${held.lineup.length} line-up row(s), ` +
        `${held.stats.length} statistic(s)${held.unidentified.length > 0 ? ', the unidentified place' : ''} of ${wrong ?? 'unmapped'} removed`,
    );
  }
  let squad = null;
  if (options.season !== null && wrong !== null)
    squad = await moveSquadRow(client, actor, options, wrong, null);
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
  if (squad !== null) say(`  squad row of ${wrong} at this club ${squad}`);
  return { rule: rule.id, matches: plans.length, wrong };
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
  const { rows: written } = await client.query(
    `INSERT INTO lineup (participant_id, person_id, role, shirt_number, position)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, participant_id, person_id, role, shirt_number, position`,
    [side.id, options.person, options.role, options.shirt, options.position],
  );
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
  return { rule: rule.id, matches: 1 };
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

async function release(client, actor, options, say) {
  const { rows } = await client.query(
    `SELECT o.*, f.kickoff_at
       FROM lineup_override o
       LEFT JOIN fixture_participant p ON p.id = o.participant_id
       LEFT JOIN fixture f ON f.id = p.fixture_id
      WHERE o.id = $1
        FOR UPDATE OF o`,
    [options.override],
  );
  const rule = rows[0];
  if (rule === undefined) return { refused: `No line-up rule ${options.override}.` };
  if (rule.released_at !== null) {
    return {
      refused: `Rule ${options.override} was released on ${rule.released_at.toISOString()}.`,
    };
  }
  const { rows: released } = await client.query(
    `UPDATE lineup_override
        SET released_at = now(), released_by = $2, release_reason = $3
      WHERE id = $1
      RETURNING released_at, released_by, release_reason`,
    [options.override, actor, options.reason],
  );
  const { kickoff_at: kickoff, ...previous } = rule;
  await audit(
    client,
    actor,
    'lineup.override_released',
    'lineup_override',
    options.override,
    options.reason,
    previous,
    released[0],
  );
  say(`  rule ${options.override} released: ${describeRule(rule)}`);
  let note;
  if (kickoff === null || kickoff === undefined) {
    note =
      'No row was moved. Matches of the club still inside the 14-day window get the feed’s version at their next ask; older ones keep the corrected rows until a re-ask (D-110).';
  } else if (Date.now() - kickoff.getTime() <= WINDOW_DAYS * 24 * 60 * 60 * 1000) {
    note =
      'No row was moved. The match is inside the 14-day window: its next ask writes the feed’s version.';
  } else {
    note =
      'No row was moved. The match is past the 14-day window: the corrected rows stay until it is re-asked (D-110).';
  }
  return { released: options.override, note };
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
            o.reason, o.created_at, o.released_at, o.release_reason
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
      `    why: ${rule.reason}${rule.release_reason ? `; released: ${rule.release_reason}` : ''}`,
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
  const actor = await editor(client, options.by);
  if (actor === null) {
    return {
      refused: `${options.by} is not an active editor or administrator; a correction is recorded under the editor who makes it.`,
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
    if (result.note !== undefined) console.log(result.note);
    console.log(
      parsed.dryRun ? 'Dry run: nothing was written.' : 'Done; each change has its audit row.',
    );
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
