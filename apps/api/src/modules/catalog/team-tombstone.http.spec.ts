import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { SearchResponse, TeamPage } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { CaptureMailer, MAILER } from '../identity/internal/mailer';
import { SearchModule } from '../search/search.module';
import { CatalogModule } from './catalog.module';

/**
 * Reads after a team merge (T-2013, D-483), against the real schema and
 * `merge_team`: the merged-away club (a tombstone) answers `GET /teams/:id`
 * with its survivor's page and `moved_to`, as D-453 has it for persons;
 * search leaves the tombstone out; an undone merge reads as before.
 */
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const RUN = randomUUID().slice(0, 8);
const NAME = `Zephyrine Constabulary${RUN}`;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'team tombstone reads (T-2013)',
  () => {
    let app: NestFastifyApplication;
    let pool: Pool;
    const survivor = randomUUID();
    const loser = randomUUID();
    const opponent = randomUUID();
    const fixture = randomUUID();
    let actor = '';
    let merge = '';

    const get = <T>(url: string) =>
      app.inject({ method: 'GET', url }).then((r) => ({ status: r.statusCode, body: r.json<T>() }));
    const found = async () =>
      (await get<SearchResponse>(`/search?q=${encodeURIComponent(NAME)}&types=team`)).body.results
        .filter((r) => ([survivor, loser] as string[]).includes(r.id))
        .map((r) => r.id)
        .sort();

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [DatabaseModule, CatalogModule, SearchModule],
      })
        .overrideProvider(MAILER)
        .useValue(new CaptureMailer())
        .overrideProvider(IDENTITY_OPTIONS)
        .useValue({ ...DEFAULT_IDENTITY_OPTIONS, sessionSecret: 'test-secret-'.repeat(4) })
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = new Pool({ connectionString: DATABASE_URL });

      actor = (
        await pool.query<{ id: string }>(
          `INSERT INTO user_account
             (username, display_name, email, country_id, preferred_language, timezone,
              accepted_rules_at, status)
           VALUES ($1, 'T-2013', $2, $3, 'en', 'UTC', now(), 'active') RETURNING id`,
          [`t2013_${RUN}`, `t2013-${RUN}@example.com`, ENGLAND],
        )
      ).rows[0]!.id;
      // One club under two ids: the survivor has no match, the loser one.
      await pool.query(
        `INSERT INTO team (id, name, kind, gender) VALUES
           ($1, $4, 'club', 'men'), ($2, $4, 'club', 'men'), ($3, $5, 'club', 'men')`,
        [survivor, loser, opponent, NAME, `T-2013 Opponent ${RUN}`],
      );
      await pool.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status)
         VALUES ($1, $2, '2025-09-01T18:00Z', 'scheduled')`,
        [fixture, PL_2025],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side)
         VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [fixture, loser, opponent],
      );
    });

    afterAll(async () => {
      if (pool !== undefined) {
        const client = await pool.connect();
        try {
          // The merge's rows and its audit trail are immutable by design;
          // the test's own rows go with the triggers off.
          await client.query(`SET session_replication_role = 'replica'`);
          await client.query(
            `DELETE FROM team_merge_moved WHERE merge_id IN
               (SELECT id FROM team_merge WHERE from_team_id = $1)`,
            [loser],
          );
          await client.query(`DELETE FROM team_merge WHERE from_team_id = $1`, [loser]);
          await client.query(`DELETE FROM audit_log WHERE actor_id = $1`, [actor]);
          await client.query(`DELETE FROM fixture_participant WHERE fixture_id = $1`, [fixture]);
          await client.query(`DELETE FROM fixture WHERE id = $1`, [fixture]);
          await client.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [
            [survivor, loser, opponent],
          ]);
          await client.query(`DELETE FROM user_account WHERE id = $1`, [actor]);
        } finally {
          await client.query(`SET session_replication_role = 'origin'`);
          client.release();
        }
        await pool.end();
      }
      await app?.close();
    });

    it('reads two teams before the merge, neither moved', async () => {
      expect(await found()).toEqual([survivor, loser].sort());
      const page = await get<TeamPage>(`/teams/${loser}`);
      expect(page.status).toBe(200);
      expect(page.body.team.id).toBe(loser);
      expect(page.body).not.toHaveProperty('moved_to');
    });

    it("answers the tombstone's page with the survivor's and moved_to; search leaves it out", async () => {
      merge = (
        await pool.query<{ id: string }>(`SELECT merge_team($1, $2, $3, $4) AS id`, [
          loser,
          survivor,
          actor,
          'T-2013 spec: one club under two ids',
        ])
      ).rows[0]!.id;
      const moved = await get<TeamPage>(`/teams/${loser}`);
      expect(moved.status).toBe(200);
      expect(moved.body.moved_to).toBe(survivor);
      expect(moved.body.team.id).toBe(survivor);
      const own = await get<TeamPage>(`/teams/${survivor}`);
      expect(own.body).not.toHaveProperty('moved_to');
      expect({ ...moved.body, moved_to: undefined }).toEqual({ ...own.body, moved_to: undefined });
      // The loser's match is the survivor's now.
      expect(JSON.stringify(own.body)).toContain(fixture);
      expect(await found()).toEqual([survivor]);
    });

    it('reads as before once the merge is undone', async () => {
      await pool.query(`SELECT merge_team_undo($1, $2, 'T-2013 spec: undo')`, [merge, actor]);
      const page = await get<TeamPage>(`/teams/${loser}`);
      expect(page.body.team.id).toBe(loser);
      expect(page.body).not.toHaveProperty('moved_to');
      expect(await found()).toEqual([survivor, loser].sort());
    });
  },
);
