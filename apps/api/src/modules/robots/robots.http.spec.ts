import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { insertRobot } from '../../testing/robot';
import { PredictionsService } from '../predictions/predictions.service';
import { SocialService } from '../social/social.service';
import { MATCHES_A_DAY, RobotsStore } from './internal/robots-store';
import { RobotsModule } from './robots.module';
import { RobotsService } from './robots.service';

/**
 * The robots at work against the database (T-2361, D-610 points 4 and 5). The
 * matches stand years ahead, on days no other spec uses, in a competition the
 * list puts first, and the robots' clock stands beside them.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
/** A day of this run's own, between 2032 and 2051. */
const DAY = new Date(Date.UTC(2032, 0, 1) + (Date.now() % 7300) * 86_400_000);
const at = (hours: number): Date => new Date(DAY.getTime() + hours * 3_600_000);

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the robots at work', () => {
  let app: TestingModule;
  let pool: Pool;
  let robots: RobotsService;
  let predictions: PredictionsService;
  const competition = randomUUID();
  const season = randomUUID();
  const [strong, weak, fresh, other] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const teams = [strong, weak, fresh, other];
  const fixtures: string[] = [];
  const names = ['homeside', 'form', 'skeptic', 'coin'];
  const ids: Record<string, string> = {};
  let person = '';

  async function match(
    kickoff: Date,
    home: string,
    away: string,
    score: [number, number] | null = null,
  ): Promise<string> {
    const id = randomUUID();
    fixtures.push(id);
    await pool.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status) VALUES ($1, $2, $3, $4)`,
      [id, season, kickoff, score === null ? 'scheduled' : 'finished'],
    );
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, side, team_id)
       VALUES ($1, 'home', $2), ($1, 'away', $3)`,
      [id, home, away],
    );
    if (score !== null)
      await pool.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', $2, $3)`,
        [id, ...score],
      );
    return id;
  }
  const calls = async (fixtureId: string) =>
    (
      await pool.query<{
        robot_id: string;
        outcome: string;
        reason: string | null;
        said_en: string | null;
        said_fa: string | null;
        prediction_id: string | null;
      }>(`SELECT * FROM robot_call WHERE fixture_id = $1`, [fixtureId])
    ).rows;
  const callOf = async (name: string, fixtureId: string) =>
    (await calls(fixtureId)).find((call) => call.robot_id === ids[name]);
  /** Ticks until this run's robots owe nothing. */
  async function work(now: Date): Promise<void> {
    robots.setClock(() => now);
    for (let i = 0; i < 20; i += 1) if ((await robots.tick()).matches === 0) return;
    throw new Error('the robots never finished');
  }

  beforeAll(async () => {
    app = await Test.createTestingModule({ imports: [DatabaseModule, RobotsModule] }).compile();
    await app.init();
    robots = app.get(RobotsService);
    predictions = app.get(PredictionsService, { strict: false });
    pool = new Pool({ connectionString: DATABASE_URL });
    await pool.query(
      `INSERT INTO competition (id, name, kind, scope, gender, display_order)
       VALUES ($1, $2, 'league', 'international', 'men', 1)`,
      [competition, `Robots at work ${RUN}`],
    );
    await pool.query(
      `INSERT INTO season (id, competition_id, label, start_date, end_date)
       VALUES ($1, $2, $3, $4, $5)`,
      [season, competition, `robots-${RUN}`, at(-24 * 200), at(24 * 100)],
    );
    for (const [i, id] of teams.entries())
      await pool.query(`INSERT INTO team (id, name, kind, gender) VALUES ($1, $2, 'club', 'men')`, [
        id,
        `Robots ${RUN} ${i}`,
      ]);
    // Twelve matches: one side wins them all, home and away.
    for (let i = 0; i < 12; i += 1)
      await match(
        at(-24 * (60 - i)),
        i % 2 === 0 ? strong : weak,
        i % 2 === 0 ? weak : strong,
        i % 2 === 0 ? [2, 0] : [0, 1],
      );
    for (const name of names) {
      const id = await insertRobot(pool, `${name}${RUN}`);
      ids[name] = id;
      await pool.query(`INSERT INTO robot (user_id, acting) VALUES ($1, true)`, [id]);
      await pool.query(
        `INSERT INTO robot_rule (robot_id, version, rule_en, rule_fa) VALUES ($1, 1, 'Rule.', 'قاعده.')`,
        [id],
      );
    }
    // Two specs may not share the username `agent-form`, so the names are given here.
    vi.spyOn(app.get(RobotsStore, { strict: false }), 'acting').mockImplementation(async () =>
      names.map((name) => ({ id: ids[name]!, name, version: 1 })),
    );
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO user_account
         (username, display_name, email, country_id, preferred_language, timezone, accepted_rules_at)
       SELECT $1, 'Robots spec', $2, id, 'en', 'UTC', now() FROM country ORDER BY id LIMIT 1 RETURNING id`,
      [`rw_${RUN}`, `rw_${RUN}@example.test`],
    );
    person = rows[0]!.id;
  });

  beforeEach(async () => {
    // The hour's ceiling is a robot's as it is a person's; the spec does many hours' work in one.
    await pool.query(`DELETE FROM rate_window WHERE user_id = ANY($1::uuid[])`, [
      Object.values(ids),
    ]);
  });

  afterAll(async () => {
    if (pool === undefined) return;
    const accounts = [...Object.values(ids), person].filter((id) => id !== '');
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM robot_call WHERE robot_id = ANY($1::uuid[])`, [accounts]);
      await client.query(`DELETE FROM robot_facts WHERE fixture_id = ANY($1::uuid[])`, [fixtures]);
      await client.query(`DELETE FROM robot_rule WHERE robot_id = ANY($1::uuid[])`, [accounts]);
      await client.query(
        `DELETE FROM prediction_version WHERE prediction_id IN
           (SELECT id FROM user_prediction WHERE user_id = ANY($1::uuid[]))`,
        [accounts],
      );
    });
    await pool.query(`DELETE FROM user_prediction WHERE user_id = ANY($1::uuid[])`, [accounts]);
    await pool.query(`DELETE FROM robot WHERE user_id = ANY($1::uuid[])`, [accounts]);
    await pool.query(`DELETE FROM rate_window WHERE user_id = ANY($1::uuid[])`, [accounts]);
    await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [accounts]);
    await pool.query(`DELETE FROM fixture WHERE season_id = $1`, [season]);
    await pool.query(`DELETE FROM season WHERE id = $1`, [season]);
    await pool.query(`DELETE FROM competition WHERE id = $1`, [competition]);
    await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [teams]);
    await pool.end();
    await app.close();
  });

  it('answer once on a match a day ahead, each by its rule, and tell nobody', async () => {
    const friends = vi.spyOn(app.get(SocialService, { strict: false }), 'friendIds');
    const id = await match(at(23), strong, weak);
    await work(at(0));

    const form = await callOf('form', id);
    expect(form).toMatchObject({ outcome: 'picked', reason: null });
    expect(form?.said_en).toBeTruthy();
    expect(form?.said_fa).toMatch(/[\u0600-\u06ff]/);
    expect((await predictions.own(ids['form']!, id))?.latest).toMatchObject({
      outcome: 'home',
      score: { home: 2, away: 1 },
      confidence: 3,
      reason_tags: ['form'],
      explanation: null,
    });
    expect((await predictions.own(ids['skeptic']!, id))?.latest).toMatchObject({ confidence: 4 });
    expect(await calls(id)).toHaveLength(names.length);

    // A second round, and an hour later, change nothing.
    const before = await calls(id);
    await work(at(0));
    await work(at(1));
    expect(await calls(id)).toEqual(before);
    const { rows } = await pool.query<{ versions: string }>(
      `SELECT count(*) AS versions FROM prediction_version v JOIN user_prediction p ON p.id = v.prediction_id
        WHERE p.fixture_id = $1`,
      [id],
    );
    expect(Number(rows[0]!.versions)).toBe(names.length);
    expect(friends).not.toHaveBeenCalled();
    friends.mockRestore();
  });

  it('gather the facts once, and the same pick comes out of them again', async () => {
    const id = await match(at(25), weak, strong);
    await work(at(2));
    const { rows } = await pool.query<{ facts: Record<string, unknown>; shape: number }>(
      `SELECT facts, shape FROM robot_facts WHERE fixture_id = $1`,
      [id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.facts).toMatchObject({
      fixture_id: id,
      neutral: false,
      home: { rank: 2, seen: 12, recent: expect.arrayContaining([{ scored: 0, conceded: 2 }]) },
      away: { rank: 1, seen: 12 },
    });
    expect((await predictions.own(ids['form']!, id))?.latest.score).toEqual({ home: 1, away: 2 });
  });

  it('pass with the reason when there is too little to go on', async () => {
    const id = await match(at(26), fresh, other);
    await work(at(3));
    expect(await callOf('form', id)).toMatchObject({
      outcome: 'passed',
      reason: 'too_few_matches',
      prediction_id: null,
    });
    expect(await predictions.own(ids['form']!, id)).toBeNull();
    // Homeside and Coin need no facts.
    expect(await callOf('homeside', id)).toMatchObject({ outcome: 'picked' });
  });

  it('write down a match that came up too late, and never predict it', async () => {
    const id = await match(at(30.5), strong, weak);
    await work(at(30));
    for (const name of names)
      expect(await callOf(name, id)).toMatchObject({ outcome: 'missed', reason: 'late' });
    expect(await predictions.own(ids['homeside']!, id)).toBeNull();
  });

  it('leave alone a match more than a day away, and one from before they were started', async () => {
    const far = await match(at(24 * 4 + 1), strong, weak);
    await work(at(24 * 3));
    expect(await calls(far)).toEqual([]);

    const old = await match(new Date(Date.now() - 3_600_000), strong, weak);
    robots.setClock(() => new Date());
    await robots.tick();
    expect(await calls(old)).toEqual([]);
  });

  it('answer on the first forty matches of a day and no more', async () => {
    const day = 24 * 10;
    const many: string[] = [];
    for (let i = 0; i < MATCHES_A_DAY + 3; i += 1)
      many.push(await match(at(day + 12), strong, weak));
    const store = app.get(RobotsStore, { strict: false });
    const owed = await store.owed(Object.values(ids), at(day), 100);
    const ours = owed.filter((one) => many.includes(one.fixture_id));
    expect(ours).toHaveLength(MATCHES_A_DAY);
  });

  it('the way in for a robot refuses a person, and a match that has begun', async () => {
    const body = { outcome: 'home', score: { home: 2, away: 1 }, confidence: 3 };
    const id = await match(at(24 * 12), strong, weak);
    expect(await predictions.submitAsRobot(person, id, body)).toEqual({ kind: 'not_a_robot' });
    expect(await predictions.own(person, id)).toBeNull();

    const begun = await match(new Date(Date.now() - 60_000), strong, weak);
    expect((await predictions.submitAsRobot(ids['homeside']!, begun, body)).kind).toBe('locked');
    // The database refuses it by its own clock, should the service's be behind.
    const clock = vi.spyOn(predictions, 'clock').mockReturnValue(new Date(Date.now() - 86_400_000));
    expect((await predictions.submitAsRobot(ids['homeside']!, begun, body)).kind).toBe('locked');
    clock.mockRestore();
  });
});
