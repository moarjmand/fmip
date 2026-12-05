import { randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type {
  AdminIncidentResponse,
  ConversationPage,
  IncidentSwitchesResponse,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PG_POOL, DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { parseIncidentArgs } from '../../cli/incident';
import { ConversationsModule } from '../conversations/conversations.module';
import { MODEL_CLIENT, ModelClient } from '../forecast/forecast.service';
import { IdentityModule } from '../identity/identity.module';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { CaptureMailer, MAILER } from '../identity/internal/mailer';
import { PostgresFollowingFeedStore } from '../following-feed/internal/following-feed-store';
import { GroupsModule } from '../groups/groups.module';
import { PostgresNewsImageStore } from '../news/internal/news-image-store';
import { NO_FILTERS, PostgresNewsReadStore } from '../news/internal/news-read-store';
import { PostgresSavedArticlesStore } from '../news/internal/saved-articles-store';
import { PostgresNotificationsStore } from '../notifications/internal/notifications-store';
import { PostgresCommunitySearchStore } from '../search/internal/community-search-store';
import { PanelModule } from '../panel/panel.module';
import { SocialModule } from '../social/social.module';
import { IncidentModule } from './incident.module';
import { IncidentSwitchesService, SWITCH_CACHE_MS } from './incident.service';
import { PostgresIncidentStore } from './internal/incident-store';

/**
 * Incident switches without a deploy (T-2016, D-488), over Postgres and the
 * real controllers: administrators only, each change with a reason and an
 * audit row carrying the value before (rule 10); a paused chat or panel
 * answers 503 `posting_paused` and keeps what was written readable; a hidden
 * story is gone from the lists and its page, and comes back when shown.
 *
 * **Isolation.** The switches are global, and other suites post messages and
 * panel posts against the same database at the same time. So this suite's
 * pool puts a schema of its own first on `search_path`, holding its own
 * `incident_switch`: everything else (members, conversations, stories,
 * `story_hidden`, `audit_log`) is the shared table, and no other suite ever
 * sees this one's pause. The hidden story is one of this suite's own.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const SCHEMA = `t2016_${RUN}`;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const NOWHERE = '00000000-0000-4000-8000-0000000fffff';
const TEAM = randomUUID();
const IMAGE = `news/${randomUUID()}.jpg`;

function cookieValue(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return /^fmip_session=([^;]*)/.exec(header ?? '')?.[1] ?? '';
}

describe('the incident command line', () => {
  it('needs an administrator, a reason and a known switch or a story id', () => {
    expect(parseIncidentArgs(['status'])).toEqual({ kind: 'status' });
    expect(
      parseIncidentArgs(['pause', '--switch', 'chat', '--by', 'boss', '--reason', 'spam wave']),
    ).toEqual({ kind: 'switch', name: 'chat', paused: true, by: 'boss', reason: 'spam wave' });
    expect(
      parseIncidentArgs(['resume', '--switch', 'panel', '--by', 'boss', '--reason', 'calm']),
    ).toMatchObject({ kind: 'switch', name: 'panel', paused: false });
    expect(
      parseIncidentArgs([
        'hide-story',
        '--id',
        NOWHERE.toUpperCase(),
        '--by',
        'boss',
        '--reason',
        'defamatory',
      ]),
    ).toEqual({ kind: 'story', id: NOWHERE, hidden: true, by: 'boss', reason: 'defamatory' });
    expect(parseIncidentArgs(['pause', '--switch', 'chat', '--reason', 'x'])).toMatchObject({
      kind: 'error',
      message: expect.stringMatching(/--by/),
    });
    expect(parseIncidentArgs(['pause', '--switch', 'chat', '--by', 'boss'])).toMatchObject({
      kind: 'error',
      message: expect.stringMatching(/--reason/),
    });
    expect(
      parseIncidentArgs(['pause', '--switch', 'news', '--by', 'boss', '--reason', 'x']),
    ).toMatchObject({ kind: 'error', message: expect.stringMatching(/chat, panel/) });
    expect(
      parseIncidentArgs(['hide-story', '--id', 'abc', '--by', 'boss', '--reason', 'x']),
    ).toMatchObject({ kind: 'error' });
    expect(parseIncidentArgs(['status', '--by', 'boss'])).toMatchObject({ kind: 'error' });
    expect(parseIncidentArgs(['wipe'])).toMatchObject({ kind: 'error' });
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('incident switches', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  const cookies = new Map<string, string>();
  const ids = new Map<string, string>();
  const admin = `ic_${RUN}a`;
  const ada = `ic_${RUN}b`;
  const bo = `ic_${RUN}c`;
  let room = '';
  let source = '';
  let story = '';

  async function register(username: string): Promise<void> {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username,
        display_name: `Member ${username}`,
        email: `${username}@example.test`,
        password: 'a perfectly fine passphrase',
        country_id: ENGLAND,
        preferred_language: 'en',
        timezone: 'Europe/London',
        accept_rules: true,
      },
    });
    expect(response.statusCode).toBe(201);
    cookies.set(username, cookieValue(response.headers['set-cookie']));
    const { rows } = await pool.query<{ id: string }>(
      `UPDATE user_account SET email_verified_at = now() WHERE username = $1 RETURNING id`,
      [username],
    );
    ids.set(username, rows[0]!.id);
  }

  const as = (who: string | null) =>
    who === null ? {} : { cookie: `fmip_session=${cookies.get(who) ?? ''}` };
  const get = (url: string, who: string | null = null) =>
    app.inject({ method: 'GET', url, headers: as(who) });
  const post = (url: string, payload: unknown, who: string | null) =>
    app.inject({
      method: 'POST',
      url,
      payload: payload as Record<string, unknown>,
      headers: as(who),
    });
  const state = async () => (await get('/incident-switches')).json<IncidentSwitchesResponse>();
  const audits = async (targetId: string) =>
    (
      await pool.query<{
        action: string;
        actor_id: string;
        reason: string;
        previous: Record<string, unknown>;
        next: Record<string, unknown>;
      }>(
        `SELECT action, actor_id, reason, previous, next FROM audit_log
          WHERE target_id = $1 AND actor_id = $2 ORDER BY created_at, id`,
        [targetId, ids.get(admin)],
      )
    ).rows;

  beforeAll(async () => {
    const setup = new Pool({ connectionString: DATABASE_URL });
    await setup.query(`CREATE SCHEMA ${SCHEMA}`);
    await setup.query(
      `CREATE TABLE ${SCHEMA}.incident_switch (LIKE public.incident_switch INCLUDING ALL)`,
    );
    await setup.end();
    pool = new Pool({
      connectionString: DATABASE_URL,
      options: `-c search_path=${SCHEMA},public`,
    });

    const moduleRef = await Test.createTestingModule({
      imports: [
        DatabaseModule,
        IdentityModule,
        ConversationsModule,
        SocialModule,
        GroupsModule,
        PanelModule,
        IncidentModule,
      ],
    })
      .overrideProvider(PG_POOL)
      .useValue(pool)
      .overrideProvider(MAILER)
      .useValue(new CaptureMailer())
      .overrideProvider(IDENTITY_OPTIONS)
      .useValue({
        ...DEFAULT_IDENTITY_OPTIONS,
        sessionSecret: 'test-secret-'.repeat(4),
        webBaseUrl: 'http://web.test',
        cookieSecure: false,
      })
      .overrideProvider(MODEL_CLIENT)
      .useValue(new ModelClient({ baseUrl: 'http://model.test' }))
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    for (const username of [admin, ada, bo]) await register(username);
    await pool.query(
      `INSERT INTO user_role (user_id, role, granted_by, reason)
       VALUES ($1, 'admin', $1, 'the incident switch test')`,
      [ids.get(admin)],
    );
    expect((await post(`/me/friend-requests/${bo}`, {}, ada)).statusCode).toBe(204);
    expect((await post(`/me/friend-requests/${ada}/accept`, {}, bo)).statusCode).toBe(204);
    const opened = await post(`/me/conversations/direct/${bo}`, {}, ada);
    expect(opened.statusCode).toBeLessThan(300);
    room = opened.json<{ id: string }>().id;

    const src = await pool.query<{ id: string }>(
      `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language,
                               image_licence, image_licence_url, image_credit, image_hosts)
       VALUES ($1, 'https://incident.test', $2, 'rss', 'summary', 'en',
               'cc-by-4.0', 'https://creativecommons.org/licenses/by/4.0/',
               'A photographer', ARRAY['incident.test']) RETURNING id`,
      [`Incident ${RUN}`, `https://incident.test/${RUN}.xml`],
    );
    source = src.rows[0]!.id;
    const created = await pool.query<{ id: string }>(
      `INSERT INTO story DEFAULT VALUES RETURNING id`,
    );
    story = created.rows[0]!.id;
    const article = await pool.query<{ id: string }>(
      `INSERT INTO article (source_id, story_id, external_id, url, fetched_at)
       VALUES ($1, $2, $3, $4, now()) RETURNING id`,
      [source, story, `incident-${RUN}`, `https://incident.test/${RUN}/1`],
    );
    await pool.query(
      `INSERT INTO article_version (article_id, language, version_number, headline, summary, published_at)
       VALUES ($1, 'en', 1, $2, NULL, now())`,
      [article.rows[0]!.id, `A story to hide ${RUN}`],
    );
    await pool.query(`UPDATE story SET promoted_article_id = $2 WHERE id = $1`, [
      story,
      article.rows[0]!.id,
    ]);
    // Filed to a team of this suite's own (the Following feed), with a stored
    // photo (written as the image job would, past its write trigger).
    await pool.query(
      `INSERT INTO team (id, country_id, name, kind, gender) VALUES ($1, $2, $3, 'club', 'men')`,
      [TEAM, ENGLAND, `Incidentford ${RUN}`],
    );
    await pool.query(
      `INSERT INTO article_entity (article_id, entity_type, entity_id) VALUES ($1, 'team', $2)`,
      [article.rows[0]!.id, TEAM],
    );
    await withTriggersOff(pool, async (client) => {
      await client.query(
        `INSERT INTO article_image (article_id, source_url, state, reason, file_key, content_type,
                                    byte_size, credit, licence, licence_url)
         VALUES ($1, 'https://incident.test/p.jpg', 'stored', 'test', $2, 'image/jpeg', 10,
                 'A photographer', 'cc-by-4.0', 'https://creativecommons.org/licenses/by/4.0/')`,
        [article.rows[0]!.id, IMAGE],
      );
    });
  }, 60_000);

  afterAll(async () => {
    const everyone = [...ids.values()];
    if (story === '') {
      await app.close();
      return;
    }
    await pool.query(`DELETE FROM story_hidden WHERE story_id = $1`, [story]);
    await pool.query(`DELETE FROM saved_article WHERE user_id = ANY($1::uuid[])`, [everyone]);
    await pool.query(`DELETE FROM notification WHERE user_id = ANY($1::uuid[])`, [everyone]);
    await pool.query(`UPDATE story SET promoted_article_id = NULL WHERE id = $1`, [story]);
    await pool.query(`DELETE FROM article WHERE source_id = $1`, [source]);
    await pool.query(`DELETE FROM story WHERE id = $1`, [story]);
    await pool.query(`DELETE FROM news_source WHERE id = $1`, [source]);
    await pool.query(`DELETE FROM team WHERE id = $1`, [TEAM]);
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM message WHERE author_id = ANY($1::uuid[])`, [everyone]);
      await client.query(`DELETE FROM rate_window WHERE user_id = ANY($1::uuid[])`, [everyone]);
      await client.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [everyone]);
    });
    await pool.query(`DROP SCHEMA ${SCHEMA} CASCADE`);
    await pool.query(`DELETE FROM user_account WHERE username LIKE $1`, [`ic_${RUN}%`]);
    await app.close();
  }, 60_000);

  it('is for administrators only, and every change needs a reason', async () => {
    expect((await get('/admin/incident')).statusCode).toBe(401);
    expect((await get('/admin/incident', ada)).statusCode).toBe(403);
    expect((await post('/admin/incident/chat/pause', { reason: 'x' }, null)).statusCode).toBe(401);
    expect((await post('/admin/incident/chat/pause', { reason: 'x' }, ada)).statusCode).toBe(403);
    expect((await post('/admin/incident/chat/pause', { reason: ' ' }, admin)).statusCode).toBe(400);
    expect((await post('/admin/incident/news/pause', { reason: 'x' }, admin)).statusCode).toBe(404);
    expect((await post('/admin/incident/chat/stop', { reason: 'x' }, admin)).statusCode).toBe(404);
    const listed = (await get('/admin/incident', admin)).json<AdminIncidentResponse>();
    expect(listed.switches.map((s) => [s.name, s.paused])).toEqual([
      ['chat', false],
      ['panel', false],
    ]);
    expect(await state()).toMatchObject({ chat_paused: false, panel_paused: false });
  });

  it('pauses the chat: a send is a 503 and what was written is still read', async () => {
    const before = await post(`/me/conversations/${room}/messages`, { body: 'before' }, ada);
    expect(before.statusCode).toBe(201);

    const paused = await post('/admin/incident/chat/pause', { reason: 'spam wave' }, admin);
    expect(paused.statusCode).toBe(204);
    expect(await state()).toMatchObject({ chat_paused: true, panel_paused: false });

    const refused = await post(`/me/conversations/${room}/messages`, { body: 'during' }, ada);
    expect(refused.statusCode).toBe(503);
    expect(refused.json()).toEqual({
      error: 'posting_paused',
      message: 'Posting is paused for now. Everything already written can still be read.',
    });
    // A new group thread is chat too, and so is a group poll.
    expect(
      (await post(`/groups/no-such-${RUN}/threads`, { fixture_id: NOWHERE }, ada)).statusCode,
    ).toBe(503);
    expect(
      (
        await post(
          `/groups/no-such-${RUN}/polls`,
          { question: 'Who wins?', options: ['Home', 'Away'] },
          ada,
        )
      ).statusCode,
    ).toBe(503);

    const read = await get(`/me/conversations/${room}`, bo);
    expect(read.statusCode).toBe(200);
    expect(read.json<ConversationPage>().messages.map((m) => m.body)).toEqual(['before']);

    // Pausing twice changes nothing and says so.
    expect((await post('/admin/incident/chat/pause', { reason: 'again' }, admin)).statusCode).toBe(
      400,
    );

    expect(
      (await post('/admin/incident/chat/resume', { reason: 'wave over' }, admin)).statusCode,
    ).toBe(204);
    expect(
      (await post(`/me/conversations/${room}/messages`, { body: 'after' }, bo)).statusCode,
    ).toBe(201);

    expect(await audits('chat')).toEqual([
      expect.objectContaining({
        action: 'incident.pause',
        reason: 'spam wave',
        previous: { paused: false },
        next: { paused: true },
      }),
      expect.objectContaining({
        action: 'incident.resume',
        reason: 'wave over',
        previous: expect.objectContaining({ paused: true, reason: 'spam wave' }),
        next: { paused: false },
      }),
    ]);
  });

  it('pauses the panels: a post is a 503 before anything else is asked', async () => {
    const url = `/fixtures/${NOWHERE}/panel`;
    expect((await post(url, { body: 'hello' }, ada)).statusCode).toBe(404);
    expect(
      (await post('/admin/incident/panel/pause', { reason: 'abuse on panels' }, admin)).statusCode,
    ).toBe(204);
    const refused = await post(url, { body: 'hello' }, ada);
    expect(refused.statusCode).toBe(503);
    expect(refused.json<{ error: string }>().error).toBe('posting_paused');
    // A guest is still asked to sign in first; reading is untouched.
    expect((await post(url, { body: 'hello' }, null)).statusCode).toBe(401);
    expect(
      (await post('/admin/incident/panel/resume', { reason: 'calm again' }, admin)).statusCode,
    ).toBe(204);
    expect((await post(url, { body: 'hello' }, ada)).statusCode).toBe(404);
  });

  it('reads a switch the command line set within the cache window, not per post', async () => {
    const service = app.get(IncidentSwitchesService);
    const store = app.get(PostgresIncidentStore);
    let clock = 1_000_000;
    service.now = () => clock;
    service.forget();
    expect(await service.paused('chat')).toBe(false);
    expect(await store.administrator(ada)).toBeNull();
    const actor = (await store.administrator(admin))!;
    expect(await store.setSwitch('chat', true, actor, 'from the terminal')).toBe('changed');
    expect(await service.paused('chat')).toBe(false);
    clock += SWITCH_CACHE_MS;
    expect(await service.paused('chat')).toBe(true);
    expect(await store.setSwitch('chat', true, actor, 'twice')).toBe('unchanged');
    expect(await store.setSwitch('chat', false, actor, 'done')).toBe('changed');
    clock += SWITCH_CACHE_MS;
    expect(await service.paused('chat')).toBe(false);
    service.now = Date.now;
    service.forget();
  });

  it('hides a story from the lists and its page, and shows it again', async () => {
    const news = new PostgresNewsReadStore(pool);
    const reader = ids.get(ada)!;
    const saved = new PostgresSavedArticlesStore(pool);
    const notifications = new PostgresNotificationsStore(pool);
    expect(await saved.save(reader, story, 100, 'en')).toBe('saved');
    await notifications.write({
      userId: reader,
      kind: 'transfer_news',
      subjectType: 'story',
      subjectId: story,
      dedupeKey: `transfer_news:${story}`,
    });
    // Every other reader's way to the story (sec-2026-12-05-01, -02).
    const elsewhere = async () => {
      const mine = (await saved.list(reader, 100, 'en')).find((r) => r.story_id === story);
      const found = await new PostgresCommunitySearchStore(pool).stories(
        `story to hide ${RUN}`,
        10,
        'en',
      );
      const fed = await new PostgresFollowingFeedStore(pool).stories(
        [TEAM],
        [],
        {
          since: new Date(Date.now() - 3_600_000).toISOString(),
          until: new Date(Date.now() + 60_000).toISOString(),
        },
        reader,
        'en',
      );
      const alert = (await notifications.inbox(reader, 50)).find((n) => n.subject_id === story);
      return {
        saved: mine?.state,
        savedHeadline: mine?.headline ?? null,
        searched: found.some((r) => r.story_id === story),
        fed: fed.some((r) => r.story_id === story),
        alerted: alert?.headline ?? null,
        image: (await new PostgresNewsImageStore(pool).servable(IMAGE)) !== null,
      };
    };
    const shown = {
      saved: 'available',
      savedHeadline: `A story to hide ${RUN}`,
      searched: true,
      fed: true,
      alerted: `Transfer: A story to hide ${RUN}`,
      image: true,
    };
    expect(await elsewhere()).toEqual(shown);
    const listed = async (locale: string | null) =>
      (await news.latest({ ...NO_FILTERS }, locale, null, 40)).cards.map((c) => c.story_id);
    for (const locale of ['en', null]) {
      expect(await listed(locale)).toContain(story);
      expect(await news.story(story, locale, null)).not.toBeNull();
    }

    expect(
      (await post(`/admin/incident/stories/${NOWHERE}/hide`, { reason: 'x' }, admin)).statusCode,
    ).toBe(404);
    expect(
      (await post(`/admin/incident/stories/${story}/hide`, { reason: 'legal complaint' }, admin))
        .statusCode,
    ).toBe(204);
    expect(
      (await post(`/admin/incident/stories/${story}/hide`, { reason: 'again' }, admin)).statusCode,
    ).toBe(400);
    for (const locale of ['en', 'fa', null]) {
      expect(await listed(locale)).not.toContain(story);
      expect(await news.story(story, locale, null)).toBeNull();
    }
    const admin_ = (await get('/admin/incident', admin)).json<AdminIncidentResponse>();
    expect(admin_.hidden_stories).toContainEqual(
      expect.objectContaining({ story_id: story, reason: 'legal complaint', hidden_by: admin }),
    );
    // The member keeps the row, with nothing of the story on it.
    expect(await elsewhere()).toEqual({
      saved: 'unavailable',
      savedHeadline: null,
      searched: false,
      fed: false,
      alerted: null,
      image: false,
    });
    // Nothing of the story is gone.
    expect((await pool.query(`SELECT 1 FROM article WHERE story_id = $1`, [story])).rowCount).toBe(
      1,
    );

    expect(
      (await post(`/admin/incident/stories/${story}/show`, { reason: 'cleared' }, admin))
        .statusCode,
    ).toBe(204);
    expect(
      (await post(`/admin/incident/stories/${story}/show`, { reason: 'again' }, admin)).statusCode,
    ).toBe(404);
    expect(await listed('en')).toContain(story);
    expect(await news.story(story, 'en', null)).not.toBeNull();
    expect(await elsewhere()).toEqual(shown);

    expect(await audits(story)).toEqual([
      expect.objectContaining({ action: 'story.hide', previous: { hidden: false } }),
      expect.objectContaining({
        action: 'story.unhide',
        reason: 'cleared',
        previous: expect.objectContaining({ hidden: true, reason: 'legal complaint' }),
        next: { hidden: false },
      }),
    ]);
  });
});
