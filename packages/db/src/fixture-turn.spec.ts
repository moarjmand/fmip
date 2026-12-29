import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import * as script from '../scripts/fixture-turn.mjs';

type Parsed = Record<string, unknown> & { error?: string };
const parse = script.parseFixtureTurnArgs as (argv: string[]) => Parsed;
const turnFixture = script.turnFixture as (
  client: pg.Client,
  options: Record<string, unknown>,
  say?: (line: string) => void,
) => Promise<Record<string, unknown> & { refused?: string }>;

/**
 * `fixture-turn.mjs` (T-2187, D-531): a match's sides turned round by an
 * administrator, its forecasts set aside (never changed), the participant
 * rows' ids and everything hanging off them kept, all audited. The picks of the
 * site's robots are set aside with them (T-2392); a person's refuses the turn.
 */
describe('fixture-turn, parsed', () => {
  const fixture = '5480022a-f26d-4134-bf39-d265544b67b2';

  it('needs a fixture uuid, a reason and an administrator, and takes --dry-run', () => {
    expect(parse(['--fixture', fixture, '--reason', 'r', '--by', 'a@example.test'])).toEqual({
      fixture,
      reason: 'r',
      by: 'a@example.test',
      dryRun: false,
    });
    expect(
      parse(['--fixture', fixture, '--reason', 'r', '--by', 'a@example.test', '--dry-run']).dryRun,
    ).toBe(true);
    expect(parse(['--fixture', 'river', '--reason', 'r', '--by', 'a']).error).toMatch(/uuid/);
    expect(parse(['--fixture', fixture, '--by', 'a']).error).toMatch(/--reason/);
    expect(parse(['--fixture', fixture, '--reason', 'r']).error).toMatch(/--by/);
    expect(parse(['--fixture', fixture, '--reason', '--by', 'a']).error).toMatch(/needs a value/);
    expect(parse(['--sides', 'x']).error).toMatch(/Unknown option/);
  });
});

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('turning a match round', () => {
  let client: pg.Client;

  beforeAll(async () => {
    client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();
  });
  afterAll(async () => {
    await client?.end();
  });

  /** One match with a published forecast and a line-up row on each side, inside the open transaction. */
  async function seed(tag: string, admin: boolean) {
    const email = `t2187-${tag}@example.com`;
    const { rows: account } = await client.query<{ id: string }>(
      `INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone,
            accepted_rules_at, status)
         VALUES ($1, 'T-2187', $2, (SELECT id FROM country ORDER BY code LIMIT 1), 'en', 'UTC',
                 now(), 'active') RETURNING id`,
      [`t2187_${tag}`, email],
    );
    if (admin) {
      await client.query(
        `INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'T-2187 test')`,
        [account[0]?.id],
      );
    }
    const [fixture, river, rosario, person] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];
    await client.query(
      `INSERT INTO team (id, name, kind, gender) VALUES ($1, $3, 'club', 'men'), ($2, $4, 'club', 'men')`,
      [river, rosario, `River ${tag}`, `Rosario ${tag}`],
    );
    await client.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status)
       VALUES ($1, (SELECT id FROM season ORDER BY id LIMIT 1), now() - interval '8 days', 'scheduled')`,
      [fixture],
    );
    const { rows: parts } = await client.query<{ id: string; side: string }>(
      `INSERT INTO fixture_participant (fixture_id, team_id, side)
       VALUES ($1, $2, 'home'), ($1, $3, 'away') RETURNING id, side`,
      [fixture, river, rosario],
    );
    const riverRow = parts.find((row) => row.side === 'home')?.id;
    await client.query(`INSERT INTO person (id, full_name) VALUES ($1, $2)`, [
      person,
      `Armani ${tag}`,
    ]);
    await client.query(
      `INSERT INTO lineup (participant_id, person_id, role) VALUES ($1, $2, 'starter')`,
      [riverRow, person],
    );
    const { rows: version } = await client.query<{ id: string }>(
      `INSERT INTO model_version (model_id) VALUES ($1) RETURNING id`,
      [`t2187-${tag}@0.0.1`],
    );
    const { rows: forecast } = await client.query<{ id: string }>(
      `WITH snapshot AS (
         INSERT INTO input_snapshot (fixture_id, model_version_id, kind, request)
         VALUES ($1, $2, 'early', '{}') RETURNING id)
       INSERT INTO forecast (fixture_id, input_snapshot_id, model_version_id, version_number,
                             computed_at, status, p_home, p_draw, p_away,
                             expected_home_goals, expected_away_goals, most_likely,
                             leading_factors, data_completeness)
       SELECT $1, id, $2, 1, now() - interval '12 days', 'available', 0.46, 0.28, 0.26,
              1.4, 1.0, '[]', '[]', 'available' FROM snapshot
       RETURNING id`,
      [fixture, version[0]?.id],
    );
    return { email, fixture, river, rosario, riverRow, forecast: forecast[0]?.id ?? '' };
  }

  async function sides(fixture: string): Promise<Record<string, string>> {
    const { rows } = await client.query<{ side: string; team_id: string }>(
      `SELECT side, team_id FROM fixture_participant WHERE fixture_id = $1`,
      [fixture],
    );
    return Object.fromEntries(rows.map((row) => [row.side, row.team_id]));
  }

  it('turns the sides, keeps the rows and their line-ups, sets the forecast aside, audits both', async () => {
    const tag = randomUUID().slice(0, 8);
    await client.query('BEGIN');
    try {
      const m = await seed(tag, true);
      await client.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away)
         VALUES ($1, 'penalties', 4, 2), ($1, 'full_time', 0, 0)`,
        [m.fixture],
      );
      const result = await turnFixture(
        client,
        { fixture: m.fixture, reason: 'desk d-2026-12-13-02', by: m.email },
        () => {},
      );

      expect(result.refused).toBeUndefined();
      expect(result.excluded).toBe(1);
      const scores = await client.query<{ kind: string; home: number; away: number }>(
        `SELECT kind, home, away FROM fixture_score WHERE fixture_id = $1 ORDER BY kind`,
        [m.fixture],
      );
      expect(scores.rows).toEqual([
        { kind: 'full_time', home: 0, away: 0 },
        { kind: 'penalties', home: 2, away: 4 },
      ]);
      expect(await sides(m.fixture)).toEqual({ home: m.rosario, away: m.river });
      const kept = await client.query<{ side: string; n: number }>(
        `SELECT p.side, count(l.*)::int AS n FROM fixture_participant p
           LEFT JOIN lineup l ON l.participant_id = p.id
          WHERE p.id = $1 GROUP BY p.side`,
        [m.riverRow],
      );
      expect(kept.rows).toEqual([{ side: 'away', n: 1 }]);
      const forecast = await client.query<{ p_home: string }>(
        `SELECT p_home FROM forecast WHERE id = $1`,
        [m.forecast],
      );
      expect(forecast.rows[0]?.p_home).toBe('0.4600');
      const set = await client.query(`SELECT 1 FROM forecast_exclusion WHERE forecast_id = $1`, [
        m.forecast,
      ]);
      expect(set.rowCount).toBe(1);
      const audit = await client.query<{ action: string }>(
        `SELECT action FROM audit_log WHERE target_id IN ($1, $2) ORDER BY action`,
        [m.fixture, m.forecast],
      );
      expect(audit.rows.map((row) => row.action)).toEqual([
        'fixture.sides_turned',
        'forecast.excluded',
      ]);
      const constraint = await client.query(
        `SELECT 1 FROM pg_constraint WHERE conname = 'fixture_participant_one_per_side'`,
      );
      expect(constraint.rowCount).toBe(1);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('refuses a match with a member pick still pending, writing nothing', async () => {
    const tag = randomUUID().slice(0, 8);
    await client.query('BEGIN');
    try {
      const m = await seed(tag, true);
      // Picks lock at kick-off (PL023): the match is still to come.
      await client.query(
        `UPDATE fixture SET kickoff_at = now() + interval '2 days' WHERE id = $1`,
        [m.fixture],
      );
      await client.query(
        `INSERT INTO pending_pick (user_id, fixture_id, outcome, status)
         SELECT id, $1, 'home', 'pending' FROM user_account WHERE email = $2`,
        [m.fixture, m.email],
      );
      const result = await turnFixture(
        client,
        { fixture: m.fixture, reason: 'r', by: m.email },
        () => {},
      );
      expect(result.refused).toMatch(/pending member pick/);
      expect(await sides(m.fixture)).toEqual({ home: m.river, away: m.rosario });
      const set = await client.query(`SELECT 1 FROM forecast_exclusion WHERE forecast_id = $1`, [
        m.forecast,
      ]);
      expect(set.rowCount).toBe(0);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  /** A robot's or a person's pick on a match still to come, home side to win 2-1. */
  async function pick(fixture: string, who: { robot: string } | { email: string }) {
    await client.query(`UPDATE fixture SET kickoff_at = now() + interval '2 days' WHERE id = $1`, [
      fixture,
    ]);
    if ('robot' in who)
      await client.query(
        `INSERT INTO user_account
           (kind, username, display_name, preferred_language, timezone, accepted_rules_version)
         VALUES ($2, $1, 'Spec robot', 'en', 'UTC', NULL)`,
        [who.robot, who.robot.startsWith('agent-crew-') ? 'crew' : 'robot'],
      );
    const { rows } = await client.query<{ id: string }>(
      `WITH p AS (INSERT INTO user_prediction (user_id, fixture_id)
                  SELECT id, $1 FROM user_account WHERE $2 IN (username, email) RETURNING id)
       INSERT INTO prediction_version
         (prediction_id, version_number, outcome, home_goals, away_goals, confidence)
       SELECT id, 1, 'home', 2, 1, 3 FROM p RETURNING prediction_id AS id`,
      [fixture, 'robot' in who ? who.robot : who.email],
    );
    return rows[0]?.id ?? '';
  }

  it('sets the robots’ picks aside for good, each with its reason and an audit row', async () => {
    const tag = randomUUID().slice(0, 8);
    await client.query('BEGIN');
    try {
      const m = await seed(tag, true);
      const picks = [
        await pick(m.fixture, { robot: `agent-turn-a${tag}` }),
        await pick(m.fixture, { robot: `agent-turn-b${tag}` }),
        // One of the crew's is no person's either (T-2449).
        await pick(m.fixture, { robot: `agent-crew-c${tag}` }),
      ].sort();
      const turn = () =>
        turnFixture(
          client,
          { fixture: m.fixture, reason: 'the organiser’s own page', by: m.email },
          () => {},
        );
      expect(await turn()).toMatchObject({ voided: 3 });
      expect(await sides(m.fixture)).toEqual({ home: m.rosario, away: m.river });
      const rows = async () =>
        (
          await client.query(
            `SELECT s.prediction_id, s.status, s.void_reason, s.score_predicted, s.confidence, r.voided
               FROM settlement s JOIN settlement_run r ON r.id = s.run_id
              WHERE s.fixture_id = $1 ORDER BY s.prediction_id`,
            [m.fixture],
          )
        ).rows;
      const set = picks.map((id) => ({
        prediction_id: id,
        status: 'void',
        void_reason: 'sides_turned',
        score_predicted: true,
        confidence: 3,
        voided: 3,
      }));
      expect(await rows()).toEqual(set);
      const audit = await client.query(
        `SELECT target_id, reason, previous, next FROM audit_log
          WHERE action = 'prediction.voided' AND target_id = ANY($1::text[]) ORDER BY target_id`,
        [picks],
      );
      expect(audit.rows).toEqual(
        picks.map((id) => ({
          target_id: id,
          reason: 'the organiser’s own page',
          previous: { void_reason: null, home_team_id: m.river },
          next: { void_reason: 'sides_turned' },
        })),
      );
      // The pick stands as it was made.
      const kept = await client.query(
        `SELECT DISTINCT outcome, home_goals, away_goals FROM prediction_version
          WHERE prediction_id = ANY($1::uuid[])`,
        [picks],
      );
      expect(kept.rows).toEqual([{ outcome: 'home', home_goals: 2, away_goals: 1 }]);

      // Turned back: what was set aside stays so, and is not written again.
      expect(await turn()).toMatchObject({ voided: 0 });
      expect(await rows()).toEqual(set);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('is the last word over a void written after it began', async () => {
    const tag = randomUUID().slice(0, 8);
    await client.query('BEGIN');
    try {
      const m = await seed(tag, true);
      const id = await pick(m.fixture, { robot: `agent-turn-c${tag}` });
      // A settlement run that took the match's lock first, though it began later.
      await client.query(
        `WITH run AS (INSERT INTO settlement_run (fixture_id, voided) VALUES ($1, 1) RETURNING id)
         INSERT INTO settlement (run_id, prediction_id, version_id, fixture_id, status, void_reason,
                                 score_predicted, confidence, settled_at)
         SELECT run.id, v.prediction_id, v.id, $1, 'void', 'postponed', true, 3, clock_timestamp()
           FROM run, prediction_version v WHERE v.prediction_id = $2`,
        [m.fixture, id],
      );
      const result = await turnFixture(
        client,
        { fixture: m.fixture, reason: 'the organiser’s own page', by: m.email },
        () => {},
      );
      expect(result).toMatchObject({ voided: 1 });
      const last = await client.query(
        `SELECT void_reason FROM settlement WHERE prediction_id = $1
          ORDER BY settled_at DESC, id DESC LIMIT 1`,
        [id],
      );
      expect(last.rows).toEqual([{ void_reason: 'sides_turned' }]);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('refuses for one person’s pick beside the robots’, writing nothing', async () => {
    const tag = randomUUID().slice(0, 8);
    await client.query('BEGIN');
    try {
      const m = await seed(tag, true);
      await pick(m.fixture, { robot: `agent-turn-${tag}` });
      await pick(m.fixture, { email: m.email });
      const result = await turnFixture(
        client,
        { fixture: m.fixture, reason: 'r', by: m.email },
        () => {},
      );
      expect(result.refused).toMatch(/^1 member prediction/);
      expect(await sides(m.fixture)).toEqual({ home: m.river, away: m.rosario });
      const written = await client.query(`SELECT 1 FROM settlement WHERE fixture_id = $1`, [
        m.fixture,
      ]);
      expect(written.rowCount).toBe(0);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('refuses when a robot’s pick is already settled', async () => {
    const tag = randomUUID().slice(0, 8);
    await client.query('BEGIN');
    try {
      const m = await seed(tag, true);
      const id = await pick(m.fixture, { robot: `agent-turn-${tag}` });
      await client.query(
        `WITH run AS (INSERT INTO settlement_run (fixture_id, settled) VALUES ($1, 1) RETURNING id)
         INSERT INTO settlement (run_id, prediction_id, version_id, fixture_id, status, actual_home,
                                 actual_away, outcome_correct, score_predicted, score_correct, confidence)
         SELECT run.id, v.prediction_id, v.id, $1, 'settled', 2, 1, true, true, true, 3
           FROM run, prediction_version v WHERE v.prediction_id = $2`,
        [m.fixture, id],
      );
      const result = await turnFixture(
        client,
        { fixture: m.fixture, reason: 'r', by: m.email },
        () => {},
      );
      expect(result.refused).toMatch(/already settled/);
      expect(await sides(m.fixture)).toEqual({ home: m.river, away: m.rosario });
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('refuses an account that is not an administrator', async () => {
    const tag = randomUUID().slice(0, 8);
    await client.query('BEGIN');
    try {
      const m = await seed(tag, false);
      const result = await turnFixture(
        client,
        { fixture: m.fixture, reason: 'r', by: m.email },
        () => {},
      );
      expect(result.refused).toMatch(/not an active administrator/);
      expect(await sides(m.fixture)).toEqual({ home: m.river, away: m.rosario });
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('never lets a set-aside row change', async () => {
    const tag = randomUUID().slice(0, 8);
    await client.query('BEGIN');
    try {
      const m = await seed(tag, true);
      await turnFixture(client, { fixture: m.fixture, reason: 'r', by: m.email }, () => {});
      await expect(
        client.query(`DELETE FROM forecast_exclusion WHERE forecast_id = $1`, [m.forecast]),
      ).rejects.toThrow(/immutable/);
    } finally {
      await client.query('ROLLBACK');
    }
  });
});
