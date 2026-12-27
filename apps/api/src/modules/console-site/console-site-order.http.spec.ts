import { randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type {
  ApiError,
  ConsoleMe,
  ConsoleSiteOrderResponse,
  ConsoleSiteOrderSavedResponse,
  ConsoleSiteResponse,
} from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseModule, PG_POOL } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { PostgresConsoleStore } from '../agents-console/internal/console-store';
import { PostgresCompetitionOrderStore } from '../admin/internal/competition-order-store';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { ConsoleSiteModule } from './console-site.module';

/**
 * T-2305 (D-590) against the real schema: the competitions' order read and
 * saved whole from the console. The competitions, their places and the site's
 * audit are this suite's own copies, first on the `search_path`, so the order
 * other suites read is never moved, nor theirs read here.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const SCHEMA = `t2305_${RUN}`;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PERSON: ConsoleMe = { id: randomUUID(), username: `co_${RUN}`, display_name: 'O' };
const [A, B, C, D] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the whole order', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let as: ConsoleMe | null = PERSON;
  let boss = '';

  const read = async (of = '') =>
    (
      await app.inject({ method: 'GET', url: `/console/site/order${of}` })
    ).json<ConsoleSiteOrderResponse>();
  const save = (order: unknown, seen: unknown, of = '', reason = 'the season began') =>
    app.inject({
      method: 'PUT',
      url: `/console/site/order${of}`,
      payload: { order, seen, reason },
    });
  const ids = (list: { id: string }[]) => list.map((one) => one.id);
  const audits = async () =>
    (
      await pool.query<{ target_id: string; previous: unknown; next: unknown }>(
        `SELECT target_id, previous, next FROM audit_log WHERE actor_id = $1
          ORDER BY created_at, (next ->> 'display_order')::int NULLS LAST, target_id`,
        [boss],
      )
    ).rows;

  beforeAll(async () => {
    const setup = new Pool({ connectionString: DATABASE_URL });
    await setup.query(`CREATE SCHEMA ${SCHEMA}`);
    for (const table of ['competition', 'competition_display_order', 'audit_log'])
      await setup.query(`CREATE TABLE ${SCHEMA}.${table} (LIKE public.${table} INCLUDING ALL)`);
    await setup.end();
    pool = new Pool({ connectionString: DATABASE_URL, options: `-c search_path=${SCHEMA},public` });
    const module = await Test.createTestingModule({ imports: [DatabaseModule, ConsoleSiteModule] })
      .overrideProvider(PG_POOL)
      .useValue(pool)
      .overrideProvider(CONSOLE_OPTIONS)
      .useValue({ secret: 'console-order-secret-'.repeat(3), cookieSecure: false })
      .overrideProvider(IDENTITY_OPTIONS)
      .useValue({ ...DEFAULT_IDENTITY_OPTIONS, sessionSecret: 'test-secret-'.repeat(4) })
      .overrideProvider(ConsoleSessions)
      .useValue({ person: async () => as })
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await pool.query(
      `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, 'O', 'x')`,
      [PERSON.id, PERSON.username],
    );
    boss = (
      await pool.query<{ id: string }>(
        `INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone, accepted_rules_at)
         VALUES ($1, $1, $2, $3, 'en', 'UTC', now()) RETURNING id`,
        [`co_${RUN}_boss`, `co_${RUN}@example.test`, ENGLAND],
      )
    ).rows[0]!.id;
    await pool.query(`INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'test')`, [
      boss,
    ]);
    await app
      .get(PostgresConsoleStore)
      .linkMember(PERSON.username, `co_${RUN}_boss`, 'spec', 'spec');
  }, 60_000);

  beforeEach(async () => {
    as = PERSON;
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM console_audit WHERE actor_id = $1`, [PERSON.id]);
    });
    await pool.query(
      `TRUNCATE ${SCHEMA}.competition, ${SCHEMA}.competition_display_order, ${SCHEMA}.audit_log`,
    );
    for (const [id, name, place] of [
      [A, 'Alpha', 10],
      [B, 'Beta', 20],
      [C, 'Gamma', null],
      [D, 'Delta', null],
    ] as const)
      await pool.query(
        `INSERT INTO ${SCHEMA}.competition (id, country_id, name, kind, scope, gender, display_order)
         VALUES ($1, $2, $3, 'league', 'domestic', 'men', $4)`,
        [id, ENGLAND, `${name} ${RUN}`, place],
      );
  });

  afterAll(async () => {
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM console_audit WHERE actor_id = $1 OR target_id = $2`, [
        PERSON.id,
        PERSON.id,
      ]);
      await client.query(`DELETE FROM audit_log WHERE actor_id = $1`, [boss]);
    });
    await pool.query(`DELETE FROM console_user WHERE id = $1`, [PERSON.id]);
    await pool.query(`DELETE FROM user_account WHERE id = $1`, [boss]);
    await pool.query(`DROP SCHEMA ${SCHEMA} CASCADE`);
    await app.close();
    await pool.end().catch(() => undefined);
  }, 60_000);

  it('is for a console session, and changes nothing without an administrator behind it', async () => {
    as = null;
    expect((await app.inject({ method: 'GET', url: '/console/site/order' })).statusCode).toBe(401);
    expect((await save([], [])).statusCode).toBe(401);
    as = PERSON;
    await pool.query(`UPDATE console_user SET member_id = NULL WHERE id = $1`, [PERSON.id]);
    try {
      expect((await save([B, A], [A, B])).statusCode).toBe(403);
      expect(ids((await read()).placed)).toEqual([A, B]);
    } finally {
      await pool.query(`UPDATE console_user SET member_id = $2 WHERE id = $1`, [PERSON.id, boss]);
    }
  });

  it('reads the placed first to last, then the rest by country and name', async () => {
    const order = await read();
    expect(order).toMatchObject({ locale: null, own: true, last: null });
    expect(ids(order.placed)).toEqual([A, B]);
    expect(ids(order.unplaced)).toEqual([D, C]);
    expect(order.placed[0]).toMatchObject({ inactive: false, country: { id: ENGLAND } });
    expect(
      (await app.inject({ method: 'GET', url: '/console/site/order?for=fa' })).statusCode,
    ).toBe(404);
  });

  it('saves places 1 to n, one audit row for each that moved and one for the save', async () => {
    const saved = await save([C, A], [A, B]);
    expect(saved.statusCode).toBe(200);
    expect(saved.json<ConsoleSiteOrderSavedResponse>().moved).toBe(3);
    const { rows } = await pool.query<{ id: string; display_order: number | null }>(
      `SELECT id, display_order FROM competition ORDER BY display_order NULLS LAST, name`,
    );
    expect(rows).toEqual([
      { id: C, display_order: 1 },
      { id: A, display_order: 2 },
      { id: B, display_order: null },
      { id: D, display_order: null },
    ]);
    expect(await audits()).toEqual([
      { target_id: C, previous: { display_order: null }, next: { display_order: 1 } },
      { target_id: A, previous: { display_order: 10 }, next: { display_order: 2 } },
      { target_id: B, previous: { display_order: 20 }, next: { display_order: null } },
    ]);
    const { rows: own } = await pool.query(
      `SELECT action, target_id, reason, previous, next FROM console_audit WHERE actor_id = $1`,
      [PERSON.id],
    );
    expect(own).toEqual([
      {
        action: 'site.order_saved',
        target_id: 'default',
        reason: 'the season began',
        previous: { order: [A, B] },
        next: { order: [C, A] },
      },
    ]);
    const after = await read();
    expect(after.last).toMatchObject({
      by: `co_${RUN}_boss`,
      reason: 'the season began',
      count: 3,
      before: [A, B],
    });
    // And back again, as the page offers it.
    expect((await save(after.last!.before, ids(after.placed))).statusCode).toBe(200);
    expect(ids((await read()).placed)).toEqual([A, B]);
  });

  it("is one line in the page's list of changes", async () => {
    await save([C, A], [A, B]);
    const { changes, orders } = (
      await app.inject({ method: 'GET', url: '/console/site' })
    ).json<ConsoleSiteResponse>();
    expect(changes![0]).toMatchObject({ action: 'catalog.competition_order_set', count: 3 });
    expect(orders![0]).toMatchObject({ placed: 2, total: 4, changed: { by: `co_${RUN}_boss` } });
    expect(ids(orders![0]!.first)).toEqual([C, A]);
  });

  it('keeps English apart, and gives it back to the default when it is emptied', async () => {
    expect(await read('?for=en')).toMatchObject({ locale: 'en', own: false, placed: [] });
    expect((await save([B, A], [], '?for=en')).statusCode).toBe(200);
    expect(ids((await read('?for=en')).placed)).toEqual([B, A]);
    expect(ids((await read()).placed)).toEqual([A, B]);
    expect((await audits())[0]).toEqual({
      target_id: B,
      previous: { locale: 'en', display_order: null },
      next: { locale: 'en', display_order: 1 },
    });
    expect((await save([], [B, A], '?for=en')).statusCode).toBe(200);
    expect(await read('?for=en')).toMatchObject({ own: false, last: { before: [B, A] } });
    expect((await save([], [A, B])).statusCode).toBe(400);
  });

  it('refuses a list read before another change, and moves nothing', async () => {
    const both = await Promise.all([save([B, A], [A, B]), save([A, B, C], [A, B])]);
    expect(both.map((one) => one.statusCode).sort()).toEqual([200, 409]);
    const placed = ids((await read()).placed);
    expect((await save(placed, placed)).statusCode).toBe(409);
    expect((await audits()).length).toBeGreaterThanOrEqual(2);
  });

  it('refuses a competition twice, unknown or missing its id, and moves nothing', async () => {
    for (const order of [[A, A], [A, 'x'], [randomUUID(), A], undefined, 'x']) {
      const refused = await save(order, [A, B]);
      expect(refused.statusCode, String(order)).toBe(400);
      expect(refused.json<ApiError>().fields, String(order)).toHaveProperty('order');
    }
    expect((await save([B, A], [A, B], '', ' ')).statusCode).toBe(400);
    expect(ids((await read()).placed)).toEqual([A, B]);
    expect(await audits()).toEqual([]);
  });

  it('knows the list before when two had one place: by country and name, as readers met them', async () => {
    await pool.query(`UPDATE ${SCHEMA}.competition SET display_order = 10`);
    const before = ids((await read()).placed);
    expect(before).toEqual([A, B, D, C]);
    expect((await save([C, D, B, A], before)).statusCode).toBe(200);
    expect((await read()).last?.before).toEqual(before);
  });

  /** What a second change says when it began while a save, not yet committed, held the order. */
  const afterSave = async <T>(second: (client: PoolClient) => Promise<T>): Promise<T> => {
    expect((await save([A], [], '?for=en')).statusCode).toBe(200);
    const [saving, waiting] = [await pool.connect(), await pool.connect()];
    try {
      const { rows } = await saving.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      await saving.query('BEGIN');
      expect(await order().saveWithin(saving, { ...ENGLISH(), order: [B, A], seen: [A] })).toEqual({
        kind: 'saved',
        previous: [A],
        moved: 2,
      });
      await waiting.query('BEGIN');
      const answer = second(waiting);
      await vi.waitFor(
        async () => {
          const blocked = await pool.query(
            'SELECT 1 FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))',
            [rows[0]!.pid],
          );
          expect(blocked.rowCount).toBe(1);
        },
        { timeout: 10_000, interval: 50 },
      );
      await saving.query('COMMIT');
      return await answer;
    } finally {
      for (const client of [saving, waiting]) {
        await client.query('ROLLBACK');
        client.release();
      }
    }
  };
  const order = () => app.get(PostgresCompetitionOrderStore, { strict: false });
  const ENGLISH = () => ({ locale: 'en', actorId: boss, reason: 'at the same moment' });

  it('compares the list with what is there once another save is done', async () => {
    const second = afterSave((client) =>
      order().saveWithin(client, { ...ENGLISH(), order: [A, C], seen: [A] }),
    );
    expect(await second).toEqual({ kind: 'stale' });
    expect(ids((await read('?for=en')).placed)).toEqual([B, A]);
  });

  it('records for one place, set from the site, the one it had once the save is done', async () => {
    const second = afterSave(() => order().setOrder(boss, A, null, 'one place', 'en'));
    expect(await second).toMatchObject({ previous: 2 });
    expect(ids((await read('?for=en')).placed)).toEqual([B]);
  });

  it('says it does not know the list before when a place was not recorded', async () => {
    await pool.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, next)
       VALUES ($1, 'catalog.competition_order_set', 'competition', $2, 'by the script',
               '{"display_order": 10}')`,
      [boss, A],
    );
    expect((await read()).last).toMatchObject({ count: 1, before: null, reason: 'by the script' });
  });
});
