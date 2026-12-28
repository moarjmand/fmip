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
import { RULES } from './internal/rules';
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
  const names = ['homeside', 'form', 'skeptic', 'coin', 'memory'];
  const [cup, ground, far] = [randomUUID(), randomUUID(), randomUUID()];
  const ids: Record<string, string> = {};
  let person = '';

  async function match(
    kickoff: Date,
    home: string,
    away: string,
    score: [number, number] | null = null,
    of: { round?: string; stage?: string; venue?: string; heard?: Date } = {},
  ): Promise<string> {
    const id = randomUUID();
    fixtures.push(id);
    await pool.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status, round, stage_id, venue_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        season,
        kickoff,
        score === null ? 'scheduled' : 'finished',
        of.round ?? 'Regular Season - 1',
        of.stage ?? null,
        of.venue ?? null,
        of.heard ?? new Date(),
      ],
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
  /** Ticks until this run's robots have nothing left to do. */
  async function work(now: Date): Promise<void> {
    robots.setClock(() => now);
    for (let i = 0; i < 20; i += 1) {
      const { picked, passed, missed } = await robots.tick();
      if (picked + passed + missed === 0) return;
    }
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
    await pool.query(
      `INSERT INTO stage (id, season_id, name, kind, sort_order) VALUES ($1, $2, 'Cup', 'knockout', 1)`,
      [cup, season],
    );
    for (const [i, id] of [ground, far].entries())
      await pool.query(`INSERT INTO venue (id, name) VALUES ($1, $2)`, [id, `Robots ${RUN} ${i}`]);
    for (const [i, id] of teams.entries())
      await pool.query(
        `INSERT INTO team (id, name, kind, gender, home_venue_id) VALUES ($1, $2, 'club', 'men', $3)`,
        [id, `Robots ${RUN} ${i}`, id === other ? far : null],
      );
    // Twelve matches: one side wins them all, home and away.
    for (let i = 0; i < 12; i += 1)
      await match(
        at(-24 * (60 - i)),
        i % 2 === 0 ? strong : weak,
        i % 2 === 0 ? weak : strong,
        i % 2 === 0 ? [2, 0] : [0, 1],
        i === 10 ? { venue: ground } : {},
      );
    await pool.query(
      `INSERT INTO fixture_stat (participant_id, metric, value)
       SELECT id, 'expected_goals', CASE team_id WHEN $2 THEN 1.9 ELSE 0.4 END
         FROM fixture_participant WHERE fixture_id = $1`,
      [fixtures.at(-1), strong],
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
    await pool.query(`DELETE FROM stage WHERE id = $1`, [cup]);
    await pool.query(`DELETE FROM season WHERE id = $1`, [season]);
    await pool.query(`DELETE FROM competition WHERE id = $1`, [competition]);
    await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [teams]);
    await pool.query(`DELETE FROM venue WHERE id = ANY($1::uuid[])`, [[ground, far]]);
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
      home_team_id: weak,
      away_team_id: strong,
      at_home: true,
      kickoff_at: at(25).toISOString(),
      home: { rank: 2, seen: 12 },
      away: { rank: 1, seen: 12, last_match_at: at(23).toISOString() },
      // Five of the twelve, as the side at home this time saw them: lost, every one.
      meetings: [
        { scored: 0, conceded: 1 },
        { scored: 0, conceded: 2 },
        { scored: 0, conceded: 1 },
        { scored: 0, conceded: 2 },
        { scored: 0, conceded: 1 },
      ],
    });
    const { recent } = rows[0]!.facts['home'] as { recent: unknown[] };
    expect(recent).toHaveLength(10);
    // Only the newest of them was measured.
    expect(recent[0]).toEqual({ scored: 0, conceded: 1, xg: 0.4, xg_against: 1.9 });
    expect(recent[1]).toEqual({ scored: 0, conceded: 2, xg: null, xg_against: null });
    expect((await predictions.own(ids['form']!, id))?.latest.score).toEqual({ home: 1, away: 2 });
  });

  /** What `fixture-turn.mjs` leaves of the two sides. */
  const turnRound = async (id: string, home: string, away: string): Promise<void> => {
    await pool.query(`DELETE FROM fixture_participant WHERE fixture_id = $1`, [id]);
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, side, team_id)
       VALUES ($1, 'home', $2), ($1, 'away', $3)`,
      [id, home, away],
    );
  };

  it('make no pick on a match turned round while they answer on it', async () => {
    const id = await match(at(24 * 44 + 12), strong, weak);
    const real = predictions.submitAsRobot.bind(predictions);
    // The tick has read the sides; the turn is through before the first pick is written.
    const turning = vi
      .spyOn(predictions, 'submitAsRobot')
      .mockImplementationOnce(async (...asked) => {
        await turnRound(id, weak, strong);
        return real(...asked);
      });
    await work(at(24 * 44));
    turning.mockRestore();
    const answers = await calls(id);
    expect(answers).toHaveLength(names.length);
    expect(answers.filter((one) => one.outcome === 'picked')).toEqual([]);
    expect(await callOf('homeside', id)).toMatchObject({
      outcome: 'missed',
      reason: 'sides_turned',
    });
    for (const name of names) expect(await predictions.own(ids[name]!, id)).toBeNull();
  });

  it('make no pick on facts of a match that was turned round since', async () => {
    const day = 24 * 40;
    const id = await match(at(day + 12), strong, weak);
    // One robot answers, and the match is turned before the others do (T-2392).
    const store = app.get(RobotsStore, { strict: false });
    vi.mocked(store.acting).mockImplementationOnce(async () => [
      { id: ids['homeside']!, name: 'homeside', version: 1 },
    ]);
    robots.setClock(() => at(day));
    await robots.tick();
    const answered = await calls(id);
    expect(answered).toHaveLength(1);
    await turnRound(id, weak, strong);
    await work(at(day + 1));
    expect(await calls(id)).toHaveLength(names.length);
    expect(await callOf('homeside', id)).toEqual(answered[0]);
    for (const name of names.filter((one) => one !== 'homeside')) {
      expect(await callOf(name, id)).toMatchObject({
        outcome: 'missed',
        reason: 'sides_turned',
        prediction_id: null,
      });
      expect(await predictions.own(ids[name]!, id)).toBeNull();
    }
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
    expect(await callOf('memory', id)).toMatchObject({ reason: 'too_few_meetings' });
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

  it('count the ground only where something says whose it is', async () => {
    const day = 24 * 6;
    const store = app.get(RobotsStore, { strict: false });
    // The semi-final of a cup on somebody else's ground, which nobody marked, vouches for nothing.
    await match(at(day - 30), strong, weak, [1, 0], { stage: cup, venue: far });
    await match(at(day - 29), strong, weak, [1, 0], { round: 'Semi-finals', venue: far });
    // A league's final comes with no stage, a cup's with one; neither names a home.
    const final = await match(at(day + 12), strong, weak, null, { round: 'Final' });
    const elsewhere = await match(at(day + 13), weak, strong, null, { stage: cup, venue: ground });
    const theirs = await match(at(day + 14), strong, weak, null, { stage: cup, venue: ground });
    const round = await match(at(day + 15), weak, strong);
    const marked = await match(at(day + 16), strong, weak, null, { venue: ground });
    const cupFinal = await match(at(day + 17), strong, weak, null, { stage: cup, venue: far });
    // The ground our records call the club's own.
    const own = await match(at(day + 18), other, weak, null, { stage: cup, venue: far });
    await pool.query(`UPDATE fixture SET is_neutral_venue = true WHERE id = $1`, [marked]);

    const owed = await store.owed(Object.values(ids), at(day), 100);
    const home = new Map(owed.map((one) => [one.fixture_id, one.at_home]));
    expect(
      [final, elsewhere, theirs, round, marked, cupFinal, own].map((id) => home.get(id)),
    ).toEqual([null, null, true, true, false, null, true]);
    await work(at(day));
    expect(await callOf('homeside', final)).toMatchObject({
      outcome: 'passed',
      reason: 'ground_not_known',
    });
    expect(await callOf('homeside', marked)).toMatchObject({ reason: 'neutral_ground' });
  });

  it('read a match as its own page does: extra time counts, a shoot-out never', async () => {
    const day = 24 * 8;
    const long = await match(at(day - 40), fresh, other, [1, 1], { stage: cup });
    const kicks = await match(at(day - 20), other, fresh, [0, 0], { stage: cup });
    await pool.query(
      `INSERT INTO fixture_score (fixture_id, kind, home, away)
       VALUES ($1, 'current', 1, 2), ($2, 'current', 0, 0), ($2, 'penalties', 4, 3)`,
      [long, kicks],
    );
    const store = app.get(RobotsStore, { strict: false });
    const recent = await store.recent([fresh, other], at(day));
    const met = [
      { scored: 0, conceded: 0 },
      { scored: 1, conceded: 2 },
    ];
    expect(recent.get(fresh)).toMatchObject(met);
    expect(recent.get(fresh)).toHaveLength(2);
    expect(recent.get(other)?.[1]).toMatchObject({ scored: 2, conceded: 1 });
    expect(await store.meetings(fresh, other, at(day))).toEqual(met);
    // A strength moves by what a pick is settled by, the score after ninety minutes.
    const result = (await store.results(at(day))).filter((one) => one.home_team_id === fresh);
    expect(result).toMatchObject([{ home_goals: 1, away_goals: 1 }]);
  });

  it('answer the matches still in time first, whatever was slept through', async () => {
    const day = 24 * 14;
    const slept: string[] = [];
    for (let i = 0; i < 5; i += 1) slept.push(await match(at(day - 3 + i / 2), strong, weak));
    const ahead = await match(at(day + 1.5), strong, weak);
    robots.setClock(() => at(day));
    expect(await robots.tick()).toMatchObject({ matches: 1, missed: 5 * names.length });
    expect(await callOf('form', ahead)).toMatchObject({ outcome: 'picked' });
    for (const id of slept)
      expect(await callOf('form', id)).toMatchObject({ outcome: 'missed', reason: 'late' });
  });

  it('do not call a miss what was never theirs to answer', async () => {
    const day = 24 * 18;
    const many: string[] = [];
    for (let i = 0; i < MATCHES_A_DAY; i += 1) many.push(await match(at(day + 12), strong, weak));
    // The forty-first, until one is put off half an hour before it begins.
    const next = await match(at(day + 12.1), strong, weak);
    const store = app.get(RobotsStore, { strict: false });
    const late = async () =>
      (await store.late(Object.values(ids), at(day + 12), 100)).map((one) => one.fixture_id);
    expect(await late()).not.toContain(next);
    await pool.query(`UPDATE fixture SET status = 'postponed' WHERE id = $1`, [many[0]]);
    expect(await late()).not.toContain(next);
    expect(await late()).toContain(many[1]);
    await pool.query(`UPDATE fixture SET status = 'cancelled' WHERE id = ANY($1::uuid[])`, [
      [...many, next],
    ]);

    // One the feed first told us of when it was about to begin.
    const sudden = await match(at(day + 24), strong, weak, null, { heard: at(day + 23.5) });
    expect(
      (await store.late(Object.values(ids), at(day + 24), 100)).map((one) => one.fixture_id),
    ).not.toContain(sudden);
  });

  it('do the rest when one robot or one match fails, and only then fail', async () => {
    const day = 24 * 22;
    const store = app.get(RobotsStore, { strict: false });
    const first = await match(at(day + 12), strong, weak);
    const second = await match(at(day + 13), weak, strong);
    const real = predictions.submitAsRobot.bind(predictions);
    const broken = vi
      .spyOn(predictions, 'submitAsRobot')
      .mockImplementation(async (robotId, fixtureId, ...rest) => {
        if (robotId === ids['form'] || fixtureId === first) throw new Error('a fault of the spec');
        return real(robotId, fixtureId, ...rest);
      });
    robots.setClock(() => at(day));
    await expect(robots.tick()).rejects.toThrow(/6 failure\(s\).*a fault of the spec/);
    expect(await calls(first)).toEqual([]);
    expect(await callOf('homeside', second)).toMatchObject({ outcome: 'picked' });
    expect(await callOf('form', second)).toBeUndefined();
    broken.mockRestore();
    // The next look owes what is left, and nothing twice.
    await work(at(day));
    expect(await calls(first)).toHaveLength(names.length);
    expect(await calls(second)).toHaveLength(names.length);
    expect(await store.owed(Object.values(ids), at(day), 100)).toEqual([]);
  });

  it('say nothing in the name of a rule this code does not have', async () => {
    const day = 24 * 26;
    const id = await match(at(day + 12), strong, weak);
    const acting = vi
      .spyOn(app.get(RobotsStore, { strict: false }), 'acting')
      .mockResolvedValue(
        names.map((name) => ({ id: ids[name]!, name, version: name === 'form' ? 2 : 1 })),
      );
    robots.setClock(() => at(day));
    await expect(robots.tick()).rejects.toThrow('form: its rule is version 2, this code has 1');
    expect(await callOf('form', id)).toBeUndefined();
    expect(await callOf('homeside', id)).toMatchObject({ outcome: 'picked' });
    acting.mockImplementation(async () =>
      names.map((name) => ({ id: ids[name]!, name, version: 1 })),
    );
    await work(at(day));
    expect(await callOf('form', id)).toMatchObject({ outcome: 'picked' });
  });

  it('write down a pick whose note was lost, and not as a miss', async () => {
    const day = 24 * 30;
    const id = await match(at(day + 12), strong, weak);
    const store = app.get(RobotsStore, { strict: false });
    const lost = vi.spyOn(store, 'picked').mockRejectedValue(new Error('the connection went'));
    robots.setClock(() => at(day));
    await expect(robots.tick()).rejects.toThrow('the connection went');
    lost.mockRestore();
    expect(await callOf('homeside', id)).toBeUndefined();
    const pick = await predictions.own(ids['homeside']!, id);
    expect(pick).not.toBeNull();

    // A rule that no longer makes that pick does not put its version to it.
    const homeside = RULES['homeside']!;
    const other = vi.spyOn(homeside, 'judge').mockReturnValue({ pass: 'neutral_ground' });
    robots.setClock(() => at(day + 11.5));
    await expect(robots.tick()).rejects.toThrow('this version of the rule does not make it');
    expect(await callOf('homeside', id)).toBeUndefined();
    other.mockRestore();

    await work(at(day + 11.5));
    expect(await callOf('homeside', id)).toMatchObject({
      outcome: 'picked',
      reason: null,
      prediction_id: pick!.id,
    });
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
    expect(await predictions.submitAsRobot(person, id, body, strong)).toEqual({
      kind: 'not_a_robot',
    });
    expect(await predictions.own(person, id)).toBeNull();

    const begun = await match(new Date(Date.now() - 60_000), strong, weak);
    const toBegun = () => predictions.submitAsRobot(ids['homeside']!, begun, body, strong);
    expect((await toBegun()).kind).toBe('locked');
    // The database refuses it by its own clock, should the service's be behind.
    const clock = vi.spyOn(predictions, 'clock').mockReturnValue(new Date(Date.now() - 86_400_000));
    expect((await toBegun()).kind).toBe('locked');
    clock.mockRestore();
  });
});
