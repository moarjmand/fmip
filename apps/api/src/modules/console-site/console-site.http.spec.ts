import { randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type {
  ApiError,
  ConsoleMe,
  ConsoleSiteMatchesResponse,
  ConsoleSiteResponse,
  ConsoleSiteStoriesResponse,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseModule, PG_POOL } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { PostgresConsoleStore } from '../agents-console/internal/console-store';
import { ChannelPostService } from '../channel-post/channel-post.service';
import { DeliveryService } from '../delivery/delivery.service';
import { HomepageFeatureService } from '../homepage/homepage.service';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { IntelligenceService } from '../intelligence/intelligence.service';
import { ConsoleSiteModule } from './console-site.module';

/**
 * T-2303 and T-2304 (D-590) against the real schema: the page of the site's
 * settings. Each part comes from its owner, a part that fails is `null`, and
 * nothing of the server's environment is ever in an answer. The tables that
 * hold one state for the whole site are this suite's own, first on the
 * `search_path`, so no other suite sees its pauses.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const SCHEMA = `t2303_${RUN}`;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const REGULAR_SEASON = '00000000-0000-4000-8000-000000000401';
const OWN_TABLES = ['incident_switch', 'locale_hold', 'homepage_feature'];
const OWNER: ConsoleMe = {
  id: randomUUID(),
  username: `cs_${RUN}_owner`,
  display_name: 'O',
  owner: true,
};
const MATE: ConsoleMe = { id: randomUUID(), username: `cs_${RUN}_mate`, display_name: 'M' };
const PEOPLE = [OWNER.id, MATE.id];
/** Word for word what must never be in an answer, put where a server keeps its secrets. */
const SECRETS = {
  SESSION_SECRET: `sentinel-session-${RUN}`,
  SMTP_URL: `smtp://sentinel-user:sentinel-pass-${RUN}@mail.sentinel.test`,
  VAPID_PRIVATE_KEY: `sentinel-vapid-${RUN}`,
  TELEGRAM_BOT_TOKEN: `1234567890:sentinel-telegram-token-for-the-spec-${RUN}`,
  TELEGRAM_CHANNEL: `@sentinel_channel_${RUN}`,
  API_FOOTBALL_KEY: `sentinel-provider-${RUN}`,
  MISTRAL_API_KEY: `sentinel-model-${RUN}`,
  BACKUP_PASSPHRASE: `sentinel-backup-${RUN}`,
};

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')("the site's settings", () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let store: PostgresConsoleStore;
  let as: ConsoleMe | null = OWNER;
  const siteIds: Record<string, string> = {};
  const teams = [randomUUID(), randomUUID()];
  const fixture = randomUUID();
  let source = '';
  let story = '';

  const get = (path = '') => app.inject({ method: 'GET', url: `/console/site${path}` });
  const page = async () => (await get()).json<ConsoleSiteResponse>();
  const link = (person: ConsoleMe, name: string | null) =>
    store.linkMember(person.username, name === null ? null : `cs_${RUN}_${name}`, 'spec', 'spec');

  async function siteAccount(name: string, role: string): Promise<void> {
    const username = `cs_${RUN}_${name}`;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO user_account
         (username, display_name, email, country_id, preferred_language, timezone, accepted_rules_at)
       VALUES ($1, $1, $2, $3, 'en', 'UTC', now()) RETURNING id`,
      [username, `${username}@example.test`, ENGLAND],
    );
    siteIds[name] = rows[0]!.id;
    await pool.query(`INSERT INTO user_role (user_id, role, reason) VALUES ($1, $2, 'test')`, [
      siteIds[name],
      role,
    ]);
  }

  beforeAll(async () => {
    for (const [name, value] of Object.entries(SECRETS)) vi.stubEnv(name, value);
    vi.stubEnv('WEB_BASE_URL', 'https://site.test');
    // No job of a channel configured above may start here.
    vi.stubEnv('INGESTION_SCHEDULE', '');
    const setup = new Pool({ connectionString: DATABASE_URL });
    await setup.query(`CREATE SCHEMA ${SCHEMA}`);
    for (const table of OWN_TABLES)
      await setup.query(`CREATE TABLE ${SCHEMA}.${table} (LIKE public.${table} INCLUDING ALL)`);
    await setup.end();
    pool = new Pool({ connectionString: DATABASE_URL, options: `-c search_path=${SCHEMA},public` });
    const module = await Test.createTestingModule({ imports: [DatabaseModule, ConsoleSiteModule] })
      .overrideProvider(PG_POOL)
      .useValue(pool)
      .overrideProvider(CONSOLE_OPTIONS)
      .useValue({ secret: 'console-site-secret-'.repeat(3), cookieSecure: false })
      .overrideProvider(IDENTITY_OPTIONS)
      .useValue({
        ...DEFAULT_IDENTITY_OPTIONS,
        sessionSecret: 'test-secret-'.repeat(4),
        webBaseUrl: 'https://site.test',
        cookieSecure: false,
        signupsClosed: true,
      })
      .overrideProvider(ConsoleSessions)
      .useValue({ person: async () => as })
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    store = app.get(PostgresConsoleStore);
    for (const person of [OWNER, MATE])
      await pool.query(
        `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, $3, 'x')`,
        [person.id, person.username, person.display_name],
      );
    await siteAccount('boss', 'admin');
    await siteAccount('second', 'admin');
    for (const [index, id] of teams.entries())
      await pool.query(
        `INSERT INTO team (id, country_id, name, kind, gender) VALUES ($1, $2, $3, 'club', 'men')`,
        [id, ENGLAND, `Settingsford ${RUN} ${index === 0 ? 'Rovers' : 'Albion'}`],
      );
    await pool.query(
      `INSERT INTO fixture (id, season_id, stage_id, kickoff_at, status)
       VALUES ($1, $2, $3, now() + interval '2 days', 'scheduled')`,
      [fixture, PL_2025, REGULAR_SEASON],
    );
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side)
       VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [fixture, ...teams],
    );
    source = (
      await pool.query<{ id: string }>(
        `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language)
         VALUES ($1, 'https://source.test', $2, 'rss', 'headline', 'en') RETURNING id`,
        [`Source ${RUN}`, `https://source.test/${RUN}.xml`],
      )
    ).rows[0]!.id;
    story = (await pool.query<{ id: string }>(`INSERT INTO story DEFAULT VALUES RETURNING id`))
      .rows[0]!.id;
    const article = await pool.query<{ id: string }>(
      `INSERT INTO article (source_id, story_id, external_id, url) VALUES ($1, $2, $3, $4) RETURNING id`,
      [source, story, RUN, `https://source.test/${RUN}/1`],
    );
    await pool.query(
      `INSERT INTO article_version (article_id, language, version_number, headline, published_at)
       VALUES ($1, 'en', 1, $2, now())`,
      [article.rows[0]!.id, `Settingsford ${RUN} sign a goalkeeper`],
    );
    await pool.query(`UPDATE story SET promoted_article_id = $2 WHERE id = $1`, [
      story,
      article.rows[0]!.id,
    ]);
  }, 60_000);

  beforeEach(async () => {
    as = OWNER;
    vi.restoreAllMocks();
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM console_audit WHERE actor_id = ANY($1::uuid[])`, [PEOPLE]);
      await client.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [
        Object.values(siteIds),
      ]);
    });
    for (const table of OWN_TABLES) await pool.query(`TRUNCATE ${SCHEMA}.${table}`);
    await pool.query(`DELETE FROM story_hidden WHERE story_id = $1`, [story]);
    await pool.query(`UPDATE user_account SET status = 'active' WHERE id = ANY($1::uuid[])`, [
      Object.values(siteIds),
    ]);
    for (const id of Object.values(siteIds))
      await pool.query(
        `INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'test')
         ON CONFLICT DO NOTHING`,
        [id],
      );
    await link(OWNER, 'boss');
    await link(MATE, 'second');
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (app === undefined) return;
    await pool.query(`DELETE FROM story_hidden WHERE story_id = $1`, [story]);
    await pool.query(`UPDATE story SET promoted_article_id = NULL WHERE id = $1`, [story]);
    await pool.query(`DELETE FROM article WHERE source_id = $1`, [source]);
    await pool.query(`DELETE FROM story WHERE id = $1`, [story]);
    await pool.query(`DELETE FROM news_source WHERE id = $1`, [source]);
    await pool.query(`DELETE FROM fixture_participant WHERE fixture_id = $1`, [fixture]);
    await pool.query(`DELETE FROM fixture WHERE id = $1`, [fixture]);
    await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [teams]);
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM console_audit WHERE actor_id = ANY($1::uuid[])`, [PEOPLE]);
      await client.query(
        `DELETE FROM console_audit WHERE target_id = ANY($1::text[]) OR reason = 'spec'`,
        [PEOPLE],
      );
      await client.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [
        Object.values(siteIds),
      ]);
    });
    await pool.query(`DROP SCHEMA ${SCHEMA} CASCADE`);
    await pool.query(`DELETE FROM console_user WHERE id = ANY($1::uuid[])`, [PEOPLE]);
    await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [
      Object.values(siteIds),
    ]);
    await app.close();
    await pool.end().catch(() => undefined);
  }, 60_000);

  describe('read', () => {
    it('is for a console session alone', async () => {
      as = null;
      for (const path of ['', '/matches?q=x', '/stories?q=x']) {
        const refused = await get(path);
        expect(refused.statusCode, path).toBe(401);
        expect(refused.json<ApiError>().error).toBe('unauthenticated');
      }
    });

    it('answers every part, and says whether this person may change it', async () => {
      const answer = await page();
      expect(answer).toMatchObject({ acting: 'ready', owner: true, hidden_stories: [] });
      expect(answer.switches).toEqual([
        { name: 'chat', paused: false, reason: null, changed_by: null, changed_at: null },
        { name: 'panel', paused: false, reason: null, changed_by: null, changed_at: null },
      ]);
      expect(answer.features).toEqual([]);
      expect(answer.languages!.every((one) => one.held === null && one.released === null)).toBe(
        true,
      );
      expect(answer.orders!.map((order) => [order.locale, order.own])).toEqual([
        [null, true],
        ['en', answer.orders![1]!.placed > 0],
      ]);
      expect(answer.orders![0]!.total).toBeGreaterThan(0);

      as = MATE;
      expect(await page()).toMatchObject({ acting: 'ready', owner: false });
      await link(MATE, null);
      expect((await page()).acting).toBe('not_linked');
      await link(MATE, 'second');
      await pool.query(`DELETE FROM user_role WHERE user_id = $1`, [siteIds['second']]);
      expect((await page()).acting).toBe('link_closed');
    });

    it('says of the server exactly five words, and never what is set there', async () => {
      const response = await get();
      const { server } = response.json<ConsoleSiteResponse>();
      expect(Object.keys(server!).sort()).toEqual([
        'channel_post',
        'email',
        'push',
        'signups',
        'written_text',
      ]);
      expect(server!.signups).toBe('closed');
      for (const [field, word] of Object.entries(server!))
        expect(field === 'signups' ? ['open', 'closed'] : ['on', 'off'], field).toContain(word);
      expect(response.body).not.toContain('sentinel');
    });

    it('calls each channel on or off by its own state', async () => {
      const set = (email: boolean, push: boolean, channel: boolean, text: boolean) => {
        const state = (on: boolean) => ({ state: on ? 'configured' : 'absent' });
        vi.spyOn(app.get(DeliveryService), 'describe').mockReturnValue({
          email: state(email),
          push: state(push),
        } as never);
        vi.spyOn(app.get(ChannelPostService), 'health').mockResolvedValue({
          channel: state(channel),
          scheduled: true,
        } as never);
        vi.spyOn(app.get(IntelligenceService), 'describe').mockReturnValue({
          absent: !text,
        } as never);
      };
      for (const only of [0, 1, 2, 3]) {
        const on = [0, 1, 2, 3].map((index) => index === only);
        set(on[0]!, on[1]!, on[2]!, on[3]!);
        const words = on.map((one) => (one ? 'on' : 'off'));
        expect((await page()).server, String(only)).toEqual({
          signups: 'closed',
          email: words[0],
          push: words[1],
          channel_post: words[2],
          written_text: words[3],
        });
      }
    });

    it('lists an order set one competition after another as one change', async () => {
      const actor = siteIds['boss'];
      const twice = randomUUID();
      const set = (at: string, reason: string, locale: string | null = null, id = twice) =>
        pool.query(
          `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, next, created_at)
           VALUES ($1, 'catalog.competition_order_set', 'competition', $2, $3, $4, $5)`,
          [actor, id, reason, locale === null ? {} : { locale }, at],
        );
      try {
        // One of them moved twice: it is still one competition.
        for (const minute of ['04', '05']) await set(`2099-01-01T10:${minute}:00Z`, 'by hand');
        for (const minute of ['06', '07'])
          await set(`2099-01-01T10:${minute}:00Z`, 'by hand', null, randomUUID());
        await set('2099-01-01T10:08:00Z', 'by hand', 'en');
        await set('2099-01-01T10:09:00Z', 'another reason');
        const { changes } = await page();
        expect(
          changes!.slice(0, 3).map(({ reason, locale, count, at }) => [reason, locale, count, at]),
        ).toEqual([
          ['another reason', null, 1, '2099-01-01T10:09:00.000Z'],
          ['by hand', 'en', 1, '2099-01-01T10:08:00.000Z'],
          ['by hand', null, 3, '2099-01-01T10:07:00.000Z'],
        ]);
      } finally {
        await withTriggersOff(pool, async (client) => {
          await client.query(`DELETE FROM audit_log WHERE actor_id = $1`, [actor]);
        });
      }
    });

    it('leaves the page standing when a part cannot be read, and does not call it off', async () => {
      vi.spyOn(app.get(HomepageFeatureService), 'featuredMatches').mockRejectedValue(
        new Error('spec'),
      );
      const answer = await page();
      expect(answer.features).toBeNull();
      expect(answer.switches).toHaveLength(2);
    });

    it('finds a match by a team, and a story by its link, its id or its words', async () => {
      const found = (
        await get(`/matches?q=${encodeURIComponent(`settingsford ${RUN}`)}`)
      ).json<ConsoleSiteMatchesResponse>();
      expect(found.matches.map((match) => match.id)).toEqual([fixture]);
      expect(found.matches[0]).toMatchObject({ home: { id: teams[0] }, away: { id: teams[1] } });
      expect((await get('/matches?q=x')).statusCode).toBe(400);

      const stories = async (q: string) => {
        const response = await get(`/stories?q=${encodeURIComponent(q)}`);
        return response.statusCode === 200
          ? response.json<ConsoleSiteStoriesResponse>().stories.map((one) => one.id)
          : response.statusCode;
      };
      expect(await stories(`https://site.test/fa/news/story/${story}?from=x`)).toEqual([story]);
      expect(await stories(story.toUpperCase())).toEqual([story]);
      expect(await stories(`settingsford ${RUN}`)).toEqual([story]);
      expect(await stories(randomUUID())).toEqual([]);
      // Another site's link, whatever it ends with, is refused and never opened.
      expect(await stories(`https://site.test.evil.test/fa/news/story/${story}`)).toBe(400);
      expect(await stories(`https://site.test/fa/news/${story}`)).toBe(400);
    });
  });
});
