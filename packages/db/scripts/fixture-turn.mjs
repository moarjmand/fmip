/**
 * A match's home and away turned round by an administrator (T-2187, D-531):
 *
 *     node scripts/fixture-turn.mjs --fixture <fixture uuid> \
 *       --reason "<decision and official source>" --by <admin e-mail> [--dry-run]
 *
 * Ingestion turns a match round by itself only while nothing reads its sides
 * (`IngestStore.turnRound`, T-1410). Once a forecast, a line-up or anything
 * else hangs off them, the match is held for a person and every hourly
 * `fixtures` run names it. This is that person's act, for a match whose
 * stored sides the competition itself contradicts (the 2026 Clausura final:
 * desk d-2026-12-13-02 and d-2026-12-14-03).
 *
 * In one transaction:
 * - Refused when a member's prediction, the founder's or the community's
 *   analysis, a match summary, a pending member pick or a panel post reads the sides: those are
 *   people's words about one orientation, not ours to set aside.
 * - Refused when a forecast of the match is already evaluated: an evaluation
 *   is history (rule 8), and undoing one is its own decision.
 * - Every available forecast version not yet set aside gets a
 *   `forecast_exclusion` row and a `forecast.excluded` audit row. The forecast
 *   itself is never changed (rule 5); it is no longer scored or shown.
 * - The two participant rows swap `side`. Their ids stay, so every line-up,
 *   power index, statistic and incident stays with its own club. The
 *   `fixture_participant_one_per_side` unique constraint is checked row by row
 *   and cannot be deferred (ingestion's `ON CONFLICT` needs it immediate), so
 *   it is dropped and added again around the swap, under a 5 s lock timeout,
 *   inside the same transaction: nothing outside ever sees it missing.
 * - Every stored `fixture_score` line swaps its home and away numbers, so
 *   a kind the provider no longer sends is not left the other way about.
 * - One `fixture.sides_turned` audit row with the previous and new sides
 *   (rule 10).
 *
 * After it, the provider's orientation and ours agree, so the next `fixtures`
 * run writes the match's kick-off, state and score as usual.
 *
 * `--by` must be an active administrator. `--dry-run` does everything in a
 * transaction it rolls back and prints what would change.
 */
import pg from 'pg';
import { connectionString } from './catalog.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** What reads a match's sides and is not ours to set aside. */
export const PEOPLE_READING_SIDES = [
  { table: 'user_prediction', label: 'member prediction(s)' },
  { table: 'founder_analysis', label: 'founder analysis' },
  { table: 'community_analysis', label: 'community analysis' },
  { table: 'match_summary', label: 'match summary' },
  // A pick still pending before kick-off becomes a member's prediction then
  // (rule 8); one left pending after kick-off never will.
  {
    table: 'pending_pick',
    label: 'pending member pick(s)',
    where: `AND status = 'pending'
            AND EXISTS (SELECT 1 FROM fixture f WHERE f.id = fixture_id AND f.kickoff_at > now())`,
  },
];

/** The command in these arguments, or the reason there is none. Pure. */
export function parseFixtureTurnArgs(argv) {
  const flags = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) return { error: `Unexpected argument: ${arg}` };
    const key = arg.slice(2);
    if (key === 'dry-run') {
      flags.set(key, true);
    } else if (key === 'fixture' || key === 'reason' || key === 'by') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--'))
        return { error: `--${key} needs a value.` };
      flags.set(key, value);
      i += 1;
    } else {
      return { error: `Unknown option: --${key}` };
    }
  }
  const fixture = String(flags.get('fixture') ?? '')
    .trim()
    .toLowerCase();
  const reason = String(flags.get('reason') ?? '').trim();
  const by = String(flags.get('by') ?? '').trim();
  if (!UUID.test(fixture)) return { error: '--fixture must be a fixture uuid.' };
  if (reason === '') return { error: '--reason is required: it is kept in the audit log.' };
  if (by === '') return { error: '--by is required: an active administrator’s e-mail.' };
  return { fixture, reason, by, dryRun: flags.get('dry-run') === true };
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
 * Turns the match round inside the caller's transaction. Returns
 * `{ refused }` with the reason nothing may change, or what changed.
 */
export async function turnFixture(client, options, say = console.log) {
  const actor = await administrator(client, options.by);
  if (actor === null) {
    return {
      refused: `${options.by} is not an active administrator; the turn is recorded as theirs.`,
    };
  }
  await client.query(`SET LOCAL lock_timeout = '5s'`);
  const { rows: sides } = await client.query(
    `SELECT p.id, p.side, p.team_id, t.name
       FROM fixture_participant p JOIN team t ON t.id = p.team_id
      WHERE p.fixture_id = $1
      ORDER BY p.side DESC
        FOR UPDATE OF p`,
    [options.fixture],
  );
  const home = sides.find((row) => row.side === 'home');
  const away = sides.find((row) => row.side === 'away');
  if (sides.length !== 2 || home === undefined || away === undefined) {
    return { refused: `Fixture ${options.fixture} does not hold one home and one away side.` };
  }
  for (const { table, label, where = '' } of PEOPLE_READING_SIDES) {
    const { rows } = await client.query(
      `SELECT count(*)::int AS n FROM ${table} WHERE fixture_id = $1 ${where}`,
      [options.fixture],
    );
    if (rows[0].n > 0) {
      return {
        refused: `${rows[0].n} ${label} read this match's sides; turning it is its own decision.`,
      };
    }
  }
  const { rows: panel } = await client.query(
    `SELECT count(*)::int AS n FROM panel_post WHERE link_participant_id IN ($1, $2)`,
    [home.id, away.id],
  );
  if (panel[0].n > 0) {
    return {
      refused: `${panel[0].n} panel post(s) link a side of this match; turning it is its own decision.`,
    };
  }
  const { rows: evaluated } = await client.query(
    `SELECT count(*)::int AS n FROM evaluation e JOIN forecast f ON f.id = e.forecast_id
      WHERE f.fixture_id = $1`,
    [options.fixture],
  );
  if (evaluated[0].n > 0) {
    return {
      refused: `${evaluated[0].n} forecast version(s) of this match are already evaluated; undoing an evaluation is its own decision.`,
    };
  }

  const { rows: forecasts } = await client.query(
    `SELECT f.id, f.role, f.version_number, f.p_home, f.p_draw, f.p_away
       FROM forecast f
      WHERE f.fixture_id = $1 AND f.status = 'available'
        AND NOT EXISTS (SELECT 1 FROM forecast_exclusion x WHERE x.forecast_id = f.id)
      ORDER BY f.role, f.version_number`,
    [options.fixture],
  );
  for (const forecast of forecasts) {
    await client.query(
      `INSERT INTO forecast_exclusion (forecast_id, actor_id, reason) VALUES ($1, $2, $3)`,
      [forecast.id, actor, options.reason],
    );
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
       VALUES ($1, 'forecast.excluded', 'forecast', $2, $3, $4, $5)`,
      [
        actor,
        forecast.id,
        options.reason,
        JSON.stringify({ excluded: false, home_team_id: home.team_id }),
        JSON.stringify({ excluded: true }),
      ],
    );
    say(
      `  forecast ${forecast.id} (${forecast.role} v${forecast.version_number}, ` +
        `home ${forecast.p_home} for ${home.name}) set aside`,
    );
  }

  await client.query(
    `ALTER TABLE fixture_participant DROP CONSTRAINT fixture_participant_one_per_side`,
  );
  await client.query(
    `UPDATE fixture_participant
        SET side = CASE side WHEN 'home' THEN 'away' ELSE 'home' END
      WHERE fixture_id = $1`,
    [options.fixture],
  );
  await client.query(
    `ALTER TABLE fixture_participant
       ADD CONSTRAINT fixture_participant_one_per_side UNIQUE (fixture_id, side)`,
  );
  // Every stored score line reads home then away: turned with the sides, so
  // a kind the provider no longer sends is not left the other way about.
  const { rows: scores } = await client.query(
    `UPDATE fixture_score SET home = away, away = home
      WHERE fixture_id = $1
      RETURNING kind, away AS home, home AS away`,
    [options.fixture],
  );
  await client.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
     VALUES ($1, 'fixture.sides_turned', 'fixture', $2, $3, $4, $5)`,
    [
      actor,
      options.fixture,
      options.reason,
      JSON.stringify({
        home: home.team_id,
        away: away.team_id,
        scores: scores.map((row) => ({ kind: row.kind, home: row.home, away: row.away })),
      }),
      JSON.stringify({
        home: away.team_id,
        away: home.team_id,
        forecasts_excluded: forecasts.length,
        scores_turned: scores.length,
      }),
    ],
  );
  say(`  ${home.name} home -> away, ${away.name} away -> home`);
  return { excluded: forecasts.length, home: away.name, away: home.name };
}

async function main() {
  const parsed = parseFixtureTurnArgs(process.argv.slice(2));
  if (parsed.error !== undefined) {
    console.error(parsed.error);
    console.error(
      'Usage: node scripts/fixture-turn.mjs --fixture <uuid> --reason "<why>" --by <admin e-mail> [--dry-run]',
    );
    return 2;
  }
  const client = new pg.Client({ connectionString: connectionString() });
  await client.connect();
  try {
    await client.query('BEGIN');
    const result = await turnFixture(client, parsed);
    if (result.refused !== undefined) {
      await client.query('ROLLBACK');
      console.error(result.refused);
      return 1;
    }
    await client.query(parsed.dryRun ? 'ROLLBACK' : 'COMMIT');
    console.log(
      parsed.dryRun
        ? `Dry run: ${result.home} would be home, ${result.away} away, ${result.excluded} forecast version(s) set aside; nothing was written.`
        : `${result.home} is now home, ${result.away} away; ${result.excluded} forecast version(s) set aside, each with an audit row.`,
    );
    return 0;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('fixture-turn.mjs')) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    },
  );
}
