import { randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type {
  ApiError,
  ConsoleMe,
  ConsoleRobotResponse,
  ConsoleRobotsChangedResponse,
  AgainstRobotsResponse,
  ConsoleRobotsResponse,
  MatchRobotsResponse,
  PredictionHistoryResponse,
  RobotResponse,
  RobotsResponse,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseModule, PG_POOL } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { insertRobot } from '../../testing/robot';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { ConsoleAudit } from '../agents-console/console-audit.service';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { PostgresConsoleStore } from '../agents-console/internal/console-store';
import {
  DEFAULT_IDENTITY_OPTIONS,
  IDENTITY_OPTIONS,
  IdentityService,
  hashPassword,
} from '../identity/identity.service';
import { SettlementService } from '../predictions/settlement.service';
import { RobotsStore } from '../robots/internal/robots-store';
import { RobotsService } from '../robots/robots.service';
import { RobotsDeskService } from '../robots/robots-desk.service';
import { ConsoleRobotsModule } from './console-robots.module';

/**
 * T-2363 (D-615) against the real schema: what the console shows of the
 * robots, and its switches. The robots' tables are this suite's own, first on
 * the `search_path`, so that "all of them" is never another suite's; its
 * matches stand years ahead, and the robots' clock beside them.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const SCHEMA = `t2363_${RUN}`;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const OWN_TABLES = ['robot', 'robot_rule', 'robot_facts', 'robot_call'];
const OWNER: ConsoleMe = {
  id: randomUUID(),
  username: `cr_${RUN}_owner`,
  display_name: 'O',
  owner: true,
};
/** A day of this run's own, between 2052 and 2071. */
const DAY = new Date(Date.UTC(2052, 0, 1) + (Date.now() % 7300) * 86_400_000);
const at = (hours: number): Date => new Date(DAY.getTime() + hours * 3_600_000);
const WHY = 'The spec says so.';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'the robots on the console',
  () => {
    let app: NestFastifyApplication;
    let pool: Pool;
    let store: PostgresConsoleStore;
    let robots: RobotsService;
    let as: ConsoleMe | null = OWNER;
    const [admin, member] = [`cr_${RUN}_boss`, `cr_${RUN}_member`];
    const siteIds: string[] = [];
    const names = ['coin', 'homeside', 'wall'].map((rule) => `${rule}${RUN}`);
    const [coin, homeside, wall] = names as [string, string, string];
    const ids: Record<string, string> = {};
    const [competition, season, home, away] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];

    const get = (path = '') => app.inject({ method: 'GET', url: `/console/robots${path}` });
    const post = (path: string, payload: object = { reason: WHY }) =>
      app.inject({ method: 'POST', url: `/console/robots/${path}`, payload });
    const list = async () => (await get()).json<ConsoleRobotsResponse>().robots;
    /** What a visitor is told, signed in to nothing. */
    const visited = async () =>
      (await app.inject({ method: 'GET', url: '/robots' })).json<RobotsResponse>().robots;
    const one = async (name: string, query = '') =>
      (await get(`/${name}${query}`)).json<ConsoleRobotResponse>();
    const answers = async () =>
      (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM robot_call`)).rows[0]!.n;
    const tick = (now: Date) => {
      robots.setClock(() => now);
      return robots.tick();
    };
    const siteAudit = async () =>
      (
        await pool.query<Record<string, unknown>>(
          `SELECT action, target_id, reason, previous, next FROM audit_log
          WHERE actor_id = $1 ORDER BY created_at, target_id`,
          [siteIds[0]],
        )
      ).rows;
    const consoleAudit = async () =>
      (
        await pool.query<Record<string, unknown>>(
          `SELECT action, target_type, target_id, reason, previous, next FROM console_audit
          WHERE actor_id = $1 ORDER BY created_at, id`,
          [OWNER.id],
        )
      ).rows;

    async function match(kickoff: Date): Promise<string> {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status, round)
       VALUES ($1, $2, $3, 'scheduled', 'Regular Season - 1')`,
        [id, season, kickoff],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, side, team_id)
       VALUES ($1, 'home', $2), ($1, 'away', $3)`,
        [id, home, away],
      );
      return id;
    }

    /** The robots' picks and the member's, what came of them, and the matches they were of. */
    async function clearMatches(): Promise<void> {
      const accounts = [...Object.values(ids), ...siteIds];
      await withTriggersOff(pool, async (client) => {
        for (const table of ['settlement', 'prediction_version'])
          await client.query(
            `DELETE FROM ${table} WHERE prediction_id IN
               (SELECT id FROM user_prediction WHERE user_id = ANY($1::uuid[]))`,
            [accounts],
          );
        await client.query(
          `DELETE FROM settlement_run WHERE fixture_id IN (SELECT id FROM fixture WHERE season_id = $1)`,
          [season],
        );
      });
      await pool.query(`DELETE FROM user_prediction WHERE user_id = ANY($1::uuid[])`, [accounts]);
      await pool.query(`DELETE FROM fixture WHERE season_id = $1`, [season]);
    }

    beforeAll(async () => {
      vi.stubEnv('INGESTION_SCHEDULE', '');
      const setup = new Pool({ connectionString: DATABASE_URL });
      await setup.query(`CREATE SCHEMA ${SCHEMA}`);
      for (const table of OWN_TABLES)
        await setup.query(`CREATE TABLE ${SCHEMA}.${table} (LIKE public.${table} INCLUDING ALL)`);
      // `LIKE` gives a unique key a name of its own, and the store names this one.
      await setup.query(
        `ALTER TABLE ${SCHEMA}.robot_facts
         RENAME CONSTRAINT robot_facts_fixture_id_shape_key TO robot_facts_once`,
      );
      await setup.query(
        `CREATE TRIGGER robot_set_updated_at BEFORE UPDATE ON ${SCHEMA}.robot
         FOR EACH ROW EXECUTE FUNCTION set_updated_at()`,
      );
      await setup.end();
      pool = new Pool({
        connectionString: DATABASE_URL,
        options: `-c search_path=${SCHEMA},public`,
      });
      const module = await Test.createTestingModule({
        imports: [DatabaseModule, ConsoleRobotsModule],
      })
        .overrideProvider(PG_POOL)
        .useValue(pool)
        .overrideProvider(CONSOLE_OPTIONS)
        .useValue({ secret: 'console-robots-secret-'.repeat(3), cookieSecure: false })
        .overrideProvider(IDENTITY_OPTIONS)
        .useValue({
          ...DEFAULT_IDENTITY_OPTIONS,
          sessionSecret: 'test-secret-'.repeat(4),
          webBaseUrl: 'https://site.test',
          cookieSecure: false,
        })
        .overrideProvider(ConsoleSessions)
        .useValue({ person: async () => as })
        .compile();
      app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      store = app.get(PostgresConsoleStore, { strict: false });
      robots = app.get(RobotsService, { strict: false });
      // The names here end with this run's letters; the rules are kept under the plain word.
      const robotsStore = app.get(RobotsStore, { strict: false });
      const acting = robotsStore.acting.bind(robotsStore);
      vi.spyOn(robotsStore, 'acting').mockImplementation(async () =>
        (await acting()).map((robot) => ({ ...robot, name: robot.name.slice(0, -RUN.length) })),
      );

      await pool.query(
        `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, 'O', $3)`,
        [OWNER.id, OWNER.username, await hashPassword('a console password for the spec')],
      );
      for (const username of [admin, member])
        siteIds.push(
          (
            await pool.query<{ id: string }>(
              `INSERT INTO user_account
               (username, display_name, email, country_id, preferred_language, timezone, accepted_rules_at)
             VALUES ($1, $1, $2, $3, 'en', 'UTC', now()) RETURNING id`,
              [username, `${username}@example.test`, ENGLAND],
            )
          ).rows[0]!.id,
        );
      await pool.query(
        `INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'test')`,
        [siteIds[0]],
      );
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender, display_order)
       VALUES ($1, $2, 'league', 'international', 'men', 1)`,
        [competition, `Console robots ${RUN}`],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date)
       VALUES ($1, $2, $3, $4, $5)`,
        [season, competition, `console-robots-${RUN}`, at(-24 * 200), at(24 * 100)],
      );
      for (const [i, id] of [home, away].entries())
        await pool.query(
          `INSERT INTO team (id, name, kind, gender) VALUES ($1, $2, 'club', 'men')`,
          [id, `Console robots ${RUN} ${i}`],
        );
      for (const name of names) ids[name] = await insertRobot(pool, name);
    }, 60_000);

    /** Every robot as it was: answering, shown, its rule in one version, no answer given. */
    beforeEach(async () => {
      as = OWNER;
      for (const table of OWN_TABLES) await pool.query(`TRUNCATE ${SCHEMA}.${table}`);
      await clearMatches();
      await withTriggersOff(pool, async (client) => {
        await client.query(`DELETE FROM console_audit WHERE actor_id = $1`, [OWNER.id]);
        await client.query(`DELETE FROM audit_log WHERE actor_id = $1`, [siteIds[0]]);
      });
      for (const id of Object.values(ids)) {
        await pool.query(`INSERT INTO robot (user_id, acting) VALUES ($1, true)`, [id]);
        await pool.query(
          `INSERT INTO robot_rule (robot_id, version, rule_en, rule_fa) VALUES ($1, 1, 'Rule.', 'قاعده.')`,
          [id],
        );
      }
      await pool.query(`UPDATE user_account SET status = 'active' WHERE id = ANY($1::uuid[])`, [
        Object.values(ids),
      ]);
      await store.linkMember(OWNER.username, admin, 'spec', 'spec');
    });

    afterAll(async () => {
      vi.unstubAllEnvs();
      if (app === undefined) return;
      const accounts = [...Object.values(ids), ...siteIds];
      await clearMatches();
      await withTriggersOff(pool, async (client) => {
        await client.query(`DELETE FROM console_audit WHERE actor_id = $1 OR target_id = $2`, [
          OWNER.id,
          OWNER.id,
        ]);
        await client.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [accounts]);
      });
      await pool.query(`DROP SCHEMA ${SCHEMA} CASCADE`);
      await pool.query(`DELETE FROM rate_window WHERE user_id = ANY($1::uuid[])`, [accounts]);
      await pool.query(`DELETE FROM console_user WHERE id = $1`, [OWNER.id]);
      await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [accounts]);
      await pool.query(`DELETE FROM season WHERE id = $1`, [season]);
      await pool.query(`DELETE FROM competition WHERE id = $1`, [competition]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[home, away]]);
      await app.close();
      await pool.end().catch(() => undefined);
    }, 60_000);

    it('is for a console session alone', async () => {
      as = null;
      const refused = [
        await get(),
        await get(`/${coin}`),
        await get('/nobody'),
        await post('all/stop'),
        await post(`${coin}/start`, {}),
        await post('all/hide', {}),
      ];
      for (const answer of refused) {
        expect(answer.statusCode).toBe(401);
        expect(answer.json<ApiError>().error).toBe('unauthenticated');
      }
      as = OWNER;
      expect((await list()).every((robot) => robot.acting && robot.shown)).toBe(true);
    });

    it('says there is none until the command has made them', async () => {
      for (const table of OWN_TABLES) await pool.query(`TRUNCATE ${SCHEMA}.${table}`);
      expect((await get()).json()).toMatchObject({
        acting: 'ready',
        robots: [],
        looked_at: null,
        overdue: { matches: 0, robots: [] },
      });
      expect((await post('all/stop')).statusCode).toBe(404);
      expect(await consoleAudit()).toEqual([]);
    });

    it('says which matches wait too long, and for which robot, but not of one that is off', async () => {
      const desk = app.get(RobotsDeskService, { strict: false });
      const overdue = async (now: Date) => (await desk.overview(now)).overdue;
      const none = { matches: 0, robots: [] };
      await match(at(20));
      await match(at(23));
      // They come up a day ahead, and are answered in the first hours after that.
      expect(await overdue(at(-1))).toEqual(none);
      expect(await overdue(at(1))).toEqual({ matches: 1, robots: [coin, homeside, wall].sort() });
      await post(`${wall}/stop`);
      expect(await overdue(at(4))).toEqual({ matches: 2, robots: [coin, homeside].sort() });
      // Too late for the first one: it is missed now, and no longer waited for.
      expect(await overdue(at(19.5))).toEqual({ matches: 1, robots: [coin, homeside].sort() });
      await tick(at(19.5));
      expect(await overdue(at(19.5))).toEqual(none);
    });

    it('gives a robot just started, and a match that came late, the same hours', async () => {
      const desk = app.get(RobotsDeskService, { strict: false });
      const waiting = async (now: Date) => (await desk.overview(now)).overdue.robots;
      const late = await match(at(20));
      // An update would stamp the hour of the test, which is years before the match.
      await pool.query(`DELETE FROM robot WHERE user_id = $1`, [ids[wall]]);
      await pool.query(`INSERT INTO robot (user_id, acting, updated_at) VALUES ($1, true, $2)`, [
        ids[wall],
        at(-2),
      ]);
      expect(await waiting(at(2))).toEqual([coin, homeside].sort());
      expect(await waiting(at(4))).toEqual([coin, homeside, wall].sort());

      await pool.query(`UPDATE fixture SET created_at = $2 WHERE id = $1`, [late, at(5)]);
      expect(await waiting(at(9))).toEqual([]);
      expect(await waiting(at(11))).toEqual([coin, homeside, wall].sort());
    });

    it('shows a robot by its rule, and its record out of its own answers', async () => {
      const [first] = await list();
      expect(first).toEqual({
        name: coin,
        username: `agent-${coin}`,
        display_name: 'Spec robot',
        acting: true,
        shown: true,
        rule: { version: 1, en: 'Rule.', fa: 'قاعده.', since: expect.any(String) },
        record: {
          picked: 0,
          passed: 0,
          missed: 0,
          settled: 0,
          void: 0,
          outcome_right: 0,
          score_right: 0,
        },
        last_answer_at: null,
        switched_at: expect.any(String),
        last_change: null,
      });

      // No side has a match behind it: Homeside and Coin need none, Wall passes.
      const [played, off, open] = [await match(at(20)), await match(at(21)), await match(at(22))];
      expect(await tick(at(0))).toMatchObject({ picked: 6, passed: 3, missed: 0 });
      await pool.query(`UPDATE fixture SET status = 'finished' WHERE id = $1`, [played]);
      await pool.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 2, 1)`,
        [played],
      );
      await pool.query(`UPDATE fixture SET status = 'postponed' WHERE id = $1`, [off]);
      const settling = app.get(SettlementService, { strict: false });
      await settling.settleFixture(played);
      await settling.settleFixture(off);

      const pick = (await one(homeside)).calls.at(-1)!.pick!;
      const { robot, rules, calls, total, page, reasons } = await one(homeside);
      expect(robot.record).toEqual({
        picked: 3,
        passed: 0,
        missed: 0,
        settled: 1,
        void: 1,
        outcome_right: 1,
        score_right: Number(pick.home === 2 && pick.away === 1),
      });
      expect(rules).toHaveLength(1);
      expect(reasons).toEqual([]);
      expect([total, page]).toEqual([3, 1]);
      // The latest match first.
      expect(calls.map((call) => [call.match.id, call.result?.kind ?? null])).toEqual([
        [open, null],
        [off, 'void'],
        [played, 'settled'],
      ]);
      expect(calls[2]).toMatchObject({
        match: {
          kickoff_at: at(20).toISOString(),
          competition: { id: competition },
          home: { id: home },
          away: { id: away },
        },
        outcome: 'picked',
        reason: null,
        rule_version: 1,
        result: { kind: 'settled', home: 2, away: 1, outcome_right: true },
      });
      // What a robot says stands in both languages, or in none.
      for (const { said } of calls)
        if (said !== null) expect(said).toEqual({ en: expect.any(String), fa: expect.any(String) });

      // The match called off is played after all: only the newest settlement of a pick counts.
      await pool.query(`UPDATE fixture SET status = 'finished' WHERE id = $1`, [off]);
      await pool.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 0, 3)`,
        [off],
      );
      await settling.settleFixture(off);
      expect((await one(homeside)).robot.record).toMatchObject({
        settled: 2,
        void: 0,
        outcome_right: 1,
      });

      // A visitor reads the same record (T-2366), and it is what the stored picks come to when
      // they are set against the scores here, with no word of who runs the robot.
      const { rows: recount } = await pool.query<Record<string, unknown>>(
        `SELECT count(*)::int AS settled,
                count(*) FILTER (WHERE sign(v.home_goals - v.away_goals) = sign(s.home - s.away))::int
                  AS outcome_right,
                count(*) FILTER (WHERE (v.home_goals, v.away_goals) = (s.home, s.away))::int AS score_right
           FROM user_prediction p
           JOIN prediction_version v ON v.prediction_id = p.id
           JOIN fixture f ON f.id = p.fixture_id AND f.status = 'finished'
           JOIN fixture_score s ON s.fixture_id = f.id AND s.kind = 'full_time'
          WHERE p.user_id = $1`,
        [ids[homeside]],
      );
      const visitor = (await visited()).find((robot) => robot.username === `agent-${homeside}`);
      expect(visitor).toEqual({
        username: `agent-${homeside}`,
        acting: true,
        rule: { version: 1, en: 'Rule.', fa: 'قاعده.', since: expect.any(String) },
        record: { ...recount[0], passed: 0 },
      });
      expect(recount[0]).toMatchObject({ settled: 2, outcome_right: 1 });

      const passes = await one(wall);
      expect(passes.reasons).toEqual([{ outcome: 'passed', reason: expect.any(String), count: 3 }]);
      expect(passes.calls.every((call) => call.pick === null && call.result === null)).toBe(true);
      expect(await one(wall, '?outcome=picked')).toMatchObject({ calls: [], total: 0 });
      expect((await one(wall, '?outcome=passed')).total).toBe(3);
      expect((await one(wall, '?page=2')).calls).toEqual([]);

      expect((await get(`/${wall}?outcome=won`)).statusCode).toBe(400);
      expect((await get(`/${wall}?page=0`)).statusCode).toBe(400);
      expect((await get(`/${wall}?page=500`)).statusCode).toBe(200);
      expect((await get(`/${wall}?page=501`)).statusCode).toBe(400);

      // Missing a match is not answering on it.
      const { last_answer_at: answered } = (await one(wall)).robot;
      expect(answered).not.toBeNull();
      await match(at(26));
      expect((await tick(at(25.5))).missed).toBeGreaterThan(0);
      const { robot: idle } = await one(wall);
      expect([idle.record.missed, idle.last_answer_at]).toEqual([1, answered]);
      for (const unknown of ['nobody', 'all', 'Wall', "x'--", 'a'.repeat(60)])
        expect((await get(`/${encodeURIComponent(unknown)}`)).statusCode, unknown).toBe(404);
    });

    it('gives a reader a robot’s pick after their own, or at the lock, on every way to it', async () => {
      const identity = app.get(IdentityService, { strict: false });
      const session = vi.spyOn(identity, 'authenticate');
      const reads = async (who: string | null) => {
        session.mockResolvedValue(who === null ? null : ({ id: who } as never));
        const [own, history] = await Promise.all([
          app.inject({ method: 'GET', url: `/robots/${homeside}` }),
          app.inject({ method: 'GET', url: `/users/agent-${homeside}/predictions` }),
        ]);
        return {
          page: own.json<RobotResponse>(),
          history: history.json<Extract<PredictionHistoryResponse, { kind: 'visible' }>>(),
        };
      };
      try {
        const [played, open] = [await match(at(20)), await match(at(22))];
        await tick(at(0));
        const hidden = await reads(null);
        expect(hidden.page).toMatchObject({ picks: [], total: 0, withheld: 2, page: 1 });
        expect(hidden.history).toMatchObject({ items: [], total: 0, withheld: 2 });

        // A finished match is everyone's to read; one still open is not.
        await pool.query(`UPDATE fixture SET status = 'finished' WHERE id = $1`, [played]);
        await pool.query(
          `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 2, 1)`,
          [played],
        );
        await app.get(SettlementService, { strict: false }).settleFixture(played);
        for (const who of [null, siteIds[1]!]) {
          const { page, history } = await reads(who);
          expect([page.total, page.withheld]).toEqual([1, 1]);
          expect(page.picks.map((pick) => pick.match.id)).toEqual([played]);
          expect(page.picks[0]).toMatchObject({
            match: { home: { id: home }, away: { id: away }, status: 'finished' },
            pick: { home: expect.any(Number), away: expect.any(Number) },
            result: { kind: 'settled', home: 2, away: 1, outcome_right: true },
          });
          expect([history.total, history.withheld]).toEqual([1, 1]);
          expect(history.items.map((item) => item.fixture.id)).toEqual([played]);
        }

        // The member picks the open match themself, and the robot's pick is theirs to read.
        await pool.query(`INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2)`, [
          siteIds[1],
          open,
        ]);
        const after = await reads(siteIds[1]!);
        expect([after.page.total, after.page.withheld]).toEqual([2, 0]);
        expect(after.page.picks.map((pick) => pick.match.id)).toEqual([open, played]);
        expect(after.page.picks[0]!.result).toBeNull();
        expect(after.history.items.map((item) => item.fixture.id)).toEqual([open, played]);
        // Another member's pick opens nothing for anybody else.
        expect((await reads(siteIds[0]!)).page.withheld).toBe(1);
        expect((await reads(null)).history.withheld).toBe(1);

        // Nothing of the team's: who switched it, why, or what it passed on.
        expect(Object.keys(after.page).sort()).toEqual(
          ['generated_at', 'page', 'picks', 'robot', 'rules', 'total', 'withheld'].sort(),
        );
        expect(Object.keys(after.page.robot).sort()).toEqual(
          ['acting', 'record', 'rule', 'username'].sort(),
        );
        expect(after.page.rules).toEqual([
          { version: 1, en: 'Rule.', fa: 'قاعده.', since: expect.any(String) },
        ]);
      } finally {
        session.mockRestore();
      }
    });

    /** What `fixture-turn.mjs` does to a robot's pick when a match's sides are turned (T-2392). */
    const setAside = (fixture: string, name: string) =>
      pool.query(
        `WITH run AS (INSERT INTO settlement_run (fixture_id) VALUES ($1) RETURNING id)
         INSERT INTO settlement (run_id, prediction_id, version_id, fixture_id, status,
                                 void_reason, score_predicted, confidence)
         SELECT run.id, c.prediction_id, v.id, $1, 'void', 'sides_turned', true, v.confidence
           FROM run, robot_call c JOIN prediction_version v ON v.prediction_id = c.prediction_id
          WHERE c.fixture_id = $1 AND c.robot_id = $2`,
        [fixture, ids[name]],
      );

    it('has the robots’ picks on a match in an answer of their own, and holds them back alike', async () => {
      const identity = app.get(IdentityService, { strict: false });
      const session = vi.spyOn(identity, 'authenticate');
      const on = async (fixture: string, who: string | null) => {
        session.mockResolvedValue(who === null ? null : ({ id: who } as never));
        const answer = await app.inject({ method: 'GET', url: `/fixtures/${fixture}/robots` });
        return { status: answer.statusCode, body: answer.json<MatchRobotsResponse>() };
      };
      try {
        const open = await match(at(22));
        expect((await on(open, null)).body).toMatchObject({ state: 'none', count: 0, robots: [] });
        await tick(at(0));
        // Wall passed on it: two have picked, and nobody is told what.
        for (const who of [null, siteIds[1]!])
          expect((await on(open, who)).body).toEqual({
            generated_at: expect.any(String),
            state: 'held',
            count: 2,
            robots: [],
          });

        // A pick that waits for the e-mail to be confirmed is no prediction (D-649).
        await pool.query(
          `INSERT INTO pending_pick (user_id, fixture_id, outcome) VALUES ($1, $2, 'home')`,
          [siteIds[1], open],
        );
        expect((await on(open, siteIds[1]!)).body.state).toBe('held');
        await pool.query(`DELETE FROM pending_pick WHERE user_id = $1`, [siteIds[1]]);

        await pool.query(`INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2)`, [
          siteIds[1],
          open,
        ]);
        await pool.query(`INSERT INTO member_follow (follower_id, followed_id) VALUES ($1, $2)`, [
          siteIds[1],
          ids[homeside],
        ]);
        const mine = (await on(open, siteIds[1]!)).body;
        expect([mine.state, mine.count]).toEqual(['shown', 2]);
        // The one they follow first, though the other comes before it by name.
        expect(mine.robots.map((robot) => [robot.username, robot.followed])).toEqual([
          [`agent-${homeside}`, true],
          [`agent-${coin}`, false],
        ]);
        expect(Object.keys(mine.robots[0]!).sort()).toEqual(
          ['followed', 'picked_at', 'pick', 'result', 'said', 'username'].sort(),
        );
        expect((await on(open, null)).body.state).toBe('held');

        await pool.query(
          `UPDATE fixture SET status = 'live', first_live_at = now() WHERE id = $1`,
          [open],
        );
        const everyone = (await on(open, null)).body;
        expect(everyone.robots.map((robot) => [robot.username, robot.followed])).toEqual([
          [`agent-${coin}`, false],
          [`agent-${homeside}`, false],
        ]);
        // A robot that is hidden is in neither the list nor the count.
        await post(`${coin}/hide`);
        expect((await on(open, null)).body).toMatchObject({
          count: 1,
          robots: [{ username: `agent-${homeside}` }],
        });
        // Nor is a pick set aside when the match's sides were turned: it was of the other side.
        await setAside(open, homeside);
        expect((await on(open, null)).body).toMatchObject({ state: 'none', count: 0, robots: [] });
        const page = await app.inject({ method: 'GET', url: `/robots/${homeside}` });
        expect(page.json<RobotResponse>().picks.map((pick) => pick.match.id)).not.toContain(open);
        expect((await on(randomUUID(), null)).status).toBe(404);
        expect((await on('nothing', null)).status).toBe(404);
      } finally {
        session.mockRestore();
        await pool.query(`DELETE FROM member_follow WHERE follower_id = $1`, [siteIds[1]]);
      }
    });

    it('puts a member beside each robot on the matches both picked, once those are settled', async () => {
      const session = vi.spyOn(app.get(IdentityService, { strict: false }), 'authenticate');
      const mine = async (who: string | null) => {
        session.mockResolvedValue(who === null ? null : ({ id: who } as never));
        const answer = await app.inject({ method: 'GET', url: '/me/robots' });
        return { status: answer.statusCode, robots: answer.json<AgainstRobotsResponse>().robots };
      };
      try {
        const [both, second, open, alone] = [
          await match(at(22)),
          await match(at(22)),
          await match(at(23)),
          await match(at(23)),
        ];
        // A tick answers on three, and two that begin together come in no order of
        // ours: the fourth takes a second look, whichever it is.
        const looks = [await tick(at(0)), await tick(at(0))];
        expect(looks.map((look) => look.matches)).toEqual([3, 1]);
        const pick = async (fixture: string, home: number | null, away: number | null) => {
          const { rows } = await pool.query<{ id: string }>(
            `INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2) RETURNING id`,
            [siteIds[1], fixture],
          );
          await pool.query(
            `INSERT INTO prediction_version
               (prediction_id, version_number, outcome, home_goals, away_goals, confidence)
             VALUES ($1, 1, 'away', $2, $3, 3)`,
            [rows[0]!.id, home, away],
          );
        };
        await pick(both, 0, 2);
        // A result with no score is a pick like any other.
        await pick(second, null, null);
        await pick(open, 0, 2);
        const finish = async (fixture: string, status = 'finished') => {
          await pool.query(`UPDATE fixture SET status = $2 WHERE id = $1`, [fixture, status]);
          if (status === 'finished')
            await pool.query(
              `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 0, 1)`,
              [fixture],
            );
          await app.get(SettlementService, { strict: false }).settleFixture(fixture);
        };
        // One nobody but the robots picked, and one still open, are no match of the two.
        await finish(alone);
        expect((await mine(siteIds[1]!)).robots).toEqual([]);
        await finish(both);
        // Every match here ends 0-1. What each robot said is read off its own picks.
        const right = async (name: string, ...on: string[]) => {
          const { rows } = await pool.query<{ right: number }>(
            `SELECT count(*) FILTER (WHERE v.outcome = 'away')::int AS right
               FROM robot_call c JOIN prediction_version v ON v.prediction_id = c.prediction_id
              WHERE c.robot_id = $1 AND c.fixture_id = ANY($2::uuid[])`,
            [ids[name], on],
          );
          return rows[0]!.right;
        };
        const beside = async (name: string, ...on: string[]) => ({
          username: `agent-${name}`,
          matches: on.length,
          you_right: on.length,
          robot_right: await right(name, ...on),
        });
        expect((await mine(siteIds[1]!)).robots).toEqual([
          await beside(coin, both),
          await beside(homeside, both),
        ]);

        // A robot's pick that was set aside leaves the match out for that robot alone.
        await setAside(second, homeside);
        await finish(second);
        const two = [await beside(coin, both, second), await beside(homeside, both)];
        expect((await mine(siteIds[1]!)).robots).toEqual(two);

        // A match called off settles nothing; played after all, it counts once.
        await finish(open, 'cancelled');
        expect((await mine(siteIds[1]!)).robots).toEqual(two);
        await finish(open);
        expect((await mine(siteIds[1]!)).robots).toEqual([
          await beside(coin, both, second, open),
          await beside(homeside, both, open),
        ]);

        expect((await mine(siteIds[0]!)).robots).toEqual([]);
        expect((await mine(null)).status).toBe(401);
        await post(`${coin}/hide`);
        expect((await mine(siteIds[1]!)).robots.map((robot) => robot.username)).toEqual([
          `agent-${homeside}`,
        ]);
      } finally {
        session.mockRestore();
      }
    });

    it('has no page for a hidden robot, an unknown one or a page that is none', async () => {
      const status = async (path: string) =>
        (await app.inject({ method: 'GET', url: `/robots/${path}` })).statusCode;
      expect(await status(coin)).toBe(200);
      expect(await status(coin.toUpperCase())).toBe(200);
      expect(await status('nobody')).toBe(404);
      for (const page of ['0', '1.5', '801', 'x', ''])
        expect(await status(`${coin}?page=${page}`)).toBe(400);
      await post(`${coin}/hide`);
      expect(await status(coin)).toBe(404);
    });

    it('stops them all: no new pick from the next look on, and the old ones are settled', async () => {
      const before = await match(at(60));
      await tick(at(40));
      const answered = await answers();
      expect(answered).toBe(3);

      const stopped = await post('all/stop');
      expect(stopped.statusCode).toBe(200);
      expect(stopped.json<ConsoleRobotsChangedResponse>()).toEqual({ changed: names });

      await match(at(61));
      const report = await tick(at(40.2));
      expect(report).toEqual({ matches: 0, picked: 0, passed: 0, missed: 0 });
      // Nor is a match that went by while they were stopped written down as missed.
      await tick(at(60.9));
      expect(await answers()).toBe(answered);

      await pool.query(`UPDATE fixture SET status = 'finished' WHERE id = $1`, [before]);
      await pool.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 1, 0)`,
        [before],
      );
      await app.get(SettlementService, { strict: false }).settleFixture(before);
      expect((await list()).map((robot) => [robot.acting, robot.record.settled])).toEqual([
        [false, 1],
        [false, 1],
        [false, 0],
      ]);

      expect(await consoleAudit()).toEqual([
        {
          action: 'robots.stopped',
          target_type: 'robot',
          target_id: 'all',
          reason: WHY,
          previous: { robots: names, acting: true },
          next: { robots: names, acting: false },
        },
      ]);
      const site = await siteAudit();
      expect(site).toHaveLength(3);
      expect(site[0]).toMatchObject({
        action: 'robot.stopped',
        reason: WHY,
        previous: { acting: true },
        next: { acting: false },
      });
      expect((await one(wall)).robot.last_change).toEqual({
        change: 'stopped',
        by: admin,
        at: expect.any(String),
        reason: WHY,
      });

      const again = await post('all/stop');
      expect(again.statusCode).toBe(409);
      expect(again.json<ApiError>().message).toBe('It is stopped already.');
      expect(await consoleAudit()).toHaveLength(1);
    });

    it('starts one again only for a person who saw the last switch', async () => {
      const seen = (await one(coin)).robot.switched_at;
      await post(`${coin}/stop`);
      const stale = await post(`${coin}/start`, { reason: WHY, seen });
      expect(stale.statusCode).toBe(409);
      expect(stale.json<ApiError>().message).toBe('It was changed since this page was read.');
      const never = await post(`${coin}/start`, { reason: WHY, seen: '9999-12-31T23:59:59.999Z' });
      expect(never.statusCode).toBe(409);

      const now = (await one(coin)).robot.switched_at;
      const started = await post(`${coin}/start`, { reason: WHY, seen: now });
      expect(started.json()).toEqual({ changed: [coin] });
      expect((await list()).every((robot) => robot.acting)).toBe(true);
      expect((await consoleAudit()).at(-1)).toMatchObject({
        action: 'robots.started',
        target_id: coin,
        previous: { robots: [coin], acting: false },
        next: { robots: [coin], acting: true },
      });
      expect((await one(coin)).robot.last_change).toMatchObject({ change: 'started', by: admin });
    });

    it('counts a start among the site’s changes of the hour, and never refuses a stop for it', async () => {
      await pool.query(
        `INSERT INTO console_audit (actor_id, actor_name, action, target_type, target_id, reason)
         SELECT $1, $2, 'site.order_saved', 'spec', 'spec', 'used up' FROM generate_series(1, 19)`,
        [OWNER.id, OWNER.username],
      );
      const start = async (name: string) =>
        post(`${name}/start`, { reason: WHY, seen: (await one(name)).robot.switched_at });
      expect((await post(`${coin}/stop`)).statusCode).toBe(200);
      expect((await start(coin)).statusCode).toBe(200);
      expect((await post(`${coin}/stop`)).statusCode).toBe(200);
      const refused = await start(coin);
      expect(refused.statusCode).toBe(429);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      expect((await one(coin)).robot.acting).toBe(false);
      expect((await post('all/stop')).statusCode).toBe(200);
      expect((await post('all/hide')).statusCode).toBe(200);
    });

    it('starts all of them that stand still, and touches no other', async () => {
      await post(`${coin}/stop`);
      await post(`${wall}/stop`);
      const all = await list();
      const seen = all
        .map((robot) => robot.switched_at)
        .sort()
        .at(-1);
      const started = await post('all/start', { reason: WHY, seen });
      expect(started.json()).toEqual({ changed: [coin, wall] });
    });

    it('hides them all at once or not at all', async () => {
      // The last step fails, so that none of them is hidden.
      const audit = vi
        .spyOn(app.get(ConsoleAudit, { strict: false }), 'write')
        .mockRejectedValueOnce(new Error('the audit was not written'));
      expect((await post('all/hide')).statusCode).toBe(500);
      audit.mockRestore();
      expect((await list()).every((robot) => robot.shown)).toBe(true);
      expect(await siteAudit()).toEqual([]);

      expect((await visited()).map((robot) => robot.username)).toEqual(
        names.map((name) => `agent-${name}`),
      );
      // One of them hidden: the others stay, and it is gone.
      expect((await post(`${homeside}/hide`)).json()).toEqual({ changed: [homeside] });
      expect((await visited()).map((robot) => robot.username)).toEqual([
        `agent-${coin}`,
        `agent-${wall}`,
      ]);
      await pool.query(`UPDATE user_account SET status = 'active' WHERE id = $1`, [ids[homeside]]);
      await withTriggersOff(pool, async (client) => {
        await client.query(`DELETE FROM console_audit WHERE actor_id = $1`, [OWNER.id]);
        await client.query(`DELETE FROM audit_log WHERE actor_id = $1`, [siteIds[0]]);
      });
      expect((await post('all/hide')).json()).toEqual({ changed: names });
      expect(await visited()).toEqual([]);
      const hidden = await list();
      // Hidden is not stopped: one switch each.
      expect(hidden.map((robot) => [robot.shown, robot.acting])).toEqual([
        [false, true],
        [false, true],
        [false, true],
      ]);
      expect(await consoleAudit()).toMatchObject([
        {
          action: 'robots.hidden',
          target_id: 'all',
          previous: { robots: names, shown: true },
          next: { robots: names, shown: false },
        },
      ]);
      expect((await siteAudit())[0]).toMatchObject({
        action: 'robot.hidden',
        previous: { status: 'active' },
        next: { status: 'suspended' },
      });
      expect((await post(`${wall}/hide`)).statusCode).toBe(409);
    });

    it('asks for a reason, an administrator of the site, and a robot', async () => {
      const mute = await post('all/stop', { reason: '…' });
      expect(mute.statusCode).toBe(400);
      expect(mute.json<ApiError>().fields).toHaveProperty('reason');
      expect((await post(`${coin}/start`, { reason: WHY })).statusCode).toBe(400);
      expect((await post(`${coin}/hide`, { reason: WHY, shown: true })).statusCode).toBe(400);
      expect((await post('nobody/stop')).statusCode).toBe(404);

      await store.linkMember(OWNER.username, null, 'spec', 'spec');
      expect((await get()).json()).toMatchObject({ acting: 'not_linked' });
      expect((await post('all/stop')).statusCode).toBe(403);
      await store.linkMember(OWNER.username, member, 'spec', 'spec').catch(() => undefined);
      expect((await post('all/hide')).statusCode).toBe(403);

      expect((await list()).every((robot) => robot.acting && robot.shown)).toBe(true);
      expect(await consoleAudit()).toEqual([]);
    });
  },
);
