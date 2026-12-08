import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  ApiError,
  LeaderboardResponse,
  MyRatingResponse,
  RatingResponse,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { MODEL_CLIENT, ModelClient } from '../forecast/forecast.service';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { LEADERBOARD_RULES_V1 } from './internal/leaderboard';
import { ReputationModule } from './reputation.module';
import { deleteRatedAccounts } from '../../testing/cleanup';
import { SettledPicks } from '../../testing/settled-pick';

// The board is a function of the stored rating snapshots, so the suite
// writes snapshots (the insert-only path the engine uses) and checks what the
// board makes of them. The acceptance criterion: a one-prediction account
// cannot top the board, however high its rating. Needs the real schema.
//
// From `leaderboard@1.1.0` (T-2061, D-500) the all-time board lists only
// members with a settled prediction in the last 60 days, so each ranked member
// here also holds one settled pick (`SettledPicks`), and each snapshot is
// dated a day or two ahead, after any recompute another suite runs over those
// picks, so the hand-written snapshot stays the newest.
const DATABASE_URL = process.env.DATABASE_URL;
vi.setConfig({ testTimeout: 20_000 });

const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const FLOOR = LEADERBOARD_RULES_V1.floor;

const COMPONENTS = { result: 0.7, exact_score: 0.2, consistency: 0.6, confidence: 0.5 };
const DAY_MS = 86_400_000;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('Leaderboard', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let picks: SettledPicks;
  const users: Record<
    'lucky' | 'steady' | 'newly' | 'former' | 'active' | 'idle',
    { id: string; username: string }
  > = {
    lucky: { id: '', username: `lb_${RUN}l` },
    steady: { id: '', username: `lb_${RUN}s` },
    newly: { id: '', username: `lb_${RUN}n` },
    former: { id: '', username: `lb_${RUN}f` },
    // T-2061: last settled 59 and 61 days ago. Another prefix, so `ours` is the four above.
    active: { id: '', username: `la_${RUN}a` },
    idle: { id: '', username: `la_${RUN}i` },
  };

  const get = (url: string) => app.inject({ method: 'GET', url });
  /** Session cookies by user id, for each member's own `GET /me/rating`. */
  const cookies = new Map<string, string>();
  const getAs = (userId: string, url: string) =>
    app.inject({ method: 'GET', url, headers: { cookie: `fmip_session=${cookies.get(userId)}` } });

  async function register(username: string): Promise<string> {
    const registered = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username,
        display_name: 'Board Tester',
        email: `${username}@example.test`,
        password: 'correct horse battery staple',
        country_id: ENGLAND,
        preferred_language: 'en',
        timezone: 'Europe/London',
        accept_rules: true,
      },
    });
    const id = (registered.json() as { user: { id: string } }).user.id;
    const setCookie = registered.headers['set-cookie'];
    const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    cookies.set(id, /^fmip_session=([^;]*)/.exec(header ?? '')?.[1] ?? '');
    return id;
  }

  /** A snapshot computed `ahead` from the database's now: later than any recompute's. */
  async function snapshot(userId: string, settled: number, rating: number, ahead = '1 day') {
    await pool.query(
      `INSERT INTO rating_snapshot
         (user_id, formula_version, settled_count, rating, components, provisional, established,
          inputs_hash, computed_at)
       VALUES ($1, 'performance-rating@1.0.0', $2, $3, $4::jsonb, $5, $6, $7,
               now() + $8::interval)`,
      [
        userId,
        settled,
        rating,
        JSON.stringify(COMPONENTS),
        settled < 30,
        settled >= 50,
        `test-${RUN}-${settled}-${rating}`,
        ahead,
      ],
    );
  }

  const ours = (board: LeaderboardResponse) =>
    board.entries.filter((e) => e.username.startsWith(`lb_${RUN}`));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, ReputationModule],
    })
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
    pool = new Pool({ connectionString: DATABASE_URL });
    picks = new SettledPicks(pool, `t2061-${RUN}`);
    for (const key of Object.keys(users) as (keyof typeof users)[])
      users[key].id = await register(users[key].username);

    // Every member settled something yesterday, but the two of T-2061.
    const now = Date.now();
    for (const key of ['lucky', 'steady', 'newly', 'former'] as const)
      await picks.add(users[key].id, new Date(now - DAY_MS));
    // The window is counted back from the API's clock, which is this one; a
    // day either side of the 60-day edge keeps the case clear of the seconds
    // between these inserts and the request.
    await picks.add(users.active.id, new Date(now - 59 * DAY_MS));
    await picks.add(users.idle.id, new Date(now - 61 * DAY_MS));

    // One settled prediction, a perfect result: the highest rating on the board.
    await snapshot(users.lucky.id, 1, 99.5);
    // An established member whose rating rose: the newest snapshot is the one that counts.
    await snapshot(users.steady.id, 40, 50, '1 day');
    await snapshot(users.steady.id, 60, 72.4, '2 days');
    // Just past the floor.
    await snapshot(users.newly.id, FLOOR, 60);
    // A high rating on a suspended account: not shown.
    await snapshot(users.former.id, 80, 90);
    // T-2061: a sample no other suite writes, so a `min_settled` of it is these two alone.
    await snapshot(users.idle.id, 999, 99.9);
    await snapshot(users.active.id, 999, 99.8);
    await pool.query(`UPDATE user_account SET status = 'suspended' WHERE id = $1`, [
      users.former.id,
    ]);
  });

  afterAll(async () => {
    const ids = Object.values(users).map((u) => u.id);
    // The picks first, so no recompute elsewhere picks these members up again;
    // `deleteRatedAccounts` then clears what one already wrote, and the
    // cascade takes the credentials, sessions and tokens with the accounts.
    await picks.remove();
    await deleteRatedAccounts(pool, ids);
    await pool.end();
    await app.close();
  });

  it('ranks by current rating and never shows a sample under the floor', async () => {
    const response = await get('/leaderboard');
    expect(response.statusCode).toBe(200);
    const board = response.json() as LeaderboardResponse;
    expect(board.rules_version).toBe(LEADERBOARD_RULES_V1.version);
    expect(board.min_settled).toBe(FLOOR);
    expect(board.floor).toBe(FLOOR);
    expect(board.presets).toEqual(LEADERBOARD_RULES_V1.presets);

    // The acceptance criterion: the highest rating in the database belongs to
    // the one-prediction account, and it is nowhere on the board.
    for (const entry of board.entries) expect(entry.settled_count).toBeGreaterThanOrEqual(FLOOR);
    expect(board.entries.some((e) => e.username === users.lucky.username)).toBe(false);
    expect(board.entries.some((e) => e.username === users.former.username)).toBe(false);

    const mine = ours(board);
    expect(mine.map((e) => e.username)).toEqual([users.steady.username, users.newly.username]);
    const steady = mine[0]!;
    expect(steady.rating).toBe(72.4);
    expect(steady.settled_count).toBe(60);
    expect(steady.established).toBe(true);
    expect(steady.tier).toBe('platinum');
    expect(mine[1]!.rank).toBeGreaterThan(steady.rank);
    // Ranks are dense from 1 and ordered the way the entries are.
    expect(board.entries[0]!.rank).toBe(1);
    for (let i = 1; i < board.entries.length; i += 1)
      expect(board.entries[i]!.rank).toBeGreaterThan(board.entries[i - 1]!.rank);
    expect(board.total).toBeGreaterThanOrEqual(2);
  });

  it('raises the bar on request, but never lowers it under the floor', async () => {
    const strict = (await get('/leaderboard?min_settled=50')).json() as LeaderboardResponse;
    expect(strict.min_settled).toBe(50);
    expect(ours(strict).map((e) => e.username)).toEqual([users.steady.username]);

    const response = await get('/leaderboard?min_settled=1');
    expect(response.statusCode).toBe(400);
    const error = response.json() as ApiError;
    expect(error.error).toBe('validation');
    expect(error.fields?.min_settled).toBe(`Must be at least ${FLOOR}.`);
  });

  it('pages with ranks that continue across pages', async () => {
    const first = (await get('/leaderboard?limit=1')).json() as LeaderboardResponse;
    const second = (await get('/leaderboard?limit=1&offset=1')).json() as LeaderboardResponse;
    expect(first.entries).toHaveLength(1);
    expect(first.entries[0]!.rank).toBe(1);
    expect(second.entries).toHaveLength(1);
    expect(second.entries[0]!.rank).toBe(2);
    // Other specs share this database and rank members of their own, so the
    // total may move between two requests: it counts the whole board, never
    // just the page.
    expect(first.total).toBeGreaterThanOrEqual(2);
    expect(second.total).toBeGreaterThanOrEqual(2);

    const beyond = (await get('/leaderboard?offset=1000000')).json() as LeaderboardResponse;
    expect(beyond.entries).toEqual([]);
    expect(beyond.total).toBeGreaterThanOrEqual(2);

    expect((await get('/leaderboard?limit=0')).statusCode).toBe(400);
  });

  it('lists only members with a settled prediction in the last 60 days (T-2061, D-500)', async () => {
    const board = (
      await get('/leaderboard?min_settled=999&limit=100')
    ).json() as LeaderboardResponse;
    expect(board.rules_version).toBe('leaderboard@1.1.0');
    expect(board.active_within_days).toBe(LEADERBOARD_RULES_V1.activeWithinDays);
    const names = board.entries.map((e) => e.username);
    // Last settled 59 days ago: listed. 61 days ago: not, though the rating is higher.
    expect(names).toContain(users.active.username);
    expect(names).not.toContain(users.idle.username);
    expect(board.entries.find((e) => e.username === users.active.username)?.rating).toBe(99.8);

    // The rating itself is unchanged and stays on the profile; the member is
    // told the reason they are not listed (rule 3) rather than a stale rank or
    // nothing -- on their own route only (rev-2026-12-08-09).
    const idle = (await getAs(users.idle.id, '/me/rating')).json() as MyRatingResponse;
    expect(idle.rating?.rating).toBe(99.9);
    expect(idle.active_within_days).toBe(60);
    expect(idle.recently_settled).toBe(false);
    const active = (await getAs(users.active.id, '/me/rating')).json() as MyRatingResponse;
    expect(active.recently_settled).toBe(true);
    // The public route keeps the rating and says nothing about recent activity.
    const seen = (await get(`/users/${users.idle.username}/rating`)).json() as RatingResponse;
    expect(seen.rating?.rating).toBe(99.9);
    expect(seen).not.toHaveProperty('recently_settled');
    expect(seen).not.toHaveProperty('active_within_days');

    // A month board rates that month's settlements and does not apply the rule.
    const month = (await get('/leaderboard?period=month')).json() as LeaderboardResponse;
    expect(month.active_within_days).toBeNull();
  });
});
