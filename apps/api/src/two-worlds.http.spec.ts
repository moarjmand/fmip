import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { AuthUser, ConsoleMe } from '@fmip/contracts';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from './app.module';
import { PG_JOBS_POOL, PG_POOL, PG_REQUEST_POOL } from './database/database.module';
import { HTTP_APP_OPTIONS } from './http-options';
import { ConsoleSessions } from './modules/agents-console/console-sessions.service';
import { IdentityService } from './modules/identity/identity.service';
import { RATING_FORMULA } from './modules/reputation/internal/formula';
import { insertRobot } from './testing/robot';

/**
 * Two worlds (T-2356, D-610). Six people predict; every route that says
 * something about people is asked. Twelve robots then predict the same
 * matches, all of them right, and a second copy of the API is asked the same
 * questions: the answers are the same, letter by letter.
 *
 * **It finds what the list of raw reads cannot** (`people-only-reads.spec.ts`):
 * a view built on a table, a query put together at run time, a number another
 * service hands over.
 *
 * **Every GET route is named below**, as the router registers it. A new one
 * fails here until somebody says whether robots change its answer.
 *
 * **One connection, one transaction, never committed.** Both worlds are built
 * and asked inside it, so what other specs write meanwhile is not seen, and
 * nothing is left to clean up.
 */

const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PREMIER_LEAGUE = '00000000-0000-4000-8000-000000000201';
const TEAMS = ['00000000-0000-4000-8000-000000000601', '00000000-0000-4000-8000-000000000602'];
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const PEOPLE = ['ada', 'bo', 'cyd', 'dan', 'eve', 'fay'].map((name) => `tw_${RUN}_${name}`);
/** Enough settled picks for a board, whose floor is thirty. */
const SETTLED = 31;
const CONSOLE_ID = randomUUID();
/** Ids the questions below name. */
const world = {
  season: randomUUID(),
  done: '',
  open: randomUUID(),
  /** A match of a competition of its own, which robots alone predict. */
  apart: randomUUID(),
  ada: '',
  campaign: '',
};

/** Asked in both worlds: `url`, and where in the answer is what it is about; it must not be empty. */
interface Same {
  same: (() => string)[];
  holds: string;
}
type Row = Same | { shown: string } | { not: string };

const same = (holds: string, ...urls: (() => string)[]): Row => ({ same: urls, holds });
const at =
  (path: string): (() => string) =>
  () =>
    path;

const FOOTBALL: Row = { not: 'football, news or pictures: it reads no account and no prediction' };
const MODEL: Row = {
  not: 'the statistical model or the founder, whose rows no account of a robot has',
};
const OWN: Row = { not: 'of the one who is signed in, by their own id: a robot never signs in' };
const CLOSED: Row = {
  not: 'what people wrote, follow or belong to: the database refuses a robot there (T-2351)',
};
const RUNNING: Row = { not: 'the state of the server, its jobs or its switches' };
const TEAM: Row = { not: 'the console’s own accounts, papers and posts' };
const ONE: Row = { not: 'of the one account or pick that is named, whoever it is' };

/** The routes that count or list people: each address below must be one a robot could change. */
const COUNTED = [
  'GET /admin/activity',
  'GET /admin/audiences',
  'GET /admin/users',
  'GET /console/members',
  'GET /consensus',
  'GET /fixtures/:fixtureId/consensus',
  'GET /fixtures/:fixtureId/settlements',
  'GET /leaderboard',
];

const all = (row: Row, paths: string[]): Record<string, Row> =>
  Object.fromEntries(paths.map((path) => [`GET ${path}`, row]));

const ROUTES: Record<string, Row> = {
  // Counts and lists of people.
  'GET /admin/activity': same('series.0', at('/admin/activity?days=30')),
  'GET /admin/audiences': same('audiences.0.size', at('/admin/audiences')),
  'GET /admin/campaigns': same('campaigns.0', at('/admin/campaigns')),
  'GET /admin/campaigns/:id': same('id', () => `/admin/campaigns/${world.campaign}`),
  'GET /admin/users': same('users.5', at(`/admin/users?q=${RUN}`)),
  'GET /admin/contributors': same('entries.0', at('/admin/contributors')),
  'GET /console/members': same(
    'members.5',
    at(`/console/members?q=${RUN}`),
    at('/console/members'),
  ),
  'GET /console/members/:id': same('member', () => `/console/members/${world.ada}`),
  'GET /consensus': same(
    'fixtures.1.consensus.data.sample',
    () => `/consensus?fixtures=${world.done}&fixtures=${world.open}`,
  ),
  'GET /fixtures/:fixtureId/consensus': same(
    'data.sample',
    () => `/fixtures/${world.done}/consensus`,
    () => `/fixtures/${world.open}/consensus`,
  ),
  'GET /fixtures/:fixtureId/settlements': same(
    'fixture_id',
    () => `/fixtures/${world.done}/settlements`,
    () => `/fixtures/${world.apart}/settlements`,
  ),
  'GET /fixtures/:fixtureId': same('fixture', () => `/fixtures/${world.done}`),
  'GET /fixtures/:id/summary': {
    not: 'the stored words about a match; the consensus they were written from is asked above',
  },
  'GET /leaderboard': same(
    'total',
    at('/leaderboard'),
    at('/leaderboard?period=month'),
    at(`/leaderboard?period=month&competition=${PREMIER_LEAGUE}`),
    at('/leaderboard?language=en'),
  ),

  // What a member's own page counts beside the rest of the community.
  'GET /me/rating': same('floor', at('/me/rating')),
  'GET /me/rating/history': same('username', at('/me/rating/history')),
  'GET /me/points': same('username', at('/me/points')),
  'GET /me/achievements': same('username', at('/me/achievements')),
  'GET /me/eligibility': same('', at('/me/eligibility')),
  'GET /me/contributor': same('', at('/me/contributor')),
  'GET /users/:username/rating': same('floor', at(`/users/${PEOPLE[0]!}/rating`)),
  'GET /users/:username/rating/history': same(
    'username',
    at(`/users/${PEOPLE[0]!}/rating/history`),
  ),
  'GET /users/:username/points': same('username', at(`/users/${PEOPLE[0]!}/points`)),
  'GET /users/:username/achievements': same('username', at(`/users/${PEOPLE[0]!}/achievements`)),

  // The team's own page of the robots, each with its own record beside no person's.
  'GET /console/robots': { shown: 'every robot, for the team alone (T-2363)' },
  'GET /console/robots/:name': { shown: 'the robot named, for the team alone (T-2363)' },

  // Where a robot shown to readers is found, by its own name.
  'GET /robots': { shown: 'the robots that are shown, each with its own record (T-2366)' },
  'GET /fixtures/:fixtureId/robots': {
    shown: 'the robots’ picks on a match, under their own name and in no other answer (T-2368)',
  },
  'GET /me/robots': {
    shown: 'the reader beside each robot that is shown, on the matches both picked (T-2369)',
  },
  'GET /robots/:name': { shown: 'the robot named, when it is shown (T-2367)' },
  'GET /profiles/:username': { shown: 'the profile of the account named, and its label (T-2359)' },
  'GET /search': { shown: 'a search for a name finds a robot that is shown' },

  ...all(OWN, [
    '/auth/me',
    '/me/profile',
    '/me/first-run',
    '/me/territory',
    '/me/following',
    '/me/favourites',
    '/me/notifications',
    '/me/notification-settings',
    '/me/push',
    '/me/briefing',
    '/me/feed',
    '/me/saved-articles',
    '/me/reports',
    '/me/standing',
    '/me/sanctions/:id/appeal',
    '/me/analyses/:fixtureId',
    '/me/predictions',
    '/me/predictions/:predictionId/share',
    '/fixtures/:fixtureId/prediction',
    '/fixtures/:fixtureId/pending-pick',
    '/fixtures/:id/panel/permission',
  ]),
  ...all(CLOSED, [
    '/me/blocks',
    '/me/friends',
    '/me/friend-requests',
    '/me/friend-status/:username',
    '/me/friends/predictions',
    '/me/followed-members',
    '/me/conversations',
    '/me/conversations/:id',
    '/me/conversations/:id/search',
    '/me/group-discussions',
    '/me/groups',
    '/me/group-invites',
    '/members/:username/follow',
    '/groups',
    '/groups/:slug',
    '/groups/:slug/closure/appeal',
    '/groups/:slug/fixtures/:fixtureId/predictions',
    '/groups/:slug/history',
    '/groups/:slug/invite-links',
    '/groups/:slug/leaderboard',
    '/groups/:slug/polls',
    '/groups/:slug/requests',
    '/groups/:slug/threads',
    '/group-invite-links/:token',
    '/fixtures/:id/panel',
    '/panels/latest',
    '/admin/panels',
    '/fixtures/:id/community-analyses',
    '/admin/analysis-reviews',
    '/admin/contributor-flags',
    '/admin/moderation/groups/:slug',
    '/admin/moderation/queue',
    '/admin/debates',
    '/teams/popular',
    '/follow-suggestions',
  ]),
  ...all(FOOTBALL, [
    '/admin/articles/:id/translations/:language',
    '/admin/breaking',
    '/admin/competitions',
    '/admin/data-quality',
    '/admin/fixture-notes',
    '/admin/homepage-features',
    '/admin/news-sources',
    '/admin/news/coverage',
    '/admin/translations',
    '/admin/viewing/broadcasters',
    '/admin/viewing/competitions',
    '/admin/viewing/coverage',
    '/admin/viewing/defaults',
    '/admin/viewing/upcoming',
    '/ask',
    '/coaches/:id',
    '/competitions',
    '/competitions/:id',
    '/competitions/:id/news',
    '/competitions/:id/table',
    '/competitions/directory',
    '/console/site/matches',
    '/console/site/order',
    '/console/site/stories',
    '/countries',
    '/featured-matches',
    '/fixtures/:fixtureId/key-players',
    '/fixtures/:id/competition-context',
    '/fixtures/:id/news',
    '/fixtures/:id/viewing',
    '/highlights',
    '/media/:kind/:id/:version',
    '/media/news/:file',
    '/moments',
    '/news',
    '/news/breaking',
    '/news/stories/:id',
    '/players/:id',
    '/players/:id/news',
    '/players/:id/provider-seasons',
    '/players/:id/transfers',
    '/scores',
    '/teams',
    '/teams/:id',
    '/teams/:id/news',
    '/teams/:id/season-stats',
    '/teams/:id/transfers',
    '/territories',
    '/viewing',
  ]),
  ...all(MODEL, [
    '/admin/model/accuracy',
    '/admin/model/candidates',
    '/competitions/:competitionId/model-performance',
    '/console/model',
    '/fixtures/:fixtureId/evaluations',
    '/fixtures/:fixtureId/forecasts',
    '/fixtures/:fixtureId/founder-analysis',
    '/fixtures/:fixtureId/founder-analysis/desk',
    '/fixtures/:fixtureId/power-index',
    '/forecasts',
    '/forecasts/pre-kickoff',
    '/founder-analyses',
    '/model/accuracy',
    '/model/upset',
  ]),
  ...all(RUNNING, [
    '/admin/health/alerts',
    '/admin/health/failures',
    '/admin/health/watchdog',
    '/admin/incident',
    '/admin/locale-holds',
    '/admin/overview',
    '/admin/rate-limits',
    '/admin/rating-thresholds',
    '/console/server',
    '/console/site',
    '/health',
    '/health/box-scores',
    '/health/channel',
    '/health/chat',
    '/health/delivery',
    '/health/highlights',
    '/health/ingestion',
    '/health/intelligence',
    '/health/live',
    '/health/social',
    '/incident-switches',
    '/locale-holds',
    '/rules/platform',
    '/scores/stream',
    '/fixtures/:fixtureId/stream',
  ]),
  ...all(TEAM, [
    '/console/agents/:name/messages',
    '/console/audit',
    '/console/board',
    '/console/calendar',
    '/console/calendar/push',
    '/console/canvas',
    '/console/checklist',
    '/console/commands',
    '/console/competitor-comparisons',
    '/console/competitor-notes',
    '/console/competitor-pages/:id',
    '/console/competitor-pictures',
    '/console/competitor-pictures/:id/file',
    '/console/competitor-pictures/:id/thumb',
    '/console/competitors',
    '/console/heartbeat',
    '/console/invitations/:token',
    '/console/me',
    '/console/requests',
    '/console/requests/:id',
    '/console/requests/:id/images/:imageId',
    '/console/requests/:id/images/:imageId/thumb',
    '/console/requests/counts',
    '/console/snapshot',
    '/console/social',
    '/console/social/insights',
    '/console/social/videos/:id/poster.png',
    '/console/social/videos/:id/video.mp4',
    '/console/social/waiting',
    '/social-posts/:id/card',
    '/social-videos/:id/poster.png',
    '/social-videos/:id/video.mp4',
  ]),
  ...all(ONE, [
    '/admin/audit',
    '/admin/contributors/:username',
    '/admin/moderation/members/:username',
    '/prediction-shares/:token',
    '/users/:username/predictions',
  ]),
};

/** A pool that is one connection, whose own transactions are steps inside ours. */
function onePool(client: PoolClient): Pool {
  const query = (text: unknown, ...rest: unknown[]): unknown => {
    const sql = typeof text === 'string' ? text : ((text as { text?: string }).text ?? '');
    const run = client.query.bind(client) as (...args: unknown[]) => unknown;
    if (/^\s*(BEGIN|START\s+TRANSACTION)\b/i.test(sql)) return run('SAVEPOINT held');
    if (/^\s*COMMIT\b/i.test(sql)) return run('RELEASE SAVEPOINT held');
    if (/^\s*ROLLBACK\s*;?\s*$/i.test(sql)) return run('ROLLBACK TO SAVEPOINT held');
    return run(text, ...rest);
  };
  const held = new Proxy(client, {
    get: (target, name) => {
      if (name === 'query') return query;
      if (name === 'release') return () => undefined;
      const value = Reflect.get(target, name) as unknown;
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
  return {
    query,
    connect: () => Promise.resolve(held),
    end: () => Promise.resolve(),
    on: () => undefined,
    options: { max: 1 },
    totalCount: 1,
    idleCount: 0,
    waitingCount: 0,
  } as unknown as Pool;
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('two worlds', () => {
  let real: Pool;
  let client: PoolClient;
  const routes = new Set<string>();
  const open: NestFastifyApplication[] = [];

  /** A copy of the API with nothing in its memory, on our connection, with everybody signed in as `ada`. */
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
            username: `tw_${RUN}`,
            display_name: 'Two worlds',
          } as ConsoleMe),
      })
      .compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
      HTTP_APP_OPTIONS,
    );
    app
      .getHttpAdapter()
      .getInstance()
      .addHook('onRoute', (route) => {
        for (const method of [route.method].flat()) routes.add(`${method} ${route.url}`);
      });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const identity = app.get(IdentityService);
    const ada = await identity.userById(world.ada);
    vi.spyOn(identity, 'authenticate').mockResolvedValue(ada as AuthUser);
    open.push(app);
    return app;
  }

  /** Every question of `ROUTES`, asked once; what a question writes is undone before the next. */
  async function answers(app: NestFastifyApplication): Promise<Map<string, unknown>> {
    const said = new Map<string, unknown>();
    const refused: string[] = [];
    for (const [route, row] of Object.entries(ROUTES)) {
      if (!('same' in row)) continue;
      for (const url of row.same) {
        await client.query('SAVEPOINT asked');
        const answer = await app.inject({ method: 'GET', url: url() });
        await client.query('ROLLBACK TO SAVEPOINT asked');
        if (answer.statusCode === 200) said.set(url(), answer.json());
        else refused.push(`${route}: ${String(answer.statusCode)} ${answer.body.slice(0, 200)}`);
      }
    }
    expect(refused).toEqual([]);
    return said;
  }

  /** One pick of each of `users` on each finished match, settled an hour ago, and one on the match to come. */
  async function picks(users: string[], outcome: 'home' | 'away'): Promise<void> {
    const right = outcome === 'home';
    await client.query(
      `INSERT INTO user_prediction (user_id, fixture_id)
       SELECT u.id, f.id FROM unnest($1::uuid[]) AS u (id), fixture f
        WHERE f.season_id = $2 OR f.id = $3`,
      [users, world.season, world.open],
    );
    await client.query(
      `INSERT INTO prediction_version (prediction_id, version_number, outcome, home_goals, away_goals, confidence)
       SELECT p.id, 1, $2, $3, $4, 3 FROM user_prediction p WHERE p.user_id = ANY($1::uuid[])`,
      [users, outcome, right ? 2 : 0, 1],
    );
    await client.query(
      `INSERT INTO settlement
         (run_id, prediction_id, version_id, fixture_id, settled_at, status, actual_home,
          actual_away, outcome_correct, score_predicted, score_correct, confidence)
       SELECT r.id, p.id, v.id, p.fixture_id,
              -- An hour ago, and still in this month: the month's board is asked.
              GREATEST(now() - interval '1 hour', date_trunc('month', now(), 'UTC')),
              'settled', 2, 1, $2, true, $2, 3
         FROM user_prediction p
         JOIN prediction_version v ON v.prediction_id = p.id
         JOIN settlement_run r ON r.fixture_id = p.fixture_id
        WHERE p.user_id = ANY($1::uuid[])`,
      [users, right],
    );
  }

  /** The robots' own match, settled in a month and a competition of which people have nothing. */
  async function pickApart(robots: string[]): Promise<void> {
    await client.query(
      `INSERT INTO user_prediction (user_id, fixture_id) SELECT unnest($1::uuid[]), $2`,
      [robots, world.apart],
    );
    await client.query(
      `INSERT INTO prediction_version (prediction_id, version_number, outcome, confidence)
       SELECT id, 1, 'home', 3 FROM user_prediction WHERE fixture_id = $1`,
      [world.apart],
    );
    await client.query(
      `WITH r AS (INSERT INTO settlement_run (fixture_id, settled) VALUES ($1, 12) RETURNING id)
       INSERT INTO settlement
         (run_id, prediction_id, version_id, fixture_id, settled_at, status, actual_home,
          actual_away, outcome_correct, score_predicted, confidence)
       SELECT r.id, p.id, v.id, p.fixture_id, TIMESTAMPTZ '2003-02-05T12:00:00Z', 'settled', 2, 1,
              true, false, 3
         FROM r, user_prediction p JOIN prediction_version v ON v.prediction_id = p.id
        WHERE p.fixture_id = $1`,
      [world.apart],
    );
  }

  beforeAll(async () => {
    real = new Pool({ connectionString: DATABASE_URL, max: 1 });
    client = await real.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');

    const { rows: people } = await client.query<{ id: string }>(
      `INSERT INTO user_account
         (username, display_name, email, country_id, preferred_language, timezone,
          accepted_rules_at, email_verified_at, created_at)
       SELECT name, 'Two worlds', name || '@example.test', $2, 'en', 'UTC', now(), now(),
              now() - interval '20 days'
         FROM unnest($1::text[]) WITH ORDINALITY AS u (name, n) ORDER BY n RETURNING id`,
      [PEOPLE, ENGLAND],
    );
    world.ada = people[0]!.id;
    await client.query(
      `INSERT INTO user_role (user_id, role, reason)
       SELECT $1, role, 'two worlds' FROM unnest('{admin,moderator,editor,founder}'::text[]) AS role`,
      [world.ada],
    );
    await client.query(
      `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, 'Two worlds', 'x')`,
      [CONSOLE_ID, `tw_${RUN}`],
    );

    await client.query(
      `INSERT INTO season (id, competition_id, label, start_date, end_date)
       VALUES ($1, $2, $3, DATE '2020-08-01', DATE '2040-05-31')`,
      [world.season, PREMIER_LEAGUE, `two worlds ${RUN}`],
    );
    const { rows: matches } = await client.query<{ id: string }>(
      `INSERT INTO fixture (season_id, kickoff_at, status)
       SELECT $1, now() + interval '1 day', 'scheduled' FROM generate_series(1, $2) RETURNING id`,
      [world.season, SETTLED],
    );
    world.done = matches[0]!.id;
    await client.query(
      `INSERT INTO settlement_run (fixture_id, settled) SELECT id, 1 FROM fixture WHERE season_id = $1`,
      [world.season],
    );
    // The match to come: nobody's result yet, only the community's picks.
    await client.query(
      `INSERT INTO season (id, competition_id, label, start_date, end_date)
       VALUES (gen_random_uuid(), $1, $2, DATE '2020-08-01', DATE '2040-05-31')`,
      [PREMIER_LEAGUE, `two worlds to come ${RUN}`],
    );
    await client.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status)
       SELECT $1, id, now() + interval '1 day', 'scheduled' FROM season WHERE label = $2`,
      [world.open, `two worlds to come ${RUN}`],
    );
    await client.query(
      `WITH c AS (INSERT INTO competition (name, country_id, kind, scope, gender)
                  SELECT $2, country_id, kind, scope, gender FROM competition WHERE id = $3 RETURNING id),
            s AS (INSERT INTO season (competition_id, label, start_date, end_date)
                  SELECT id, $2, DATE '2003-01-01', DATE '2003-12-31' FROM c RETURNING id)
       INSERT INTO fixture (id, season_id, kickoff_at, status)
       SELECT $1, id, now() + interval '1 day', 'scheduled' FROM s`,
      [world.apart, `two worlds apart ${RUN}`, PREMIER_LEAGUE],
    );
    await client.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side)
       SELECT f.id, t.id, t.side FROM fixture f,
              (VALUES ($2::uuid, 'home'), ($3::uuid, 'away')) AS t (id, side)
        WHERE f.season_id = $1 OR f.id = $4`,
      [world.season, TEAMS[0], TEAMS[1], world.open],
    );
    await picks(
      people.map((one) => one.id),
      'away',
    );
    await client.query(
      `INSERT INTO rating_snapshot
         (user_id, formula_version, settled_count, rating, components, provisional, established,
          inputs_hash, computed_at)
       SELECT id, $2, 400, 90 + n, '{}', false, true, 'spec', now() - interval '1 hour'
         FROM unnest($1::uuid[]) WITH ORDINALITY AS u (id, n)`,
      [people.map((one) => one.id), RATING_FORMULA.version],
    );
  }, 240_000);

  afterAll(async () => {
    for (const app of open) await app.close();
    if (client !== undefined) {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
    await real?.end();
  }, 120_000);

  /** A time an answer was made at says nothing about people. */
  const untimed = (answer: unknown): string =>
    JSON.stringify(answer, (key, value: unknown) =>
      /^(generated_at|checked_at|computed_at|last_updated_at)$/.test(key) ? 'then' : value,
    );

  const within = (answer: unknown, path: string): unknown =>
    path === ''
      ? answer
      : path
          .split('.')
          .reduce<unknown>((part, key) => (part as Record<string, unknown> | null)?.[key], answer);

  /** The routes whose two answers differ. */
  const changed = (one: Map<string, unknown>, two: Map<string, unknown>): string[] =>
    [...one.keys()].filter((url) => untimed(one.get(url)) !== untimed(two.get(url)));

  /** The growth analyst's weekly numbers, which no route gives (`growth-funnel.sql`). */
  async function funnel(): Promise<string> {
    const text = readFileSync(
      join(__dirname, '..', '..', '..', '.claude', 'skills', 'growth-funnel', 'growth-funnel.sql'),
      'utf8',
    );
    const result = await client.query(text.replace(/^\\.*$/gm, ''));
    const sets = [result].flat() as { rows: unknown[] }[];
    expect(sets.length).toBeGreaterThan(5);
    return JSON.stringify(sets.map((set) => set.rows));
  }

  let before: Map<string, unknown>;
  /** The addresses whose answer moved with some view that lets robots in. */
  const moved = new Set<string>();

  it('names every GET route, and none that is gone', async () => {
    const app = await api();
    const { rows } = await client.query<{ id: string }>(
      `WITH a AS (INSERT INTO audience (name, filter, created_by, reason)
                  VALUES ($1, '{}', $2, 'two worlds') RETURNING id)
       INSERT INTO campaign (audience_id, title, body, path, created_by, reason)
       SELECT id, 'Two worlds', 'Two worlds', '/scores', $2, 'two worlds' FROM a RETURNING id`,
      [`Two worlds ${RUN}`, world.ada],
    );
    world.campaign = rows[0]!.id;
    expect([...routes].filter((route) => route.startsWith('GET ')).sort()).toEqual(
      Object.keys(ROUTES).sort(),
    );
    before = await answers(app);
    // An empty answer would be the same in every world.
    const empty = Object.values(ROUTES).flatMap((row) =>
      'same' in row
        ? row.same
            .map((url) => url())
            .filter((url) =>
              [undefined, null, 0, ''].includes(within(before.get(url), row.holds) as null),
            )
        : [],
    );
    expect(empty).toEqual([]);
  }, 300_000);

  it('says the same of people when twelve robots predict', async () => {
    const people = await funnel();
    const robots: string[] = [];
    for (let n = 1; n <= 12; n += 1) robots.push(await insertRobot(client, `tw${RUN}${String(n)}`));
    await client.query(`UPDATE user_account SET status = 'active' WHERE id = ANY($1::uuid[])`, [
      robots,
    ]);
    await picks(robots, 'home');
    await pickApart(robots);
    const { rows } = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM settlement s JOIN user_prediction p ON p.id = s.prediction_id
        WHERE p.user_id = ANY($1::uuid[])`,
      [robots],
    );
    expect(rows[0]!.n).toBe(12 * (SETTLED + 1));
    expect(changed(before, await answers(await api()))).toEqual([]);
    expect(await funnel()).toBe(people);
  }, 300_000);

  /**
   * The test tested: with a view that lets robots in, standing before the real
   * one for this connection alone, the same questions answer otherwise.
   */
  it.each([
    ['person_account', 'user_account', ['/admin/activity?days=30', '/console/members']],
    ['person_prediction', 'user_prediction', ['/consensus?', '/admin/activity?days=30']],
    ['person_settlement', 'settlement', ['/leaderboard', '/admin/activity?days=30']],
  ])(
    'fails when %s lets a robot in',
    async (view, table, expected) => {
      await client.query('SAVEPOINT probe');
      await client.query(`CREATE TEMPORARY VIEW ${view} AS SELECT * FROM public.${table}`);
      const differ = changed(before, await answers(await api()));
      await client.query('ROLLBACK TO SAVEPOINT probe');
      for (const url of differ) moved.add(url);
      for (const url of expected)
        expect(differ.filter((one) => one.startsWith(url))).not.toEqual([]);
    },
    300_000,
  );

  it('asks every count and list of people in words a robot would change', () => {
    const still = COUNTED.flatMap((route) => {
      const row = ROUTES[route]!;
      return 'same' in row
        ? row.same.map((url) => url()).filter((url) => !moved.has(url))
        : [route];
    });
    expect(still).toEqual([]);
  });
});
