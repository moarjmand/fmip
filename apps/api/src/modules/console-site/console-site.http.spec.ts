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
import { ConsoleAudit } from '../agents-console/console-audit.service';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { PostgresConsoleStore } from '../agents-console/internal/console-store';
import { ConsolePeople } from '../agents-console/console-people.service';
import { ChannelPostService } from '../channel-post/channel-post.service';
import { DeliveryService } from '../delivery/delivery.service';
import { HomepageFeatureService } from '../homepage/homepage.service';
import {
  DEFAULT_IDENTITY_OPTIONS,
  IDENTITY_OPTIONS,
  IdentityService,
  hashPassword,
} from '../identity/identity.service';
import { IncidentSwitchesService } from '../incident/incident.service';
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
const OWN_TABLES = ['incident_switch', 'locale_hold', 'homepage_feature', 'signup_switch'];
const PASSWORD = 'a console password for the spec';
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
  /** The server's own word on sign-ups, as `SIGNUPS_CLOSED` would set it. */
  const identity = {
    ...DEFAULT_IDENTITY_OPTIONS,
    sessionSecret: 'test-secret-'.repeat(4),
    webBaseUrl: 'https://site.test',
    cookieSecure: false,
    signupsClosed: false,
  };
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
      .useValue(identity)
      .overrideProvider(ConsoleSessions)
      .useValue({ person: async () => as })
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    store = app.get(PostgresConsoleStore);
    for (const person of [OWNER, MATE])
      await pool.query(
        `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, $3, $4)`,
        [person.id, person.username, person.display_name, await hashPassword(PASSWORD)],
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
    identity.signupsClosed = false;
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

    it('says of the server exactly four words, and never what is set there', async () => {
      const response = await get();
      const { server } = response.json<ConsoleSiteResponse>();
      expect(Object.keys(server!).sort()).toEqual([
        'channel_post',
        'email',
        'push',
        'written_text',
      ]);
      for (const [field, word] of Object.entries(server!))
        expect(['on', 'off'], field).toContain(word);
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

  describe('changed', () => {
    const post = (path: string, payload: unknown = { reason: 'the spec asks' }) =>
      app.inject({
        method: 'POST',
        url: `/console/site/${path}`,
        payload: payload as Record<string, unknown>,
      });
    const code = async (response: ReturnType<typeof post>) => (await response).statusCode;
    /** Every change, with a body that is right for it. */
    const change = { reason: 'the spec asks' };
    const back = { ...change, seen: '2020-01-01T00:00:00.000Z' };
    const feature = { ...change, note: 'The derby', hours: 24 };
    const everyChange = (): [string, unknown][] => [
      ['switches/chat/pause', change],
      ['switches/chat/resume', back],
      [`stories/${story}/hide`, change],
      [`stories/${story}/show`, back],
      ['signups/close', change],
      ['signups/open', { ...back, password: PASSWORD }],
      [`matches/${fixture}/feature`, feature],
      [`matches/${fixture}/clear`, back],
      ['languages/fr/hold', change],
      ['languages/fr/release', back],
    ];
    const rows = async () => {
      const site = await pool.query<{ actor_id: string; action: string; reason: string }>(
        `SELECT actor_id, action, reason FROM audit_log
          WHERE actor_id = ANY($1::uuid[]) ORDER BY created_at`,
        [Object.values(siteIds)],
      );
      const own = await pool.query<{ actor_id: string; action: string; reason: string }>(
        `SELECT actor_id, action, reason FROM console_audit
          WHERE actor_id = ANY($1::uuid[]) ORDER BY created_at`,
        [PEOPLE],
      );
      return { site: site.rows, console: own.rows };
    };
    const nothingWritten = async () => expect(await rows()).toEqual({ site: [], console: [] });

    it('asks for a console session before it judges what was typed', async () => {
      as = null;
      for (const [path] of everyChange()) expect(await code(post(path, {})), path).toBe(401);
      as = OWNER;
      for (const [path] of everyChange()) {
        const refused = await post(path, { reason: ' ' });
        expect(refused.statusCode, path).toBe(400);
        expect(refused.json<ApiError>().fields, path).toHaveProperty('reason');
      }
      await nothingWritten();
    });

    it('changes nothing without an active site administrator behind the account', async () => {
      as = MATE;
      await link(MATE, null);
      for (const [path, body] of everyChange())
        expect(await code(post(path, body)), path).toBe(403);
      await link(MATE, 'second');
      await pool.query(`UPDATE user_account SET status = 'suspended' WHERE id = $1`, [
        siteIds['second'],
      ]);
      for (const [path, body] of everyChange())
        expect(await code(post(path, body)), path).toBe(403);
      await pool.query(`UPDATE user_account SET status = 'active' WHERE id = $1`, [
        siteIds['second'],
      ]);
      await pool.query(`DELETE FROM user_role WHERE user_id = $1`, [siteIds['second']]);
      for (const [path, body] of everyChange())
        expect(await code(post(path, body)), path).toBe(403);
      await nothingWritten();
      expect((await page()).switches!.every((one) => !one.paused)).toBe(true);
    });

    it("leaves a language to the console's owner", async () => {
      as = MATE;
      expect(await code(post('languages/fr/hold'))).toBe(403);
      expect(await code(post('switches/panel/pause'))).toBe(200);
      as = OWNER;
      expect(await code(post('languages/fr/hold'))).toBe(200);
      const held = (await page()).languages!.find((one) => one.locale === 'fr')!.held!;
      expect(held).toMatchObject({ by: `cs_${RUN}_boss`, reason: 'the spec asks' });
      expect(await code(post('languages/fr/release', back))).toBe(409);
      expect(await code(post('languages/fr/release', { ...change, seen: held.at }))).toBe(200);
      const language = (await page()).languages!.find((one) => one.locale === 'fr')!;
      expect(language).toMatchObject({ held: null, released: { reason: 'the spec asks' } });
      for (const locale of ['en', 'xx', 'FR'])
        expect(await code(post(`languages/${locale}/hold`)), locale).toBe(404);
    });

    it('pauses at once in this process, writes both audits, and lists the change', async () => {
      const switches = app.get(IncidentSwitchesService);
      expect(await switches.paused('chat')).toBe(false);
      const paused = await post('switches/chat/pause', { reason: 'spam wave' });
      expect(paused.statusCode).toBe(200);
      expect(await switches.paused('chat')).toBe(true);
      expect(await rows()).toEqual({
        site: [{ actor_id: siteIds['boss'], action: 'incident.pause', reason: 'spam wave' }],
        console: [{ actor_id: OWNER.id, action: 'site.switch_paused', reason: 'spam wave' }],
      });
      const answer = await page();
      const chat = answer.switches!.find((one) => one.name === 'chat')!;
      expect(chat).toMatchObject({ paused: true, changed_by: `cs_${RUN}_boss` });
      expect(answer.changes![0]).toMatchObject({
        action: 'incident.pause',
        about: 'chat',
        by: `cs_${RUN}_boss`,
        at: chat.changed_at,
        count: 1,
      });
      // Paused already; opened from another pause than the one in force; then from it.
      expect(await code(post('switches/chat/pause'))).toBe(409);
      expect(await code(post('switches/chat/resume', back))).toBe(409);
      expect(await code(post('switches/chat/resume', { ...change, seen: chat.changed_at }))).toBe(
        200,
      );
      expect(await switches.paused('chat')).toBe(false);
      expect((await rows()).site).toHaveLength(2);
      expect(await code(post('switches/signups/pause'))).toBe(404);
    });

    describe('sign-ups (T-2308, D-592)', () => {
      const register = async (name: string) => {
        const response = await app.inject({
          method: 'POST',
          url: '/auth/register',
          payload: {
            username: `cs_${RUN}_${name}`,
            display_name: 'Newcomer',
            email: `cs_${RUN}_${name}@example.test`,
            password: 'correct horse battery staple',
            country_id: ENGLAND,
            preferred_language: 'en',
            timezone: 'UTC',
            accept_rules: true,
          },
        });
        const { rows: made } = await pool.query<{ id: string }>(
          `SELECT id FROM user_account WHERE username = $1`,
          [`cs_${RUN}_${name}`],
        );
        if (made[0] !== undefined)
          await pool.query(`DELETE FROM user_account WHERE id = $1`, [made[0].id]);
        return { status: response.statusCode, error: response.json<ApiError>().error, made };
      };
      const refused = { status: 403, error: 'registration_closed', made: [] };
      const open = (seen: string, password = PASSWORD) =>
        post('signups/open', { ...change, seen, password });

      it('closes the door at once, and says who did', async () => {
        expect((await page()).signups).toEqual({ state: 'open', last: null });
        expect(await code(post('signups/close', { reason: 'bots' }))).toBe(200);
        expect(await register('during')).toEqual(refused);
        const { signups, changes } = await page();
        expect(signups).toMatchObject({
          state: 'closed',
          last: { by: `cs_${RUN}_boss`, reason: 'bots' },
        });
        expect(changes![0]).toMatchObject({
          action: 'signups.close',
          by: `cs_${RUN}_boss`,
          at: signups!.last!.at,
          about: null,
          entities: [],
        });
        expect(await code(post('signups/close'))).toBe(409);
      });

      it('opens it for the console password alone, and writes the password nowhere', async () => {
        expect(await code(post('signups/close', { reason: 'bots' }))).toBe(200);
        const seen = (await page()).signups!.last!.at;
        // The password first, then that it is still the closing the page showed.
        const wrong = await open(seen, 'not it');
        expect(wrong.statusCode).toBe(400);
        expect(wrong.json<ApiError>().fields).toHaveProperty('password');
        for (const password of ['', undefined, 7])
          expect(await code(post('signups/open', { ...change, seen, password }))).toBe(400);
        expect(await code(open(back.seen))).toBe(409);
        expect(await register('still')).toEqual(refused);
        expect(await code(open(seen))).toBe(200);
        expect((await register('after')).status).toBe(201);
        expect(await code(open(seen))).toBe(409);

        expect((await page()).signups).toMatchObject({
          state: 'open',
          last: { reason: 'the spec asks' },
        });
        const { rows: kept } = await pool.query<{
          action: string;
          previous: unknown;
          next: unknown;
        }>(`SELECT action, previous, next FROM audit_log WHERE actor_id = $1 ORDER BY created_at`, [
          siteIds['boss'],
        ]);
        expect(kept).toEqual([
          { action: 'signups.close', previous: { closed: false }, next: { closed: true } },
          {
            action: 'signups.open',
            previous: { closed: true, reason: 'bots', changed_at: seen },
            next: { closed: false },
          },
        ]);
        const { rows: console } = await pool.query<{ kept: string }>(
          `SELECT concat(action, reason, previous, next) AS kept FROM console_audit WHERE actor_id = $1`,
          [OWNER.id],
        );
        const written = console.map((row) => row.kept).join(' ');
        expect(written).toContain('site.signups_opened');
        for (const password of [PASSWORD, 'not it']) expect(written).not.toContain(password);
      });

      it('neither opens nor closes what the server closed, whatever its own row says', async () => {
        expect(await code(post('signups/close'))).toBe(200);
        const seen = (await page()).signups!.last!.at;
        identity.signupsClosed = true;
        expect((await page()).signups).toMatchObject({ state: 'closed_on_server' });
        expect(await register('server')).toEqual(refused);
        expect(await code(open(seen))).toBe(409);
        expect(await code(post('signups/close'))).toBe(409);
        expect(await register('server')).toEqual(refused);
        // The server opens again: the console's own closing still stands.
        identity.signupsClosed = false;
        expect((await page()).signups).toMatchObject({ state: 'closed' });
        expect(await register('server')).toEqual(refused);
      });

      it('makes no account while the switch cannot be read, and the page says it does not know', async () => {
        const ask = pool.query.bind(pool) as (...asked: unknown[]) => Promise<unknown>;
        vi.spyOn(pool, 'query').mockImplementation(((...asked: unknown[]) =>
          String(asked[0]).includes('signup_switch')
            ? Promise.reject(new Error('spec'))
            : ask(...asked)) as never);
        expect(await register('blind')).toMatchObject({ status: 500, made: [] });
        const answer = await page();
        expect(answer.signups).toBeNull();
        expect(answer.switches).toHaveLength(2);
      });

      // The spec's sessions are a stand-in: that the fifth one also ends the real
      // ones is held by the members' actions, which ask the same way.
      it('locks the name after five wrong passwords, and closing asks no lock', async () => {
        expect(await code(post('signups/close'))).toBe(200);
        const seen = (await page()).signups!.last!.at;
        try {
          for (const status of [400, 400, 400, 400, 401, 429])
            expect(await code(open(seen, 'not it'))).toBe(status);
          // Not even the right one, until the lock is over.
          expect(await code(open(seen))).toBe(429);
          expect((await page()).signups!.state).toBe('closed');
          const { rows: refused } = await pool.query<{ reason: string }>(
            `SELECT reason FROM console_audit
              WHERE actor_id = $1 AND action = 'console.password_refused'`,
            [OWNER.id],
          );
          expect(refused).toEqual(
            Array(4).fill({ reason: 'wrong password before opening sign-ups' }),
          );
          await pool.query(`TRUNCATE ${SCHEMA}.signup_switch`);
          expect(await code(post('signups/close'))).toBe(200);
        } finally {
          await pool.query(
            `UPDATE console_user SET failed_logins = 0, locked_until = NULL WHERE id = $1`,
            [OWNER.id],
          );
        }
      });

      it('lets two closings end as one', async () => {
        const both = await Promise.all([code(post('signups/close')), code(post('signups/close'))]);
        expect(both.sort()).toEqual([200, 409]);
        expect((await rows()).site).toHaveLength(1);
        expect(await app.get(IdentityService).signupsOpen()).toBe(false);
      });
    });

    it('hides a story and shows it again', async () => {
      expect(await code(post(`stories/${randomUUID()}/hide`))).toBe(404);
      expect(await code(post('stories/x/hide'))).toBe(404);
      expect(await code(post(`stories/${story}/hide`, { reason: 'a complaint' }))).toBe(200);
      const [hidden] = (await page()).hidden_stories!.filter((one) => one.id === story);
      expect(hidden).toMatchObject({
        headline: `Settingsford ${RUN} sign a goalkeeper`,
        hidden: { reason: 'a complaint' },
      });
      expect((await page()).changes![0]).toMatchObject({
        action: 'story.hide',
        about: hidden!.headline,
      });
      const { at } = hidden!.hidden!;
      expect(await code(post(`stories/${story}/show`, { ...change, seen: at }))).toBe(200);
      expect((await page()).hidden_stories!.filter((one) => one.id === story)).toEqual([]);
      // The audit is kept for good: the headline, perhaps hidden for the law, is not in it.
      const { rows: kept } = await pool.query<{ kept: string }>(
        `SELECT concat(previous, next) AS kept FROM console_audit WHERE actor_id = $1`,
        [OWNER.id],
      );
      expect(kept.map((row) => row.kept).join(' ')).not.toContain('goalkeeper');
    });

    it('puts a match on the home page with its note, and ends it', async () => {
      expect(await code(post(`matches/${randomUUID()}/feature`, feature))).toBe(404);
      expect(await code(post(`matches/${fixture}/feature`, feature))).toBe(200);
      expect(await code(post(`matches/${fixture}/feature`, feature))).toBe(409);
      const answer = await page();
      expect(answer.features).toHaveLength(1);
      expect(answer.features![0]).toMatchObject({
        note: 'The derby',
        match: { id: fixture, home: { id: teams[0] } },
      });
      expect(answer.changes![0]!.entities.map((team) => team.id)).toEqual(teams);
      const seen = answer.features![0]!.featured_at;
      expect(await code(post(`matches/${fixture}/clear`, back))).toBe(409);
      expect(await code(post(`matches/${fixture}/clear`, { ...change, seen }))).toBe(200);
      expect((await page()).features).toEqual([]);
      expect((await rows()).console.map((row) => row.action)).toEqual([
        'site.match_featured',
        'site.feature_ended',
      ]);
    });

    it('undoes the change when its audit row fails, or the right is lost before the end', async () => {
      const audit = app.get(ConsoleAudit);
      vi.spyOn(audit, 'write').mockRejectedValueOnce(new Error('spec'));
      expect(await code(post('switches/chat/pause'))).toBe(500);
      await nothingWritten();

      const people = app.get(ConsolePeople);
      vi.spyOn(people, 'siteAccount')
        .mockResolvedValueOnce(siteIds['boss']!)
        .mockResolvedValueOnce(null);
      expect(await code(post('switches/chat/pause'))).toBe(403);
      await nothingWritten();
      expect((await page()).switches!.every((one) => !one.paused)).toBe(true);
    });

    it('stops at the hour’s ceilings, sent at once, and never refuses a pause', async () => {
      const limit = async (name: string) =>
        (
          await pool.query<{ per_hour: number }>(
            `SELECT per_hour FROM rate_limit WHERE action = $1`,
            [name],
          )
        ).rows[0]!.per_hour;
      const used = async (action: string, count: number) => {
        await pool.query(
          `INSERT INTO console_audit (actor_id, actor_name, action, target_type, target_id, reason)
           SELECT $1, $2, $3, 'spec', 'spec', 'used up' FROM generate_series(1, $4)`,
          [OWNER.id, OWNER.username, action, count],
        );
      };
      expect(await limit('console_site_publish')).toBe(5);
      expect(await limit('console_site_change')).toBe(20);
      await used('site.match_featured', 5);
      const refused = await post(`matches/${fixture}/feature`, feature);
      expect(refused.statusCode).toBe(429);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);

      await used('site.story_hidden', 19);
      const both = await Promise.all([
        code(post(`stories/${story}/hide`)),
        code(post('languages/de/hold')),
      ]);
      expect(both.sort()).toEqual([200, 429]);
      expect(await code(post('switches/chat/pause'))).toBe(200);
      expect(await code(post('signups/close'))).toBe(200);
      const { at } = (await page()).signups!.last!;
      expect(await code(post('signups/open', { ...change, seen: at, password: PASSWORD }))).toBe(
        429,
      );
    });

    it('never writes a ceiling, whatever is asked', async () => {
      const before = (await pool.query(`SELECT * FROM rate_limit ORDER BY action`)).rows;
      for (const [path, body] of everyChange()) await post(path, body);
      expect((await pool.query(`SELECT * FROM rate_limit ORDER BY action`)).rows).toEqual(before);
    });
  });
});
