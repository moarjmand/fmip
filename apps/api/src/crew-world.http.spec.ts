import { randomUUID } from 'node:crypto';
import type { Type } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { type AuthUser, type ConsoleMe, isCrewMember } from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from './app.module';
import { PG_JOBS_POOL, PG_POOL, PG_REQUEST_POOL } from './database/database.module';
import { HTTP_APP_OPTIONS } from './http-options';
import { ConsoleSessions } from './modules/agents-console/console-sessions.service';
import { IdentityService } from './modules/identity/identity.service';
import { MatchAlertsStore } from './modules/match-alerts/internal/match-alerts-store';
import { PostgresBreakingAdminStore } from './modules/news/internal/breaking-admin-store';
import { PostgresStoryLabelStore } from './modules/news/internal/story-label-store';
import { PostgresPanelSocialStore } from './modules/panel/internal/panel-social-store';
import { PostgresPredictionStore } from './modules/predictions/internal/prediction-store';
import { FounderStore } from './modules/founder/internal/founder-store';
import { ActivityStore } from './modules/activity/internal/activity-store';
import { hashToken } from './modules/groups/group-invite-links.service';
import { CLOSED_TO_ROBOTS } from './testing/closed-to-robots';
import { WatchdogStore } from './modules/watchdog/internal/watchdog-store';
import { onePool } from './testing/one-pool';
import { insertCrew } from './testing/robot';

/**
 * The crew's world (T-2442, D-658). Six people follow, write, join, vote and
 * save. Every route that says something about them is asked. Then three of the
 * crew do everything a member can, more of it than the people did, and a second
 * copy of the API is asked the same: what it says about people is the same.
 *
 * Beside `two-worlds.http.spec.ts`, whose robots only predict. A route there
 * that is closed to those robots is open to the crew, so each of them stands
 * below with what must not move.
 *
 * One connection, one transaction, never committed.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PREMIER_LEAGUE = '00000000-0000-4000-8000-000000000201';
const [ONE, TWO] = ['00000000-0000-4000-8000-000000000601', '00000000-0000-4000-8000-000000000602'];
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const ADA = `cw_${RUN}_ada`;
const PEOPLE = ['ada', 'bo', 'cyd', 'dan', 'eve', 'fay'].map((name) => `cw_${RUN}_${name}`);
const CONSOLE_ID = randomUUID();
const world = {
  /** The match much discussed by people, and the one the crew talks about. */
  match: randomUUID(),
  other: randomUUID(),
  big: `cw-${RUN}-big`,
  small: `cw-${RUN}-small`,
  ada: '',
  /** The room of the bigger group, where people talk. */
  chat: '',
  token: 'c'.repeat(43),
};

type Answer = Record<string, unknown>;
/** Values of an answer by a path, `*` for each of a list: `groups.*.member_count`. */
function pick(answer: unknown, path: string): unknown {
  const [head, ...rest] = path.split('.');
  if (head === undefined || head === '') return answer;
  const left = rest.join('.');
  if (head === '*') return (answer as unknown[]).map((one) => pick(one, left));
  return pick((answer as Answer | null)?.[head], left);
}

interface Asked {
  url: () => string;
  /** What it says about people: paths, or a function of the answer. */
  people: string[] | ((answer: Answer) => unknown);
}

/** The other routes a member's acts reach, and why the crew's change nothing of people's there. */
const LEFT: Record<string, string> = {
  '/me/blocks': 'whom the reader shut out, by name',
  '/me/friend-status/:username': 'the reader and one account',
  '/me/followed-members': 'whom the reader follows, by name and with the label',
  '/me/conversations/:id': 'one room the reader is in',
  '/me/conversations/:id/search': 'one room the reader is in',
  '/me/group-invites': 'who invited the reader, by name',
  '/teams/popular': 'ordered by the news',
  '/groups/:slug/closure/appeal': 'one group’s own papers',
  '/groups/:slug/history': 'who did what in one group, by name',
  '/groups/:slug/invite-links': 'one group’s links',
  '/groups/:slug/leaderboard': 'ratings, which are closed to the crew',
  '/groups/:slug/requests': 'who asks to join one group, by name',
  '/groups/:slug/threads': 'one group’s rooms',
  '/fixtures/:id/community-analyses': 'published analyses, each with its author’s name',
  '/admin/contributor-flags': 'members with a grant, which is closed to the crew',
  '/admin/debates': 'stories an editor chose',
};

/** The names in the lists of people and robots, without the robots'. */
const persons = (list: unknown, name = 'username'): unknown[] =>
  (list as Answer[]).map((one) => pick(one, name)).filter((one) => !isCrewMember(String(one)));

const ASKED: Record<string, Asked> = {
  'GET /follow-suggestions': { url: () => '/follow-suggestions', people: [''] },
  'GET /teams/:id': { url: () => `/teams/${TWO}`, people: ['followers'] },
  'GET /members/:username/follow': {
    url: () => `/members/${ADA}/follow`,
    people: ['followers'],
  },
  'GET /news': { url: () => `/news?section=trending`, people: [''] },
  'GET /me/feed': { url: () => '/me/feed', people: ['items'] },
  'GET /groups': {
    url: () => `/groups?q=cw-${RUN}`,
    people: ['groups.*.slug', 'groups.*.member_count'],
  },
  'GET /groups/:slug': {
    url: () => `/groups/${world.small}`,
    people: ['group.member_count'],
  },
  'GET /me/groups': {
    url: () => '/me/groups',
    people: ['groups.*.member_count'],
  },
  'GET /groups/:slug/polls': {
    url: () => `/groups/${world.big}/polls`,
    people: ['polls.*.options.*.votes', 'polls.*.total_votes'],
  },
  'GET /search': {
    url: () => `/search?q=cw-${RUN}&types=group`,
    people: ['groups.*.slug', 'groups.*.member_count'],
  },
  'GET /admin/moderation/groups/:slug': {
    url: () => `/admin/moderation/groups/${world.small}`,
    people: ['member_count'],
  },
  'GET /fixtures/:id/panel': {
    url: () => `/fixtures/${world.match}/panel`,
    people: ['total'],
  },
  'GET /panels/latest': {
    url: () => `/panels/latest?fixture=${world.match}`,
    people: ['panels.*.total'],
  },
  'GET /group-invite-links/:token': {
    url: () => `/group-invite-links/${world.token}`,
    people: ['preview.group.member_count'],
  },
  'GET /admin/analysis-reviews': {
    url: () => '/admin/analysis-reviews',
    // The editors read people's first.
    people: (answer) => pick(answer, 'authors.0'),
  },
  'GET /admin/panels': { url: () => '/admin/panels', people: ['panels.*.posts'] },
  'GET /admin/activity': { url: () => '/admin/activity?days=30', people: [''] },
  'GET /admin/moderation/queue': {
    url: () => '/admin/moderation/queue',
    // Whom people reported comes first, however long a robot's report has waited.
    people: ['open_total', 'subjects.0.username'],
  },
  'GET /me/friends/predictions': {
    url: () => '/me/friends/predictions',
    people: ['predictions'],
  },
  'GET /me/friends': {
    url: () => '/me/friends',
    people: (answer) =>
      (answer['friends'] as Answer[])
        .filter((one) => !isCrewMember(String(pick(one, 'member.username'))))
        .map((one) => [pick(one, 'member.username'), one['mutual_friends']]),
  },
  'GET /groups/:slug/fixtures/:fixtureId/predictions': {
    url: () => `/groups/${world.big}/fixtures/${world.match}/predictions`,
    people: ['comparison.calls', 'comparison.silent', 'comparison.withheld'],
  },
  'GET /console/members/:id': {
    url: () => `/console/members/${world.ada}`,
    people: [''],
  },
  'GET /console/members': {
    url: () => `/console/members?filter=review`,
    people: [''],
  },
  // Five rooms are shown: the crew's own must not push out the one people talk in.
  'GET /me/group-discussions': {
    url: () => '/me/group-discussions',
    people: (a) => (a['discussions'] as Answer[]).some((room) => room['id'] === world.chat),
  },
  // Right already: the reads behind them ask for people.
  'GET /fixtures/:fixtureId/consensus': {
    url: () => `/fixtures/${world.match}/consensus`,
    people: [''],
  },
  'GET /admin/users': { url: () => `/admin/users?q=${RUN}`, people: [''] },
  // The reader's own lists: the names of the crew stand in them, with the label.
  'GET /me/friend-requests': {
    url: () => '/me/friend-requests',
    people: (a) => persons(a['incoming'], 'member.username'),
  },
  'GET /me/conversations': {
    url: () => '/me/conversations',
    people: (a) => (a['conversations'] as unknown[]).length > 0,
  },
};

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the crew’s world', () => {
  let real: Pool;
  let client: PoolClient;
  const open: NestFastifyApplication[] = [];

  async function api(): Promise<NestFastifyApplication> {
    const pool = onePool(client);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG_POOL)
      .useValue(pool)
      .overrideProvider(PG_REQUEST_POOL)
      .useValue(pool)
      .overrideProvider(PG_JOBS_POOL)
      .useValue(pool)
      .overrideProvider(ConsoleSessions)
      .useValue({
        person: () =>
          Promise.resolve({
            id: CONSOLE_ID,
            username: `cw_${RUN}`,
            display_name: 'Crew world',
          } as ConsoleMe),
      })
      .compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
      HTTP_APP_OPTIONS,
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const identity = app.get(IdentityService);
    const ada = await identity.userById(world.ada);
    vi.spyOn(identity, 'authenticate').mockResolvedValue(ada as AuthUser);
    open.push(app);
    return app;
  }

  const untimed = (answer: unknown): unknown =>
    JSON.parse(
      JSON.stringify(answer, (key, value: unknown) =>
        /^(generated_at|checked_at|computed_at|last_updated_at)$/.test(key) ? 'then' : value,
      ),
    );

  /** What each route says of people. */
  async function said(app: NestFastifyApplication): Promise<Map<string, unknown>> {
    const answers = new Map<string, unknown>();
    const refused: string[] = [];
    for (const [route, { url, people }] of Object.entries(ASKED)) {
      await client.query('SAVEPOINT asked');
      const answer = await app.inject({ method: 'GET', url: url() });
      await client.query('ROLLBACK TO SAVEPOINT asked');
      if (answer.statusCode !== 200) {
        refused.push(`${route}: ${String(answer.statusCode)} ${answer.body.slice(0, 200)}`);
        continue;
      }
      const body = untimed(answer.json()) as Answer;
      answers.set(
        route,
        typeof people === 'function' ? people(body) : people.map((path) => pick(body, path)),
      );
    }
    expect(refused).toEqual([]);
    return answers;
  }

  const ids = async (sql: string, values: unknown[] = []): Promise<string[]> =>
    (await client.query<{ id: string }>(sql, values)).rows.map((row) => row.id);
  const each = 'unnest($1::uuid[]) AS who (id)';

  /** What every one of `who` does, `ago`; `loud` does it to the quieter match, club, story and group. */
  async function act(
    who: string[],
    loud: { club: string; match: string; story: string; ago: string },
  ) {
    await client.query(
      `INSERT INTO session (user_id, token_hash, expires_at)
       SELECT id, md5(random()::text || id), now() + interval '1 day' FROM ${each}`,
      [who],
    );
    await client.query(
      `INSERT INTO followed_entity (user_id, entity_type, entity_id)
       SELECT id, 'team', $2 FROM ${each}`,
      [who, loud.club],
    );
    await client.query(
      `INSERT INTO saved_article (user_id, story_id, article_id, source_id)
       SELECT who.id, a.story_id, a.id, a.source_id FROM ${each}, article a WHERE a.story_id = $2`,
      [who, loud.story],
    );
    await client.query(
      `INSERT INTO panel_post (fixture_id, author_id, body, created_at)
       SELECT $2, id, 'A word.', now() - $3::interval FROM ${each}`,
      [who, loud.match, loud.ago],
    );
    await client.query(
      `INSERT INTO user_prediction (user_id, fixture_id) SELECT id, $2 FROM ${each}`,
      [who, world.match],
    );
    await client.query(
      `INSERT INTO prediction_version (prediction_id, version_number, outcome, confidence)
       SELECT p.id, 1, 'home', 3 FROM user_prediction p WHERE p.user_id = ANY ($1::uuid[])`,
      [who],
    );
  }

  /** A story about `match`, in the news. */
  async function story(match: string): Promise<string> {
    const [source] = await ids(
      `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language)
       VALUES ($1, 'https://crew.test', $1, 'rss', 'headline', 'en') RETURNING id`,
      [`https://crew.test/${match}.xml`],
    );
    const [id] = await ids(`INSERT INTO story DEFAULT VALUES RETURNING id`);
    const [article] = await ids(
      `INSERT INTO article (source_id, story_id, external_id, url)
       VALUES ($1, $2, $3, 'https://crew.test/a') RETURNING id`,
      [source, id, match],
    );
    await client.query(
      `INSERT INTO article_version (article_id, language, version_number, headline, published_at)
       VALUES ($1, 'en', 1, 'Crew world', now() - interval '1 hour')`,
      [article],
    );
    await client.query(
      `INSERT INTO article_entity (article_id, entity_type, entity_id) VALUES ($1, 'fixture', $2)`,
      [article, match],
    );
    await client.query(`UPDATE story SET promoted_article_id = $2 WHERE id = $1`, [id, article]);
    return id!;
  }

  async function group(slug: string, members: string[]): Promise<string> {
    const [id] = await ids(
      `INSERT INTO user_group (slug, name, visibility, created_by)
       VALUES ($1, $1, 'public', $2) RETURNING id`,
      [slug, members[0]],
    );
    await client.query(
      `INSERT INTO group_member (group_id, user_id, role)
       SELECT $2, who.id, CASE WHEN n = 1 THEN 'owner' ELSE 'member' END
         FROM unnest($1::uuid[]) WITH ORDINALITY AS who (id, n)`,
      [members, id],
    );
    return id!;
  }

  const say = (conversation: string, author: string, body = 'Hello.') =>
    client.query(`INSERT INTO message (conversation_id, author_id, body) VALUES ($1, $2, $3)`, [
      conversation,
      author,
      body,
    ]);

  let groups: string[] = [];
  let poll = '';
  let people: string[] = [];
  let stories: string[] = [];

  beforeAll(async () => {
    real = new Pool({ connectionString: DATABASE_URL, max: 1 });
    client = await real.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    people = await ids(
      `INSERT INTO user_account
         (username, display_name, email, country_id, preferred_language, timezone,
          accepted_rules_at, email_verified_at, created_at)
       SELECT name, 'Crew world', name || '@example.test', $2, 'en', 'UTC', now(), now(),
              now() - interval '20 days'
         FROM unnest($1::text[]) WITH ORDINALITY AS u (name, n) ORDER BY n RETURNING id`,
      [PEOPLE, ENGLAND],
    );
    const [ada, bo, cyd, dan, eve, fay] = people as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    world.ada = ada;
    await client.query(
      `INSERT INTO user_role (user_id, role, reason)
       SELECT $1, role, 'crew world' FROM unnest('{admin,moderator,editor}'::text[]) AS role`,
      [ada],
    );
    await client.query(
      `INSERT INTO console_user (id, username, display_name, password_hash)
       VALUES ($1, $2, 'Crew world', 'x')`,
      [CONSOLE_ID, `cw_${RUN}`],
    );
    const [season] = await ids(
      `INSERT INTO season (competition_id, label, start_date, end_date)
       VALUES ($1, $2, DATE '2020-08-01', DATE '2040-05-31') RETURNING id`,
      [PREMIER_LEAGUE, `crew world ${RUN}`],
    );
    await client.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status)
       SELECT unnest($1::uuid[]), $2, now() + interval '1 day', 'scheduled'`,
      [[world.match, world.other], season],
    );
    await client.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side)
       SELECT f.id, t.id, t.side FROM unnest($1::uuid[]) AS f (id),
              (VALUES ($2::uuid, 'home'), ($3::uuid, 'away')) AS t (id, side)`,
      [[world.match, world.other], ONE, TWO],
    );
    await client.query(
      `INSERT INTO match_panel (fixture_id, opened_by, reason)
       SELECT unnest($1::uuid[]), $2, 'crew world'`,
      [[world.match, world.other], ada],
    );
    stories = [await story(world.match), await story(world.other)];

    // A post needs the contributor's grant, which these six have not earned.
    await client.query(`SET LOCAL session_replication_role = replica`);
    await act([ada, bo, cyd], { club: ONE, match: world.match, story: stories[0]!, ago: '1 hour' });
    await act([dan], { club: TWO, match: world.other, story: stories[1]!, ago: '1 hour' });
    await client.query(`SET LOCAL session_replication_role = DEFAULT`);

    const pair = (a: string, b: string) => (a < b ? [a, b] : [b, a]);
    for (const [a, b] of [pair(ada, bo), pair(ada, cyd), pair(bo, cyd)])
      await client.query('INSERT INTO friendship (low_id, high_id) VALUES ($1, $2)', [a, b]);
    await client.query('INSERT INTO friend_request (requester_id, addressee_id) VALUES ($1, $2)', [
      dan,
      ada,
    ]);
    await client.query(
      'INSERT INTO member_follow (follower_id, followed_id) VALUES ($1, $2), ($2, $1), ($3, $1)',
      [ada, bo, cyd],
    );
    groups = [await group(world.big, [ada, bo, cyd]), await group(world.small, [dan, eve])];
    const [chat] = await ids(
      `INSERT INTO conversation (kind, group_id) VALUES ('group', $1) RETURNING id`,
      [groups[0]],
    );
    world.chat = chat!;
    await say(world.chat, bo);
    // Enough of them for the community's split of a match, whose floor is five.
    await client.query(
      `WITH p AS (INSERT INTO user_prediction (user_id, fixture_id) SELECT id, $2 FROM ${each} RETURNING id)
       INSERT INTO prediction_version (prediction_id, version_number, outcome, confidence)
       SELECT id, 1, 'away', 3 FROM p`,
      [[eve, fay], world.match],
    );
    [poll] = (await ids(
      `INSERT INTO group_poll (group_id, created_by, question, closes_at)
       VALUES ($1, $2, 'Who wins?', now() + interval '1 day') RETURNING id`,
      [groups[0], ada],
    )) as [string];
    await client.query(
      `INSERT INTO group_poll_option (poll_id, position, label) VALUES ($1, 1, 'One'), ($1, 2, 'Two')`,
      [poll],
    );
    await vote([ada, bo], 1);
    await client.query(
      `INSERT INTO group_invite_link (group_id, token_hash, created_by, expires_at, max_uses)
       VALUES ($1, $2, $3, now() + interval '1 day', 9)`,
      [groups[1], hashToken(world.token), dan],
    );
    await client.query(`SET LOCAL session_replication_role = replica`);
    await analyse([bo], '1 minute');
    await client.query(`SET LOCAL session_replication_role = DEFAULT`);
    await client.query(
      `INSERT INTO report (reporter_id, subject_type, subject_id, reason) VALUES ($1, 'member', $2, 'spam')`,
      [bo, fay],
    );
  }, 240_000);

  /** An analysis of the match, sent to the editors `ago`. */
  const analyse = (who: string[], ago: string) =>
    client.query(
      `WITH a AS (INSERT INTO community_analysis (fixture_id, author_id) SELECT $2, id FROM ${each} RETURNING id)
       INSERT INTO community_analysis_submission
         (analysis_id, attempt, predicted_outcome, confidence, reasoning, submitted_at)
       SELECT id, 1, 'home', 3, 'Because.', now() - $3::interval FROM a`,
      [who, world.match, ago],
    );

  const vote = (who: string[], position: number) =>
    client.query(
      `INSERT INTO group_poll_vote (poll_id, user_id, option_id)
       SELECT o.poll_id, who.id, o.id FROM ${each}, group_poll_option o
        WHERE o.poll_id = $2 AND o.position = $3`,
      [who, poll, position],
    );

  afterAll(async () => {
    for (const app of open) await app.close();
    if (client !== undefined) {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
    await real?.end();
  }, 120_000);

  const crew: string[] = [];
  let before: Map<string, unknown>;

  it('answers for every route that is closed to the twelve', () => {
    const asked = Object.keys(ASKED).map((route) => route.replace('GET ', ''));
    expect(
      [...CLOSED_TO_ROBOTS].filter((path) => !asked.includes(path) && !(path in LEFT)),
    ).toEqual([]);
    expect(
      Object.keys(LEFT).filter((path) => asked.includes(path) || !CLOSED_TO_ROBOTS.includes(path)),
    ).toEqual([]);
  });

  it('has something to say of people on every route it asks', async () => {
    before = await said(await api());
    const nothing = [...before].filter(([, value]) =>
      /^(\[\]|\[null\]|\[0\]|0|false|null|\[\[\]\])$/.test(JSON.stringify(value)),
    );
    expect(nothing).toEqual([]);
  }, 300_000);

  it('says the same of people when the crew has done everything', async () => {
    for (let n = 1; n <= 3; n += 1) crew.push(await insertCrew(client, `w${RUN}${String(n)}`));
    const [ada, bo, , dan] = people as [string, string, string, string];
    await client.query(`SET LOCAL session_replication_role = DEFAULT`);
    // As the crew will: with every guard of the database standing.
    await act(crew, { club: TWO, match: world.other, story: stories[1]!, ago: '1 minute' });
    await client.query(
      `INSERT INTO panel_post (fixture_id, author_id, body) SELECT $2, id, 'Another.' FROM ${each}`,
      [crew, world.match],
    );
    await client.query(
      `INSERT INTO panel_reaction (post_id, user_id, reaction)
       SELECT p.id, who.id, 'agree' FROM ${each}, panel_post p WHERE p.fixture_id = $2`,
      [crew, world.other],
    );
    for (const one of crew) {
      for (const person of [ada, bo])
        await client.query('INSERT INTO friendship (low_id, high_id) VALUES ($1, $2)', [
          one < person ? one : person,
          one < person ? person : one,
        ]);
      await client.query('INSERT INTO member_follow (follower_id, followed_id) VALUES ($1, $2)', [
        one,
        ada,
      ]);
      await client.query(
        `INSERT INTO report (reporter_id, subject_type, subject_id, reason) VALUES ($1, 'member', $2, 'spam')`,
        [one, dan],
      );
    }
    // All of them join the smaller group, and one the bigger: with robots in the
    // number, the smaller would come first in the directory.
    await client.query(`INSERT INTO group_member (group_id, user_id) SELECT $2, id FROM ${each}`, [
      crew,
      groups[1],
    ]);
    await client.query('INSERT INTO group_member (group_id, user_id) VALUES ($1, $2)', [
      groups[0],
      crew[0],
    ]);
    await vote([crew[0]!], 2);
    await analyse(crew, '1 hour');
    // As many rooms as the reader's page shows, each with a newer word than people's.
    const rooms = await ids(
      `WITH played AS (
         INSERT INTO fixture (season_id, kickoff_at, status)
         SELECT f.season_id, now() - interval '300 days' + n * interval '1 day', 'cancelled'
           FROM fixture f, generate_series(1, 5) AS n WHERE f.id = $1 RETURNING id)
       INSERT INTO conversation (kind, group_id, fixture_id, opened_by)
       SELECT 'group_thread', $2, played.id, $3 FROM played RETURNING id`,
      [world.match, groups[0], crew[0]],
    );
    for (const room of rooms) await say(room, crew[0]!);
    await say(world.chat, crew[0]!);
    await client.query(
      `INSERT INTO group_poll (group_id, created_by, question, closes_at)
       VALUES ($1, $2, 'And who loses?', now() + interval '1 day')`,
      [groups[1], crew[0]],
    );
    // A second word of one of them beside a match people talk about.
    await client.query(
      `INSERT INTO panel_post (fixture_id, author_id, body) VALUES ($1, $2, 'And another.')`,
      [world.match, crew[0]],
    );
    // Their reports are older than people's, and still behind them in the queue.
    await client.query(
      `UPDATE report SET created_at = now() - interval '9 days' WHERE reporter_id = ANY ($1::uuid[])`,
      [crew],
    );
    const [direct] = await ids(
      `INSERT INTO conversation (kind, pair_low, pair_high)
       VALUES ('direct', LEAST($1::uuid, $2::uuid), GREATEST($1::uuid, $2::uuid)) RETURNING id`,
      [crew[0], ada],
    );
    await client.query(
      `INSERT INTO conversation_participant (conversation_id, user_id) VALUES ($1, $2), ($1, $3)`,
      [direct, crew[0], ada],
    );
    await say(direct!, crew[0]!);

    const after = await said(await api());
    const moved = [...before.keys()].filter(
      (route) => JSON.stringify(before.get(route)) !== JSON.stringify(after.get(route)),
    );
    expect(moved).toEqual([]);
  }, 300_000);

  it('tells people what it has to tell, and no one of the crew', async () => {
    const [ada, , , dan] = people as [string, string, string, string];
    const app = open.at(-1)!;
    const store = <T>(type: Type<T>): T => app.get(type, { strict: false });
    await client.query(
      `INSERT INTO article_entity (article_id, entity_type, entity_id)
       SELECT id, 'team', $2 FROM article WHERE story_id = $1`,
      [stories[1], TWO],
    );
    // One person and three of the crew follow the club the story and the match are about.
    const { rows } = await client.query<{ user_id: string }>(
      `SELECT user_id FROM followed_entity WHERE entity_type = 'team' AND entity_id = $1`,
      [TWO],
    );
    expect(rows.map((row) => row.user_id)).toEqual(expect.arrayContaining([dan, ...crew]));

    const told = {
      founder: await new FounderStore(onePool(client)).followers(world.other, ada),
      alerts: await store(MatchAlertsStore).followers(world.other),
      breaking: await store(PostgresBreakingAdminStore).audience(stories[1]!, true),
      label: await store(PostgresStoryLabelStore).audience(stories[1]!, 'transfer_news', true),
      friends: await store(PostgresPredictionStore).interested(world.other, [dan, ...crew]),
    };
    for (const [what, who] of Object.entries(told)) {
      expect(who, what).toContain(dan);
      expect(
        who.filter((id) => crew.includes(id)),
        what,
      ).toEqual([]);
    }
  });

  it('shows how many of the crew are in a group and voted, beside the people', async () => {
    const app = open.at(-1)!;
    const ask = async (url: string) => (await app.inject({ method: 'GET', url })).json() as Answer;
    expect((await ask(`/groups?q=cw-${RUN}`))['groups']).toMatchObject([
      { slug: world.big, member_count: 3, robot_count: 1 },
      { slug: world.small, member_count: 2, robot_count: 3 },
    ]);
    expect((await ask(`/groups/${world.big}/polls`))['polls']).toMatchObject([
      {
        options: [
          { votes: 2, robot_votes: 0 },
          { votes: 0, robot_votes: 1 },
        ],
        total_votes: 2,
        total_robot_votes: 1,
      },
    ]);
  });

  it('lets in two of the crew at most among a match’s newest posts, one each', async () => {
    const app = open.at(-1)!;
    const ask = async (url: string) => (await app.inject({ method: 'GET', url })).json() as Answer;
    // The crew wrote last, as much as the people: without the rule the
    // three newest would be theirs.
    const latest = await ask(`/panels/latest?fixture=${world.match}`);
    const authors = pick(latest, 'panels.0.posts.*.author.username') as string[];
    expect(authors).toHaveLength(3);
    expect(authors.filter((name) => isCrewMember(name))).toHaveLength(2);
    expect(new Set(authors).size).toBe(3);
    expect(pick(latest, 'panels.0')).toMatchObject({ total: 3, robot_total: 4 });

    const page = await ask(`/fixtures/${world.other}/panel`);
    expect(page).toMatchObject({ total: 1, robot_total: 3 });
    expect(pick(page, 'posts.0.reactions')).toEqual([{ reaction: 'agree', count: 0, robots: 3 }]);
  });

  it('keeps a day for good with its people alone, and wakes nobody for a robot’s report', async () => {
    const day = (offset: number) =>
      new Date(new Date().setUTCHours(0, 0, 0, 0) + offset * 86_400_000);
    await client.query('DELETE FROM activity_daily WHERE day >= $1::date', [day(0)]);
    const pool = onePool(client);
    await new ActivityStore(pool).rollUp(day(0), day(1));
    const { rows } = await client.query<{ kept: number; people: number; everybody: number }>(
      `SELECT (SELECT sign_ins FROM activity_daily WHERE day = $1::date) AS kept,
              count(*) FILTER (WHERE u.kind = 'person')::int AS people, count(*)::int AS everybody
         FROM session s JOIN user_account u ON u.id = s.user_id WHERE s.created_at >= $1`,
      [day(0)],
    );
    expect(rows[0]!.kept).toBe(rows[0]!.people);
    expect(rows[0]!.everybody).toBeGreaterThanOrEqual(rows[0]!.people + crew.length);

    const open = async () => (await new WatchdogStore(pool).moderationQueue(new Date())).open;
    const all = await open();
    await client.query('DELETE FROM report WHERE reporter_id = ANY ($1::uuid[])', [crew]);
    expect(await open()).toBe(all);
  });

  it('takes down what one of the crew wrote, and neither warns nor restricts it', async () => {
    const app = open.at(-1)!;
    const [name] = (
      await client.query<{ username: string }>('SELECT username FROM user_account WHERE id = $1', [
        crew[0],
      ])
    ).rows;
    const [post] = await ids('SELECT id FROM panel_post WHERE author_id = $1 LIMIT 1', [crew[0]]);
    // In a group: a private one is taken down only on a report of it (D-512), whoever wrote it.
    const [words] = await ids(
      `INSERT INTO message (conversation_id, author_id, body)
       SELECT id, $1, 'A word.' FROM conversation WHERE group_id = $2 AND kind = 'group' RETURNING id`,
      [crew[0], groups[0]],
    );
    const decide = async (outcome: string, extra: object = {}) =>
      (
        await app.inject({
          method: 'POST',
          url: '/admin/moderation/decisions',
          payload: {
            subject: name!.username,
            outcome,
            reason: 'Read it.',
            report_ids: [],
            ...extra,
          },
        })
      ).statusCode;
    expect(await decide('warned')).toBe(400);
    expect(await decide('sanctioned', { sanction: { scope: 'contact', days: 3 } })).toBe(400);
    expect(await decide('content_removed', { item: { kind: 'panel_post', id: post } })).toBe(201);
    expect(await decide('content_removed', { item: { kind: 'message', id: words } })).toBe(201);
    const { rows } = await client.query(
      `SELECT (SELECT removed_at IS NOT NULL FROM panel_post WHERE id = $1) AS post,
              (SELECT removed_at IS NOT NULL FROM message WHERE id = $2) AS words`,
      [post, words],
    );
    expect(rows).toEqual([{ post: true, words: true }]);
  });

  it('hears a person who names one of the crew in a room they share', async () => {
    const { rows } = await client.query<{ username: string; room: string }>(
      `SELECT u.username, c.id AS room FROM user_account u, conversation c
        WHERE u.id = $1 AND c.group_id = $2 AND c.kind = 'group'`,
      [crew[0], groups[0]],
    );
    // In the room as anybody is, by having read in it.
    await client.query(
      'INSERT INTO conversation_participant (conversation_id, user_id) VALUES ($1, $2)',
      [rows[0]!.room, crew[0]],
    );
    const said = await open.at(-1)!.inject({
      method: 'POST',
      url: `/me/conversations/${rows[0]!.room}/messages`,
      payload: { body: `What do you say, @${rows[0]!.username}?` },
    });
    expect(said.statusCode).toBe(201);
    const { rows: named } = await client.query(
      'SELECT count(*)::int AS n FROM message_mention WHERE user_id = $1',
      [crew[0]],
    );
    expect(named).toEqual([{ n: 1 }]);
  });

  it('holds a crew call back in a group until the reader has called the match too', async () => {
    const url = `/groups/${world.big}/fixtures/${world.match}/predictions`;
    const comparison = async () =>
      pick((await open.at(-1)!.inject({ method: 'GET', url })).json(), 'comparison') as Answer;
    const mine = await comparison();
    expect(mine).toMatchObject({ locked: false, silent: 0, robots_withheld: 0 });
    expect(mine['calls']).toHaveLength(3);
    expect(persons(mine['robot_calls'])).toEqual([]);
    expect(mine['robot_calls']).toHaveLength(1);

    // Ada's own call away: people's are shown as before, the robot's is not.
    await client.query('SAVEPOINT uncalled');
    await client.query('SET LOCAL session_replication_role = replica');
    await client.query('DELETE FROM user_prediction WHERE user_id = $1 AND fixture_id = $2', [
      world.ada,
      world.match,
    ]);
    expect(await comparison()).toMatchObject({ silent: 1, robot_calls: [], robots_withheld: 1 });
    await client.query('ROLLBACK TO SAVEPOINT uncalled');
  });

  it('shows them to a reader who called the match, in a public group they are not in', async () => {
    const answer = await open.at(-1)!.inject({
      method: 'GET',
      url: `/groups/${world.small}/fixtures/${world.match}/predictions`,
    });
    const { comparison } = answer.json<{ comparison: Answer }>();
    expect(comparison).toMatchObject({ locked: false, robots_withheld: 0 });
    expect(comparison['robot_calls']).toHaveLength(3);
  });

  it('finds the person first among names that begin alike', async () => {
    await client.query('SAVEPOINT alike');
    await client.query(`UPDATE user_account SET display_name = 'Agent Spec' WHERE id = $1`, [
      people[5],
    ]);
    const answer = await open.at(-1)!.inject({
      method: 'GET',
      url: '/search?q=agent%20spec&types=member',
    });
    const { members } = answer.json<{ members: { username: string }[] }>();
    expect(members[0]!.username).toBe(PEOPLE[5]);
    expect(members.filter((one) => isCrewMember(one.username)).length).toBeGreaterThan(2);
    await client.query('ROLLBACK TO SAVEPOINT alike');
  });

  it('shows one of the crew its own follow, which is not in the number', async () => {
    const { followers, following } = await open
      .at(-1)!
      .get(PostgresPanelSocialStore, { strict: false })
      .followState(people[0]!, crew[0]!);
    expect({ followers, following }).toEqual({ followers: 2, following: true });
  });
});
