import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule, PG_POOL } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { HomepageModule } from '../homepage/homepage.module';
import { HomepageFeatureService } from '../homepage/homepage.service';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { IncidentModule } from '../incident/incident.module';
import { IncidentSwitchesService } from '../incident/incident.service';
import { LocaleHoldsModule } from '../locale-holds/locale-holds.module';
import { LocaleHoldsService } from '../locale-holds/locale-holds.service';

/**
 * T-2302 (D-591) against the real schema: what the modules that own a setting
 * promise somebody who changes it inside a transaction of their own. The
 * tables that hold one state for the whole site are this suite's own, first
 * on the `search_path`, so no other suite sees its pauses and holds.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const SCHEMA = `t2302_${RUN}`;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const REGULAR_SEASON = '00000000-0000-4000-8000-000000000401';
const OWN_TABLES = ['incident_switch', 'locale_hold', 'homepage_feature'];
const LONG_AGO = '2020-01-01T00:00:00.000Z';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  "an owner's change inside another's transaction",
  () => {
    let module: TestingModule;
    let pool: Pool;
    let incident: IncidentSwitchesService;
    let homepage: HomepageFeatureService;
    let holds: LocaleHoldsService;
    let actorId = '';
    let source = '';
    let story = '';
    const fixture = randomUUID();
    const teams = [randomUUID(), randomUUID()];

    async function within<T>(
      work: (client: PoolClient) => Promise<T>,
      end: 'COMMIT' | 'ROLLBACK' = 'COMMIT',
    ): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query(end);
        return result;
      } finally {
        client.release();
      }
    }
    const audits = async (targetId: string): Promise<string[]> =>
      (
        await pool.query<{ action: string }>(
          `SELECT action FROM audit_log WHERE actor_id = $1 AND target_id = $2 ORDER BY created_at`,
          [actorId, targetId],
        )
      ).rows.map((row) => row.action);

    beforeAll(async () => {
      const setup = new Pool({ connectionString: DATABASE_URL });
      await setup.query(`CREATE SCHEMA ${SCHEMA}`);
      for (const table of OWN_TABLES)
        await setup.query(`CREATE TABLE ${SCHEMA}.${table} (LIKE public.${table} INCLUDING ALL)`);
      await setup.end();
      pool = new Pool({
        connectionString: DATABASE_URL,
        options: `-c search_path=${SCHEMA},public`,
      });
      module = await Test.createTestingModule({
        imports: [DatabaseModule, IncidentModule, HomepageModule, LocaleHoldsModule],
      })
        .overrideProvider(PG_POOL)
        .useValue(pool)
        .overrideProvider(IDENTITY_OPTIONS)
        .useValue({ ...DEFAULT_IDENTITY_OPTIONS, sessionSecret: 'test-secret-'.repeat(4) })
        .compile();
      incident = module.get(IncidentSwitchesService);
      homepage = module.get(HomepageFeatureService);
      holds = module.get(LocaleHoldsService);

      const user = await pool.query<{ id: string }>(
        `INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone, accepted_rules_at)
         VALUES ($1, $1, $2, $3, 'en', 'UTC', now()) RETURNING id`,
        [`ow_${RUN}`, `ow_${RUN}@example.test`, ENGLAND],
      );
      actorId = user.rows[0]!.id;
      for (const [index, id] of teams.entries())
        await pool.query(
          `INSERT INTO team (id, country_id, name, kind, gender) VALUES ($1, $2, $3, 'club', 'men')`,
          [id, ENGLAND, `Owner ${index} ${RUN}`],
        );
      await pool.query(
        `INSERT INTO fixture (id, season_id, stage_id, kickoff_at, status)
         VALUES ($1, $2, $3, now() + interval '2 days', 'scheduled')`,
        [fixture, PL_2025, REGULAR_SEASON],
      );
      for (const [index, side] of ['home', 'away'].entries())
        await pool.query(
          `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, $3)`,
          [fixture, teams[index], side],
        );
      const made = await pool.query<{ id: string }>(
        `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language)
         VALUES ($1, 'https://owner.test', $2, 'rss', 'headline', 'en') RETURNING id`,
        [`Owner ${RUN}`, `https://owner.test/${RUN}.xml`],
      );
      source = made.rows[0]!.id;
      story = (await pool.query<{ id: string }>(`INSERT INTO story DEFAULT VALUES RETURNING id`))
        .rows[0]!.id;
      const article = await pool.query<{ id: string }>(
        `INSERT INTO article (source_id, story_id, external_id, url)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [source, story, RUN, `https://owner.test/${RUN}/1`],
      );
      for (const [number, headline] of ['First words', 'Corrected words'].entries())
        await pool.query(
          `INSERT INTO article_version (article_id, language, version_number, headline, published_at)
           VALUES ($1, 'en', $2, $3, now())`,
          [article.rows[0]!.id, number + 1, `${headline} ${RUN}`],
        );
    }, 60_000);

    afterAll(async () => {
      await pool.query(`DELETE FROM story_hidden WHERE story_id = $1`, [story]);
      await pool.query(`DELETE FROM article WHERE source_id = $1`, [source]);
      await pool.query(`DELETE FROM story WHERE id = $1`, [story]);
      await pool.query(`DELETE FROM news_source WHERE id = $1`, [source]);
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [fixture]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [teams]);
      await withTriggersOff(pool, async (client) => {
        await client.query(`DELETE FROM audit_log WHERE actor_id = $1`, [actorId]);
      });
      await pool.query(`DROP SCHEMA ${SCHEMA} CASCADE`);
      await pool.query(`DELETE FROM user_account WHERE id = $1`, [actorId]);
      await module.close();
      await pool.end().catch(() => undefined);
    }, 60_000);

    it('orders two first writes of a switch: one changes it, the other is told how it stands', async () => {
      const pause = (client: PoolClient) =>
        incident.setSwitchWithin(client, {
          name: 'panel',
          paused: true,
          actorId,
          reason: 'at the same moment',
        });
      const first = await pool.connect();
      try {
        const { rows } = await first.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
        await first.query('BEGIN');
        expect(await pause(first)).toBe('changed');
        const second = within(pause);
        // The second has begun and waits for the first, which has not committed.
        await vi.waitFor(
          async () => {
            const waiting = await pool.query(
              'SELECT 1 FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))',
              [rows[0]!.pid],
            );
            expect(waiting.rowCount).toBe(1);
          },
          { timeout: 10_000, interval: 50 },
        );
        await first.query('COMMIT');
        expect(await second).toBe('unchanged');
      } finally {
        await first.query('ROLLBACK');
        first.release();
      }
      expect(await audits('panel')).toEqual(['incident.pause']);
    });

    it('undoes a change with the transaction it was made in, its audit row too', async () => {
      const change = { name: 'chat', paused: true, actorId, reason: 'undone' } as const;
      expect(await within((client) => incident.setSwitchWithin(client, change), 'ROLLBACK')).toBe(
        'changed',
      );
      expect((await incident.records()).find((one) => one.name === 'chat')?.paused).toBe(false);
      expect(await audits('chat')).toEqual([]);
    });

    it('opens a switch only from the pause the caller saw', async () => {
      const open = (seen: string) =>
        within((client) =>
          incident.setSwitchWithin(client, {
            name: 'panel',
            paused: false,
            actorId,
            reason: 'calm again',
            seen,
          }),
        );
      const panel = (await incident.records()).find((one) => one.name === 'panel')!;
      expect(await open(LONG_AGO)).toBe('stale');
      expect(await open(panel.changed_at!)).toBe('changed');
      expect(await audits('panel')).toEqual(['incident.pause', 'incident.resume']);
    });

    it('names a hidden story by its last headline, and shows it only from the hiding the caller saw', async () => {
      const hide = () =>
        within((client) => incident.hideStoryWithin(client, story, actorId, 'a complaint'));
      expect((await incident.stories([story, randomUUID()])).map((one) => one.hidden)).toEqual([
        null,
      ]);
      expect(await hide()).toBe('hidden');
      expect(await hide()).toBe('already');
      const hidden = (await incident.hiddenStories()).find((one) => one.id === story)!;
      expect(hidden).toMatchObject({
        headline: `Corrected words ${RUN}`,
        source: `Owner ${RUN}`,
        hidden: { by: `ow_${RUN}`, reason: 'a complaint' },
      });
      const show = (seen: string) =>
        within((client) => incident.showStoryWithin(client, story, actorId, 'answered', seen));
      expect(await show(LONG_AGO)).toBe('stale');
      expect(await show(hidden.hidden!.at)).toBe('shown');
      expect(await show(hidden.hidden!.at)).toBe('not_hidden');
      expect(await audits(story)).toEqual(['story.hide', 'story.unhide']);
    });

    it('offers a match by its teams, and ends the feature the caller saw', async () => {
      const [open] = await homepage.openMatches([teams[1]!], 14, 5);
      expect(open).toMatchObject({
        id: fixture,
        home: { id: teams[0] },
        away: { id: teams[1] },
      });
      expect(await homepage.openMatches([teams[1]!], 1, 5)).toEqual([]);
      const made = await within((client) =>
        homepage.featureWithin(client, {
          fixtureId: fixture,
          actorId,
          note: 'The derby',
          hours: 3,
          reason: 'the week’s biggest match',
        }),
      );
      expect(made.kind).toBe('featured');
      const [feature] = await homepage.featuredMatches();
      expect(feature).toMatchObject({ match: { id: fixture }, note: 'The derby' });
      const end = (seen: string) =>
        within((client) =>
          homepage.clearWithin(client, { fixtureId: fixture, actorId, reason: 'over', seen }),
        );
      expect(await end(LONG_AGO)).toBe('stale');
      expect(await end(feature!.featured_at)).toBe('cleared');
      expect(await end(feature!.featured_at)).toBe('not_featured');
      const { rows } = await pool.query<{ reason: string }>(
        `SELECT reason FROM audit_log WHERE target_id = $1 ORDER BY created_at`,
        [fixture],
      );
      // Why it was done is the audit's; what readers saw is in the change itself.
      expect(rows.map((row) => row.reason)).toEqual(['the week’s biggest match', 'over']);
    });

    it('releases a language only from the hold the caller saw', async () => {
      const hold = () =>
        within((client) => holds.holdWithin(client, 'fr', actorId, 'a bad batch of words'));
      expect(await hold()).toBe('held');
      expect(await hold()).toBe('already');
      const held = (await holds.records()).find((one) => one.locale === 'fr')!;
      const release = (seen: string) =>
        within((client) => holds.releaseWithin(client, 'fr', actorId, 'corrected', seen));
      expect(await release(LONG_AGO)).toBe('stale');
      expect(await release(held.held_at)).toBe('released');
      expect(await release(held.held_at)).toBe('not_held');
      expect(await audits('fr')).toEqual(['locale.hold', 'locale.release']);
    });
  },
);
