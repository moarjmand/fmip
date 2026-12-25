import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { DataQualityReport } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { DataQualityModule } from './data-quality.module';
import { DataQualityService, findingsOf } from './data-quality.service';
import { DataQualityStore } from './internal/data-quality-store';

// The checks against the real schema: every statement the sweep runs is valid
// SQL over the feed's tables, a problem is one row however many sweeps see
// it, and a problem that goes away is resolved rather than deleted.
//
// Every fixture here is in a competition and season of the spec's own, and
// every sweep is narrowed to that season. A sweep over every stored fixture
// would judge -- and write findings pointing at -- the fixtures other suites
// are creating and deleting at the same moment in CI's shared database: one
// deleted between the sweep's read and its write made the insert fail on its
// foreign key and took the whole sweep with it. The seeded season was shared
// too, with the standings job in ingestion-jobs.spec.ts, whose table
// comparison resolves that season's table findings.
const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const COMPETITION = randomUUID();
const SEASON = randomUUID();
/** A second season of the same competition, which no sweep here is narrowed to. */
const OTHER_SEASON = randomUUID();
/** A third season, for the watchdog's quiet short line-ups (T-1873). */
const QUIET_SEASON = randomUUID();
/** A fourth season, for the recent sweep's window (T-2025). */
const RECENT_SEASON = randomUUID();
const LIVERPOOL = '00000000-0000-4000-8000-000000000602';
const UNITED = '00000000-0000-4000-8000-000000000601';
const MADRID = '00000000-0000-4000-8000-000000000603';
const PERSEPOLIS = '00000000-0000-4000-8000-000000000604';
const PEOPLE = [
  '00000000-0000-4000-8000-000000000701',
  '00000000-0000-4000-8000-000000000702',
  '00000000-0000-4000-8000-000000000703',
];

interface Row {
  id: string;
  check_kind: string;
  subject_key: string;
  fixture_id: string | null;
  related_fixture_id: string | null;
  team_id: string | null;
  competition_id: string | null;
  detail: string;
  first_seen_at: Date;
  last_seen_at: Date;
  resolved_at: Date | null;
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('data-quality checks', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let dataQuality: DataQualityService;
  let admin = { id: '', cookie: '' };
  let member = { id: '', cookie: '' };

  async function register(username: string): Promise<{ id: string; cookie: string }> {
    const registered = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username,
        display_name: 'Data Quality Tester',
        email: `${username}@example.test`,
        password: 'correct horse battery staple',
        country_id: ENGLAND,
        preferred_language: 'en',
        timezone: 'Europe/London',
        accept_rules: true,
      },
    });
    const id = (registered.json() as { user: { id: string } }).user.id;
    const header = registered.headers['set-cookie'];
    const raw = Array.isArray(header) ? header[0] : header;
    return { id, cookie: /^fmip_session=([^;]*)/.exec(raw ?? '')?.[1] ?? '' };
  }

  const get = (cookie?: string) =>
    app.inject({
      method: 'GET',
      url: '/admin/data-quality',
      headers: cookie === undefined ? {} : { cookie: `fmip_session=${cookie}` },
    });
  const review = (id: number | string, reason: unknown, cookie = admin.cookie) =>
    app.inject({
      method: 'POST',
      url: `/admin/data-quality/${id}/review`,
      headers: { cookie: `fmip_session=${cookie}` },
      payload: { reason },
    });
  const reviewBatch = (payload: Record<string, unknown>, cookie = admin.cookie) =>
    app.inject({
      method: 'POST',
      url: '/admin/data-quality/review-batch',
      headers: { cookie: `fmip_session=${cookie}` },
      payload,
    });
  const refetch = (payload: Record<string, unknown>, cookie = admin.cookie) =>
    app.inject({
      method: 'POST',
      url: '/admin/data-quality/refetch',
      headers: { cookie: `fmip_session=${cookie}` },
      payload,
    });
  const fixtures: Record<string, string> = {};

  /** A fixture of this spec's season (or `season`), far from every other fixture of the same pair. */
  async function fixture(
    name: string,
    home: string,
    away: string,
    kickoff: string,
    status: string,
    season = SEASON,
  ): Promise<string> {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO fixture (season_id, kickoff_at, status, round)
       VALUES ($1, $2::timestamptz, $3, $4) RETURNING id`,
      [season, kickoff, status, `dq-${RUN}`],
    );
    const id = rows[0]!.id;
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [id, home, away],
    );
    fixtures[name] = id;
    return id;
  }

  const mine = async (): Promise<Row[]> => {
    const ids = Object.values(fixtures);
    const { rows } = await pool.query<Row>(
      `SELECT * FROM data_quality_finding
        WHERE fixture_id = ANY($1::uuid[]) OR related_fixture_id = ANY($1::uuid[])
        ORDER BY check_kind, subject_key, id`,
      [ids],
    );
    return rows;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, DataQualityModule],
    })
      .overrideProvider(IDENTITY_OPTIONS)
      .useValue({
        ...DEFAULT_IDENTITY_OPTIONS,
        sessionSecret: 'test-secret-'.repeat(4),
        webBaseUrl: 'http://web.test',
        cookieSecure: false,
      })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    dataQuality = app.get(DataQualityService);
    pool = new Pool({ connectionString: DATABASE_URL });
    admin = await register(`dq_${RUN}a`);
    member = await register(`dq_${RUN}m`);
    await pool.query(
      `INSERT INTO user_role (user_id, role, granted_by, reason) VALUES ($1, 'admin', $1, 'data-quality test')`,
      [admin.id],
    );
    await pool.query(
      `INSERT INTO competition (id, country_id, name, kind, scope, gender, age_group, tier)
       VALUES ($1, $2, $3, 'league', 'domestic', 'men', 'senior', 9)`,
      [COMPETITION, ENGLAND, `Data Quality League ${RUN}`],
    );
    await pool.query(
      `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
       VALUES ($1, $3, '2030/31', DATE '2030-08-01', DATE '2031-06-30', false),
              ($2, $3, '2031/32', DATE '2031-08-01', DATE '2032-06-30', false)`,
      [SEASON, OTHER_SEASON, COMPETITION],
    );

    // Kick-offs in 2031, ten days apart, so no two of these are one match
    // stored twice unless the test means them to be.
    await fixture('noScore', LIVERPOOL, UNITED, '2031-01-01T15:00:00Z', 'finished');
    const goals = await fixture('goals', UNITED, LIVERPOOL, '2031-01-11T15:00:00Z', 'finished');
    await pool.query(
      `INSERT INTO fixture_score (fixture_id, kind, home, away)
       VALUES ($1, 'full_time', 1, 0), ($1, 'current', 1, 0)`,
      [goals],
    );
    await pool.query(
      `INSERT INTO incident (fixture_id, participant_id, person_id, kind, minute, sequence)
       SELECT $1, p.id, $2, 'yellow_card', 20, 1 FROM fixture_participant p
        WHERE p.fixture_id = $1 AND p.side = 'home'`,
      [goals, PEOPLE[0]],
    );
    await fixture(
      'overrun',
      MADRID,
      PERSEPOLIS,
      new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
      'live',
    );
    const lineup = await fixture('lineup', LIVERPOOL, MADRID, '2031-01-21T15:00:00Z', 'finished');
    await pool.query(
      `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 0, 0)`,
      [lineup],
    );
    await pool.query(
      `INSERT INTO lineup (participant_id, person_id, role)
       SELECT p.id, person, 'starter' FROM fixture_participant p, unnest($2::uuid[]) AS person
        WHERE p.fixture_id = $1 AND p.side = 'home'`,
      [lineup, PEOPLE],
    );
    // One match stored twice: a postponed one and its rearrangement a day later.
    await fixture('first', PERSEPOLIS, UNITED, '2031-02-01T15:00:00Z', 'postponed');
    await fixture('second', PERSEPOLIS, UNITED, '2031-02-02T19:00:00Z', 'scheduled');
    // Finished with no score, but in the season no sweep here is narrowed to:
    // a narrowed sweep neither reads it nor names it.
    await fixture('outside', MADRID, LIVERPOOL, '2031-09-01T15:00:00Z', 'finished', OTHER_SEASON);
    // A fixture carrying two ids from one provider.
    await pool.query(
      `INSERT INTO provider_mapping (provider, external_id, entity_type, internal_id)
       VALUES ('api_football', $2, 'fixture', $1), ('api_football', $3, 'fixture', $1)`,
      [fixtures.first, `dq-${RUN}-a`, `dq-${RUN}-b`],
    );
  });

  afterAll(async () => {
    const accounts = [admin.id, member.id].filter((id) => id !== '');
    // Audit rows are immutable and hold their actor; they go first, alone.
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [accounts]);
    });
    await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [accounts]);
    await pool.query(`DELETE FROM provider_mapping WHERE external_id LIKE $1`, [`dq-${RUN}-%`]);
    // Findings on a fixture or a season go with it (ON DELETE CASCADE).
    await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [Object.values(fixtures)]);
    await pool.query(`DELETE FROM person WHERE full_name LIKE $1`, [`dq-${RUN}-p%`]);
    await pool.query(`DELETE FROM season WHERE id = ANY($1::uuid[])`, [
      [SEASON, OTHER_SEASON, QUIET_SEASON, RECENT_SEASON],
    ]);
    await pool.query(`DELETE FROM competition WHERE id = $1`, [COMPETITION]);
    await pool.end();
    await app.close();
  });

  it('a sweep names each problem once, on the fixture and in its competition', async () => {
    const outcome = await dataQuality.sweep(new Date(), SEASON);
    expect(outcome.opened).toBeGreaterThanOrEqual(6);
    const rows = await mine();
    expect(rows.map((r) => [r.check_kind, r.fixture_id, r.detail])).toEqual([
      [
        'duplicate_fixture',
        [fixtures.first, fixtures.second].sort()[0],
        'the same home and away teams twice within 3 days (postponed, then scheduled)',
      ],
      ['finished_without_score', fixtures.noScore, 'finished with no score stored at all'],
      ['fixture_mapped_twice', fixtures.first, '2 ids from api_football point at this fixture'],
      ['goals_disagree', fixtures.goals, 'the timeline has 0-0, the score is 1-0'],
      ['lineup_not_eleven', fixtures.lineup, 'the home line-up has 3 starters'],
      [
        'live_overrun',
        fixtures.overrun,
        'still live more than 4 hours after kick-off (no minute stored)',
      ],
    ]);
    expect(rows.every((r) => r.resolved_at === null && r.competition_id !== null)).toBe(true);
    expect(rows.find((r) => r.check_kind === 'duplicate_fixture')?.related_fixture_id).toBe(
      [fixtures.first, fixtures.second].sort()[1],
    );
    expect(rows.find((r) => r.check_kind === 'lineup_not_eleven')?.team_id).toBe(LIVERPOOL);
  });

  it('a sweep stamps every swept check as run, and not the table it did not compare', async () => {
    const { rows } = await pool.query<{ check_kind: string }>(
      `SELECT check_kind FROM data_quality_check_run WHERE checked_at >= now() - interval '1 hour'`,
    );
    expect(rows.map((r) => r.check_kind).sort()).toEqual(
      expect.arrayContaining([
        'duplicate_fixture',
        'finished_without_score',
        'fixture_mapped_twice',
        'goals_disagree',
        'lineup_not_eleven',
        'live_overrun',
      ]),
    );
  });

  // T-2015 (D-485): a place the feed names but nobody has identified yet is
  // one of the side's starters; three named and eight such are eleven.
  it('counts a starter not yet identified, so a complete side is not short', async () => {
    const complete = await fixture(
      'complete',
      LIVERPOOL,
      MADRID,
      '2031-03-10T15:00:00Z',
      'finished',
    );
    const short = await fixture('short', LIVERPOOL, MADRID, '2031-03-20T15:00:00Z', 'finished');
    for (const [id, unidentified] of [
      [complete, 8],
      [short, 7],
    ] as const) {
      await pool.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 0, 0)`,
        [id],
      );
      await pool.query(
        `INSERT INTO lineup (participant_id, person_id, role)
         SELECT p.id, person, 'starter' FROM fixture_participant p, unnest($2::uuid[]) AS person
          WHERE p.fixture_id = $1 AND p.side = 'home'`,
        [id, PEOPLE],
      );
      await pool.query(
        `INSERT INTO lineup_unidentified (participant_id, provider, external_id, name, role)
         SELECT p.id, 'api_football', 'dq-' || n, 'Unidentified ' || n, 'starter'
           FROM fixture_participant p, generate_series(1, $2::int) AS n
          WHERE p.fixture_id = $1 AND p.side = 'home'`,
        [id, unidentified],
      );
    }
    await dataQuality.sweep(new Date(), SEASON);
    const rows = (await mine()).filter(
      (r) =>
        r.check_kind === 'lineup_not_eleven' &&
        (r.fixture_id === complete || r.fixture_id === short),
    );
    expect(rows.map((r) => [r.fixture_id, r.detail])).toEqual([
      [short, 'the home line-up has 10 starters'],
    ]);
    // Gone again (their findings with them), so the later counts are as before.
    await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [[complete, short]]);
    delete fixtures.complete;
    delete fixtures.short;
  });

  // T-1864 (D-446): the candidates are `person_duplicate_candidates()`'s
  // (its cases in `packages/db/src/person-candidates.spec.ts`); here, that the
  // store reads them only when asked to, names them on no fixture, and that
  // only a record passed the check refreshes or resolves its findings. Which
  // sweep passes it (unscoped, at most hourly) is `data-quality.spec.ts`'s.
  // Every record here names the person check alone, so no other check's
  // rows in the shared database are touched.
  it('reads duplicate-person candidates only when asked, and only a run of the check refreshes or resolves them', async () => {
    const store = app.get(DataQualityStore);
    const twins = await pool.query<{ id: string }>(
      `INSERT INTO person (full_name, date_of_birth)
       VALUES ($1, DATE '2001-02-03'), ($2, DATE '2001-02-03') RETURNING id`,
      [`dq-${RUN}-person twin`, `dq-${RUN}-person twín`],
    );
    const [low, high] = twins.rows.map((r) => r.id).sort() as [string, string];
    const subject = `${low}:${high}`;
    const now = new Date();
    expect((await store.read(now, { kind: 'season', seasonId: SEASON }, true)).people).toEqual([]);
    expect((await store.read(now, { kind: 'all' }, false)).people).toEqual([]);
    const pairs = (await store.read(now, { kind: 'all' }, true)).people.filter(
      (p) => p.lowPersonId === low,
    );
    expect(pairs).toEqual([
      expect.objectContaining({
        highPersonId: high,
        dateOfBirth: '2001-02-03',
        matchedOn: 'full_name',
      }),
    ]);
    const found = findingsOf(
      { scores: [], goals: [], live: [], lineups: [], mappings: [], pairs: [], people: pairs },
      now,
    );
    const finding = async () =>
      (
        await pool.query<Row>(
          `SELECT * FROM data_quality_finding
            WHERE check_kind = 'person_duplicate_candidate' AND subject_key = $1`,
          [subject],
        )
      ).rows;
    try {
      // Opened, with no check to resolve: what a skipped sweep leaves alone.
      await store.locked((client) => store.record(client, [], { kind: 'all' }, found, now));
      const [opened] = await finding();
      expect(opened).toMatchObject({ fixture_id: null, competition_id: null, resolved_at: null });
      // Born together in one statement: the same created_at, so the lower id is kept.
      expect(opened!.detail).toContain(`proposed: --from ${high} --into ${low} (the lower id)`);
      // A skipped sweep's record does not name the check: still open, not seen again.
      await store.locked((client) =>
        store.record(client, [], { kind: 'all' }, [], new Date(now.getTime() + 30 * 60_000)),
      );
      expect(await finding()).toEqual([
        expect.objectContaining({ resolved_at: null, last_seen_at: opened!.last_seen_at }),
      ]);
      // The run an hour later sees it again and moves it on.
      const later = new Date(now.getTime() + 61 * 60_000);
      await store.locked((client) =>
        store.record(client, ['person_duplicate_candidate'], { kind: 'all' }, found, later),
      );
      expect(await finding()).toEqual([
        expect.objectContaining({ resolved_at: null, last_seen_at: later }),
      ]);
      // A run that no longer finds it resolves it.
      const gone = new Date(later.getTime() + 61 * 60_000);
      await store.locked((client) =>
        store.record(client, ['person_duplicate_candidate'], { kind: 'all' }, [], gone),
      );
      expect(await finding()).toEqual([expect.objectContaining({ resolved_at: gone })]);
    } finally {
      // Taken out at once, so the page's listing below never shows this spec's names;
      // and the check's run, stamped above in the future, goes too.
      await pool.query(
        `DELETE FROM data_quality_check_run WHERE check_kind = 'person_duplicate_candidate'`,
      );
      await pool.query(
        `DELETE FROM data_quality_finding WHERE check_kind = 'person_duplicate_candidate' AND subject_key = $1`,
        [subject],
      );
    }
  });

  it('a second sweep writes no second row, and moves last_seen_at on at most hourly', async () => {
    const before = await mine();
    // The row versions: an unchanged finding is neither rewritten (xmin) nor
    // locked (xmax) by a sweep within the hour (T-1374, D-192).
    const versions = async () => {
      const { rows } = await pool.query<{ id: string; xmin: string; xmax: string }>(
        `SELECT id, xmin::text, xmax::text FROM data_quality_finding
          WHERE id = ANY($1::bigint[]) ORDER BY id`,
        [before.map((r) => r.id)],
      );
      return rows;
    };
    const unswept = await versions();
    await dataQuality.sweep(new Date(Date.now() + 5 * 60_000), SEASON);
    const soon = await mine();
    expect(soon.map((r) => r.subject_key)).toEqual(before.map((r) => r.subject_key));
    expect(soon.map((r) => r.last_seen_at)).toEqual(before.map((r) => r.last_seen_at));
    expect(await versions()).toEqual(unswept);

    await dataQuality.sweep(new Date(Date.now() + 61 * 60_000), SEASON);
    const after = await mine();
    expect(after.map((r) => r.subject_key)).toEqual(before.map((r) => r.subject_key));
    for (const row of after) {
      const was = before.find((b) => b.subject_key === row.subject_key)!;
      expect(row.first_seen_at).toEqual(was.first_seen_at);
      expect(row.last_seen_at.getTime()).toBeGreaterThan(was.last_seen_at.getTime());
    }
  });

  it('a problem that goes away is resolved, not deleted, and nothing was corrected for it', async () => {
    await pool.query(
      `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 2, 2)`,
      [fixtures.noScore],
    );
    const outcome = await dataQuality.sweep(new Date(Date.now() + 70 * 60_000), SEASON);
    expect(outcome.resolved).toBeGreaterThanOrEqual(1);
    const rows = await mine();
    const noScore = rows.filter((r) => r.fixture_id === fixtures.noScore);
    expect(noScore).toHaveLength(1);
    expect(noScore[0]?.resolved_at).not.toBeNull();
    // The rest are still open, and the live match is still live: a check never writes the feed.
    expect(rows.filter((r) => r.resolved_at === null)).toHaveLength(5);
    const { rows: live } = await pool.query<{ status: string }>(
      `SELECT status FROM fixture WHERE id = $1`,
      [fixtures.overrun],
    );
    expect(live[0]?.status).toBe('live');
  });

  it('the same subject found again after it was resolved is a new row', async () => {
    await pool.query(`DELETE FROM fixture_score WHERE fixture_id = $1`, [fixtures.noScore]);
    await dataQuality.sweep(new Date(Date.now() + 75 * 60_000), SEASON);
    const noScore = (await mine()).filter((r) => r.fixture_id === fixtures.noScore);
    expect(noScore.map((r) => r.resolved_at === null)).toEqual([false, true]);
  });

  it("the standings job's comparison is findings for that season, resolved by the next agreeing one", async () => {
    const now = new Date();
    const first = await dataQuality.recordTable(
      SEASON,
      [
        { teamId: UNITED, providerPlayed: 5, ourPlayed: 4 },
        { teamId: LIVERPOOL, providerPlayed: 5, ourPlayed: 5 },
      ],
      1,
      now,
    );
    expect(first).toMatchObject({ opened: 2, resolved: 0 });
    const open = async () =>
      (
        await pool.query<Row>(
          `SELECT * FROM data_quality_finding
            WHERE check_kind = 'table_disagrees' AND season_id = $1 AND resolved_at IS NULL
            ORDER BY subject_key`,
          [SEASON],
        )
      ).rows;
    expect((await open()).map((r) => [r.team_id, r.detail])).toEqual([
      [UNITED, "the provider's table has 5 played, ours 4"],
      [null, "1 team in the provider's table has no mapping"],
    ]);
    // A sweep does not touch the table's findings: it did not compare tables.
    await dataQuality.sweep(new Date(now.getTime() + 60_000), SEASON);
    expect(await open()).toHaveLength(2);
    const second = await dataQuality.recordTable(
      SEASON,
      [{ teamId: UNITED, providerPlayed: 5, ourPlayed: 5 }],
      0,
      new Date(now.getTime() + 120_000),
    );
    expect(second).toMatchObject({ opened: 0, resolved: 2 });
    expect(await open()).toEqual([]);
  });

  it('lists a past season whose table findings no comparison saw for a day, until one agrees (T-2012)', async () => {
    const store = new DataQualityStore(pool);
    const day = 24 * 3600 * 1000;
    const due = async () =>
      (await store.pastTableSeasons(new Date(Date.now() - day), 1000)).filter(
        (s) => s.seasonId === SEASON,
      );
    // Seen three days ago, in a season that is not current (MLS 2021-2025).
    await dataQuality.recordTable(
      SEASON,
      [{ teamId: UNITED, providerPlayed: 34, ourPlayed: 35 }],
      0,
      new Date(Date.now() - 3 * day),
    );
    expect(await due()).toEqual([
      {
        seasonId: SEASON,
        seasonLabel: '2030/31',
        competitionId: COMPETITION,
        lastSeenAt: expect.any(Date),
        askedAt: null,
      },
    ]);
    // Asked again just now: it waits a day; asked two days ago: it is due, with the time.
    await store.markPastTableAsked(SEASON, new Date());
    expect(await due()).toEqual([]);
    const twoDaysAgo = new Date(Date.now() - 2 * day);
    await store.markPastTableAsked(SEASON, twoDaysAgo);
    expect((await due()).map((s) => s.askedAt)).toEqual([twoDaysAgo]);
    // The comparison asked again agrees: resolved by the same write, and no longer due.
    const again = await dataQuality.recordTable(
      SEASON,
      [{ teamId: UNITED, providerPlayed: 34, ourPlayed: 34 }],
      0,
    );
    expect(again).toMatchObject({ resolved: 1 });
    expect(await due()).toEqual([]);
  });

  it('the page is closed to guests and to members without the admin role', async () => {
    expect((await get()).statusCode).toBe(401);
    expect((await get(member.cookie)).statusCode).toBe(403);
    expect((await review(1, 'x', member.cookie)).statusCode).toBe(403);
  });

  it('lists open findings with our names and links, per competition, and when each check ran', async () => {
    const response = await get(admin.cookie);
    expect(response.statusCode).toBe(200);
    const report = response.json() as DataQualityReport;
    const goals = report.findings.find((f) => f.fixture?.id === fixtures.goals);
    expect(goals).toMatchObject({
      check: 'goals_disagree',
      detail: 'the timeline has 0-0, the score is 1-0',
      fixture: {
        id: fixtures.goals,
        home: 'Manchester United',
        away: 'Liverpool',
        kickoff_at: '2031-01-11T15:00:00.000Z',
        status: 'finished',
      },
      season: { id: SEASON },
      reviewed: null,
    });
    expect(goals?.competition?.name).toEqual(expect.any(String));
    const pair = report.findings.find(
      (f) =>
        f.check === 'duplicate_fixture' &&
        [fixtures.first, fixtures.second].includes(f.fixture?.id ?? ''),
    );
    expect(pair?.related_fixture?.home).toBe('Persepolis');
    expect(
      report.findings.find(
        (f) => f.check === 'lineup_not_eleven' && f.fixture?.id === fixtures.lineup,
      )?.team?.name,
    ).toBe('Liverpool');
    expect(report.checks.find((c) => c.check === 'goals_disagree')).toMatchObject({
      freshness: 'current',
    });
    const count = report.counts.find(
      (c) => c.check === 'goals_disagree' && c.competition?.id === goals?.competition?.id,
    );
    expect(count?.open).toBeGreaterThanOrEqual(1);
    expect(report.open_total).toBeGreaterThanOrEqual(6);
    expect(report.resolved_last_day).toBeGreaterThanOrEqual(1);
    // Rule 2: no provider id reaches the page.
    expect(response.body).not.toContain(`dq-${RUN}-`);
  });

  it('a finding is reviewed once, with a reason and an audit row; it stays open, and the watchdog stops counting it', async () => {
    const report = (await get(admin.cookie)).json() as DataQualityReport;
    const overrun = report.findings.find((f) => f.fixture?.id === fixtures.overrun)!;
    const later = new Date(Date.now() + 20 * 60_000);
    const before = await dataQuality.liveContradictions(later);
    expect(before.open).toBeGreaterThanOrEqual(1);

    expect((await review(overrun.id, '  ')).statusCode).toBe(400);
    expect((await review('abc', 'why')).statusCode).toBe(400);
    const why = 'The provider has not closed it; asked them.';
    expect((await review(overrun.id, why)).statusCode).toBe(200);
    expect((await review(overrun.id, 'again')).statusCode).toBe(409);
    expect((await review(9_000_000_000, 'none such')).statusCode).toBe(404);

    const { rows: audit } = await pool.query<{ action: string; reason: string; target_id: string }>(
      `SELECT action, reason, target_id FROM audit_log WHERE actor_id = $1`,
      [admin.id],
    );
    expect(audit).toEqual([
      { action: 'data_quality.review', reason: why, target_id: String(overrun.id) },
    ]);
    const after = (await get(admin.cookie)).json() as DataQualityReport;
    const reviewed = after.findings.find((f) => f.id === overrun.id);
    expect(reviewed?.reviewed).toMatchObject({ by: `dq_${RUN}a`, reason: why });
    expect((await dataQuality.liveContradictions(later)).open).toBe(before.open - 1);
  });

  it('counts for the watchdog a match kicked off in the last six hours, never one still to come (T-1473)', async () => {
    // The goals finding is on a match kicking off 2031-01-11 15:00.
    const kickedOff = await dataQuality.liveContradictions(new Date('2031-01-11T16:00:00Z'));
    const toCome = await dataQuality.liveContradictions(new Date('2031-01-11T14:00:00Z'));
    expect(kickedOff.open).toBeGreaterThan(toCome.open);
  });

  it("a batch marks one check's open findings in one season reviewed, with one audit row naming them", async () => {
    // A second short line-up in the season, so the batch is more than one finding.
    const second = await fixture('lineup2', UNITED, MADRID, '2031-03-01T15:00:00Z', 'finished');
    const starters = (fixtureId: string) =>
      pool.query(
        `INSERT INTO lineup (participant_id, person_id, role)
         SELECT p.id, person, 'starter' FROM fixture_participant p, unnest($2::uuid[]) AS person
          WHERE p.fixture_id = $1 AND p.side = 'away'`,
        [fixtureId, PEOPLE.slice(0, 2)],
      );
    await starters(second);
    await dataQuality.sweep(new Date(Date.now() + 80 * 60_000), SEASON);
    const open = async (check: string) =>
      (await mine()).filter((r) => r.check_kind === check && r.resolved_at === null);
    const lineups = await open('lineup_not_eleven');
    expect(lineups).toHaveLength(2);

    // T-1662: the season is listed for the ended seasons' command once its end date has passed.
    const ended = async (now: string) =>
      (await dataQuality.endedSeasonClasses(new Date(now))).filter((c) => c.seasonId === SEASON);
    expect(await ended('2031-06-30T12:00:00Z')).toEqual([]);
    expect(await ended('2031-07-01T00:00:00Z')).toContainEqual({
      check: 'lineup_not_eleven',
      seasonId: SEASON,
      seasonLabel: '2030/31',
      competitionName: expect.any(String),
      open: 2,
    });

    const why = 'The feed supplied these players; asked again, unchanged.';
    const batch = { check: 'lineup_not_eleven', season_id: SEASON };
    expect((await reviewBatch(batch, member.cookie)).statusCode).toBe(403);
    const refused = await reviewBatch({ check: 'no_such_check', season_id: 'x', reason: ' ' });
    expect(refused.statusCode).toBe(400);
    expect(Object.keys((refused.json() as { fields: object }).fields).sort()).toEqual([
      'check',
      'reason',
      'season_id',
    ]);

    const response = await reviewBatch({ ...batch, reason: why });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ reviewed: 2 });
    expect(
      (await ended('2031-07-01T00:00:00Z')).filter((c) => c.check === 'lineup_not_eleven'),
    ).toEqual([]);
    // Nothing left to review in that group: refused, and no second audit row.
    expect((await reviewBatch({ ...batch, reason: why })).statusCode).toBe(404);

    const { rows: audit } = await pool.query<{
      target_type: string;
      target_id: string;
      reason: string;
      previous: { check: string; finding_ids: number[] };
      next: { count: number };
    }>(
      `SELECT target_type, target_id, reason, previous, next FROM audit_log
        WHERE actor_id = $1 AND action = 'data_quality.review_batch'`,
      [admin.id],
    );
    const ids = lineups.map((r) => Number(r.id)).sort((a, b) => a - b);
    expect(audit).toEqual([
      {
        target_type: 'season',
        target_id: SEASON,
        reason: why,
        previous: {
          check: 'lineup_not_eleven',
          season_id: SEASON,
          reviewed: false,
          finding_ids: ids,
        },
        next: { check: 'lineup_not_eleven', season_id: SEASON, reviewed: true, count: 2 },
      },
    ]);
    // Only that check was marked, and the findings stay open until the data agrees.
    const { rows: marked } = await pool.query<{ check_kind: string; reviewed: boolean }>(
      `SELECT check_kind, reviewed_at IS NOT NULL AS reviewed FROM data_quality_finding
        WHERE season_id = $1 AND resolved_at IS NULL AND check_kind IN ('lineup_not_eleven', 'goals_disagree')
        ORDER BY check_kind`,
      [SEASON],
    );
    expect(marked).toEqual([
      { check_kind: 'goals_disagree', reviewed: false },
      { check_kind: 'lineup_not_eleven', reviewed: true },
      { check_kind: 'lineup_not_eleven', reviewed: true },
    ]);
    const report = (await get(admin.cookie)).json() as DataQualityReport;
    expect(
      report.counts.find((c) => c.check === 'lineup_not_eleven' && c.season?.id === SEASON),
    ).toMatchObject({ season: { id: SEASON, label: '2030/31' }, open: 2, reviewed: 2 });

    // It goes away, then comes back: open again and not reviewed, not hidden by the batch.
    await pool.query(
      `DELETE FROM lineup WHERE participant_id IN (SELECT id FROM fixture_participant WHERE fixture_id = $1)`,
      [second],
    );
    await dataQuality.sweep(new Date(Date.now() + 85 * 60_000), SEASON);
    await starters(second);
    await dataQuality.sweep(new Date(Date.now() + 90 * 60_000), SEASON);
    const again = (await open('lineup_not_eleven')).find((r) => r.fixture_id === second);
    const { rows: reopened } = await pool.query<{ reviewed_at: Date | null }>(
      `SELECT reviewed_at FROM data_quality_finding WHERE id = $1`,
      [again?.id],
    );
    expect(reopened).toEqual([{ reviewed_at: null }]);
  });

  it('asks the feed again for a match or a class, audited, once while it waits, and says what it found', async () => {
    // The line-up match is one the feed has an id for; the goals match is not.
    await pool.query(
      `INSERT INTO provider_mapping (provider, external_id, entity_type, internal_id)
       VALUES ('api_football', $2, 'fixture', $1)`,
      [fixtures.lineup, `dq-${RUN}-c`],
    );
    const why = 'The line-up looks short; ask the feed again.';
    expect(
      (await refetch({ fixture_id: fixtures.first, reason: why }, member.cookie)).statusCode,
    ).toBe(403);
    const refused = await refetch({ check: 'nope', reason: '' });
    expect(refused.statusCode).toBe(400);
    expect(Object.keys((refused.json() as { fields: object }).fields).sort()).toEqual([
      'check',
      'reason',
      'season_id',
    ]);
    expect((await refetch({ fixture_id: 'x', reason: why })).statusCode).toBe(400);
    // No provider id, nothing to ask.
    expect((await refetch({ fixture_id: fixtures.goals, reason: why })).statusCode).toBe(404);
    expect(
      (await refetch({ check: 'goals_disagree', season_id: SEASON, reason: why })).statusCode,
    ).toBe(404);

    const one = await refetch({ fixture_id: fixtures.first, reason: why });
    expect(one.statusCode).toBe(202);
    expect(one.json()).toEqual({ queued: 1, already_queued: 0 });
    // Waiting already: not queued twice.
    expect((await refetch({ fixture_id: fixtures.first, reason: why })).statusCode).toBe(409);

    // A class: every match behind the season's open line-up findings the feed can be asked about.
    const cls = await refetch({ check: 'lineup_not_eleven', season_id: SEASON, reason: why });
    expect(cls.statusCode).toBe(202);
    expect(cls.json()).toEqual({ queued: 1, already_queued: 0 });

    const { rows: audit } = await pool.query<{
      target_type: string;
      target_id: string;
      reason: string;
      next: { fixture_ids: string[]; check: string | null };
    }>(
      `SELECT target_type, target_id, reason, next FROM audit_log
        WHERE actor_id = $1 AND action = 'data_quality.refetch' ORDER BY created_at, id`,
      [admin.id],
    );
    expect(
      audit.map((a) => [a.target_type, a.target_id, a.reason, a.next.fixture_ids, a.next.check]),
    ).toEqual([
      ['fixture', fixtures.first, why, [fixtures.first], null],
      ['season', SEASON, why, [fixtures.lineup], 'lineup_not_eleven'],
    ]);

    const waiting = (await get(admin.cookie)).json() as DataQualityReport;
    expect(waiting.refetch.pending).toBeGreaterThanOrEqual(2);
    const lineup = async () =>
      ((await get(admin.cookie)).json() as DataQualityReport).findings.find(
        (f) => f.check === 'lineup_not_eleven' && f.fixture?.id === fixtures.lineup,
      );
    expect((await lineup())?.asked_again).toMatchObject({ fetched_at: null, changed: null });

    // The post-match job's side: due in this competition, then asked and unchanged.
    const due = await dataQuality.refetchesDue('api_football', [COMPETITION], 10);
    expect(due.map((d) => d.fixtureId).sort()).toEqual([fixtures.first, fixtures.lineup].sort());
    expect(await dataQuality.refetchesDue('api_football', [randomUUID()], 10)).toEqual([]);
    for (const d of due) await dataQuality.recordRefetch(d.id, false);
    const { rows: recorded } = await pool.query<{ fetched: boolean; changed: boolean }>(
      `SELECT fetched_at IS NOT NULL AS fetched, changed
         FROM fixture_refetch_request WHERE id = ANY($1)`,
      [due.map((d) => d.id)],
    );
    expect(recorded).toEqual([
      { fetched: true, changed: false },
      { fetched: true, changed: false },
    ]);
    // The day's count is every season's, and another suite's requests come and
    // go beside this one: at least our two today, and none for a day to come.
    expect(await dataQuality.refetchedSince()).toBeGreaterThanOrEqual(2);
    expect(await dataQuality.refetchedSince(new Date(Date.now() + 86_400_000))).toBe(0);
    expect(await dataQuality.refetchesDue('api_football', [COMPETITION], 10)).toEqual([]);
    const asked = (await lineup())?.asked_again;
    expect(asked?.changed).toBe(false);
    expect(asked?.fetched_at).toEqual(expect.any(String));
    // Still open: the answer did not make the data agree. It can be asked again now.
    await dataQuality.sweep(new Date(Date.now() + 95 * 60_000), SEASON);
    expect((await lineup())?.asked_again?.changed).toBe(false);
    expect((await refetch({ fixture_id: fixtures.lineup, reason: why })).statusCode).toBe(202);
  });

  // T-914, D-109. Runs after the re-ask above: the line-up match is still
  // short after the feed was asked again. The batch test added a fourth
  // finished match, short too, which nobody asked about again. The details are fetched from a provider no other suite queues
  // people for, so "nobody waiting" is this spec's to decide.
  it('proposes limited line-ups for a past season only when D-109 holds, naming the counts', async () => {
    const proposals = async () =>
      ((await get(admin.cookie)).json() as DataQualityReport).coverage_proposals.filter(
        (p) => p.season.id === SEASON,
      );
    // Not every finished match has had its details fetched: nothing is proposed.
    expect(await proposals()).toEqual([]);

    await pool.query(
      `INSERT INTO fixture_detail_fetch (fixture_id, provider)
       SELECT id, 'highlightly' FROM fixture WHERE season_id = $1 AND status = 'finished'`,
      [SEASON],
    );
    expect(await proposals()).toEqual([
      {
        competition: { id: COMPETITION, name: `Data Quality League ${RUN}` },
        season: { id: SEASON, label: '2030/31' },
        module: 'lineups',
        check: 'lineup_not_eleven',
        current: { state: null, provider: null, note: null },
        proposed: {
          state: 'limited',
          provider: 'highlightly',
          note: '1 of 4 finished matches still show a line-up that is not eleven after the feed was asked again.',
        },
        counts: { finished: 4, fetched: 4, open: 2, open_after_reask: 1 },
      },
    ]);

    // A person from that provider waiting to be adopted: the gap may be ours.
    const person = `dq-${RUN}-person`;
    await pool.query(
      `INSERT INTO unresolved_entity (provider, entity_type, external_id) VALUES ('highlightly', 'person', $1)`,
      [person],
    );
    try {
      expect(await proposals()).toEqual([]);
    } finally {
      await pool.query(
        `DELETE FROM unresolved_entity WHERE provider = 'highlightly' AND external_id = $1`,
        [person],
      );
    }

    // Once a person has declared it limited, it is not proposed again.
    await pool.query(
      `INSERT INTO coverage_profile (season_id, module, state, provider) VALUES ($1, 'lineups', 'limited', 'highlightly')`,
      [SEASON],
    );
    expect(await proposals()).toEqual([]);
  });

  // Last: its fixtures are in the spec's map, which mine() reads.
  it('leaves out of the watchdog a short line-up on a live match or under limited or delayed line-ups, never twelve starters or a goal disagreement (T-1873)', async () => {
    await pool.query(
      `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
       VALUES ($1, $2, '2032/33', DATE '2032-08-01', DATE '2033-06-30', false)`,
      [QUIET_SEASON, COMPETITION],
    );
    const kickoff = '2031-05-01T15:00:00Z';
    const threeStarters = (fixtureId: string) =>
      pool.query(
        `INSERT INTO lineup (participant_id, person_id, role)
         SELECT p.id, person, 'starter' FROM fixture_participant p, unnest($2::uuid[]) AS person
          WHERE p.fixture_id = $1 AND p.side = 'home'`,
        [fixtureId, PEOPLE],
      );
    const shortFinished = await fixture(
      'quietFinished',
      LIVERPOOL,
      UNITED,
      kickoff,
      'finished',
      QUIET_SEASON,
    );
    await pool.query(
      `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 0, 0)`,
      [shortFinished],
    );
    await threeStarters(shortFinished);
    const shortLive = await fixture('quietLive', MADRID, PERSEPOLIS, kickoff, 'live', QUIET_SEASON);
    await threeStarters(shortLive);
    // A live match whose score has a goal its timeline does not.
    const goalsLive = await fixture('quietGoals', UNITED, MADRID, kickoff, 'live', QUIET_SEASON);
    await pool.query(
      `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'current', 1, 0)`,
      [goalsLive],
    );
    await pool.query(
      `INSERT INTO incident (fixture_id, participant_id, person_id, kind, minute, sequence)
       SELECT $1, p.id, $2, 'yellow_card', 20, 1 FROM fixture_participant p
        WHERE p.fixture_id = $1 AND p.side = 'home'`,
      [goalsLive, PEOPLE[0]],
    );
    // A live match with twelve starters on one side: a fault, not a gap.
    const twelveLive = await fixture(
      'quietTwelve',
      PERSEPOLIS,
      LIVERPOOL,
      kickoff,
      'live',
      QUIET_SEASON,
    );
    const { rows: twelve } = await pool.query<{ id: string }>(
      `INSERT INTO person (full_name)
       SELECT $1 || n FROM generate_series(1, 12) AS n RETURNING id`,
      [`dq-${RUN}-p`],
    );
    await pool.query(
      `INSERT INTO lineup (participant_id, person_id, role)
       SELECT p.id, person, 'starter' FROM fixture_participant p, unnest($2::uuid[]) AS person
        WHERE p.fixture_id = $1 AND p.side = 'home'`,
      [twelveLive, twelve.map((r) => r.id)],
    );

    await dataQuality.sweep(new Date(), QUIET_SEASON);
    const at = new Date('2031-05-01T16:00:00Z');
    const count = async () => (await dataQuality.liveContradictions(at, QUIET_SEASON)).open;

    // All four are found and wait on the page, unreviewed.
    const { rows: found } = await pool.query<{ check_kind: string; fixture_id: string }>(
      `SELECT check_kind, fixture_id FROM data_quality_finding
        WHERE season_id = $1 AND resolved_at IS NULL AND reviewed_at IS NULL
        ORDER BY check_kind, fixture_id`,
      [QUIET_SEASON],
    );
    expect(found).toEqual([
      { check_kind: 'goals_disagree', fixture_id: goalsLive },
      ...[shortFinished, shortLive, twelveLive]
        .sort()
        .map((id) => ({ check_kind: 'lineup_not_eleven', fixture_id: id })),
    ]);
    // The live match's short line-up is not counted; the finished one's, the
    // live twelve and the goal disagreement on a live match are.
    expect(await count()).toBe(3);

    // Line-ups declared limited, then delayed: the finished match's short
    // line-up is not counted either; the twelve and the goal disagreement
    // still are.
    await pool.query(
      `INSERT INTO coverage_profile (season_id, module, state, provider) VALUES ($1, 'lineups', 'limited', 'api_football')`,
      [QUIET_SEASON],
    );
    expect(await count()).toBe(2);
    await pool.query(
      `UPDATE coverage_profile SET state = 'delayed' WHERE season_id = $1 AND module = 'lineups'`,
      [QUIET_SEASON],
    );
    expect(await count()).toBe(2);
    // Incidents declared limited do not quiet a goal disagreement.
    await pool.query(
      `INSERT INTO coverage_profile (season_id, module, state, provider) VALUES ($1, 'incidents', 'limited', 'api_football')`,
      [QUIET_SEASON],
    );
    expect(await count()).toBe(2);

    // Line-ups available again, and the live match over still short: both
    // short line-ups count, with the twelve and the goal disagreement.
    await pool.query(
      `UPDATE coverage_profile SET state = 'available' WHERE season_id = $1 AND module = 'lineups'`,
      [QUIET_SEASON],
    );
    await pool.query(`UPDATE fixture SET status = 'finished' WHERE id = $1`, [shortLive]);
    await pool.query(
      `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 0, 0)`,
      [shortLive],
    );
    expect(await count()).toBe(4);
  });

  // T-2025 (D-492): the recent sweep reads and resolves only the fixtures in
  // its window, read once at its start, and stamps only its own column; a
  // problem outside the window waits for the full sweep (rule 4).
  describe('the recent sweep', () => {
    // Later than every `now` the tests above pass, so the stamps here are the newest.
    const BASE = Math.ceil((Date.now() + 2 * 60 * 60_000) / 60_000) * 60_000;
    const at = (minutes: number) => new Date(BASE + minutes * 60_000);
    const daysAgo = (days: number) => new Date(BASE - days * 24 * 60 * 60_000).toISOString();

    const open = async () => {
      const { rows } = await pool.query<{ check_kind: string; fixture_id: string }>(
        `SELECT check_kind, fixture_id FROM data_quality_finding
          WHERE season_id = $1 AND resolved_at IS NULL
          ORDER BY check_kind, fixture_id`,
        [RECENT_SEASON],
      );
      return rows.map((r) => `${r.check_kind}:${r.fixture_id}`).sort();
    };
    const stamps = async () => {
      const { rows } = await pool.query<{
        checked_at: Date | null;
        recent_checked_at: Date | null;
      }>(
        `SELECT checked_at, recent_checked_at FROM data_quality_check_run
          WHERE check_kind = 'lineup_not_eleven'`,
      );
      return {
        full: rows[0]?.checked_at?.getTime() ?? null,
        recent: rows[0]?.recent_checked_at?.getTime() ?? null,
      };
    };
    const noScore = (name: string) => `finished_without_score:${fixtures[name]}`;
    const pair = () => `duplicate_fixture:${[fixtures.pairIn!, fixtures.pairOut!].sort()[0]}`;
    const far = () => `duplicate_fixture:${[fixtures.farA!, fixtures.farB!].sort()[0]}`;

    beforeAll(async () => {
      // Only this file stamps the swept checks; a run before this one (on a
      // database kept between runs) may have left stamps later than `BASE`.
      await pool.query(`DELETE FROM data_quality_check_run WHERE check_kind = ANY($1::text[])`, [
        [
          'finished_without_score',
          'goals_disagree',
          'live_overrun',
          'lineup_not_eleven',
          'fixture_mapped_twice',
          'duplicate_fixture',
        ],
      ]);
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $2, '2033/34', DATE '2033-08-01', DATE '2034-06-30', false)`,
        [RECENT_SEASON, COMPETITION],
      );
      const f = (name: string, home: string, away: string, kickoff: string, status: string) =>
        fixture(`recent_${name}`, home, away, kickoff, status, RECENT_SEASON).then((id) => {
          fixtures[name] = id;
          return id;
        });
      // Finished with no score: five days back (outside) and one day back (inside).
      await f('old', LIVERPOOL, UNITED, daysAgo(5), 'finished');
      await f('fresh', UNITED, LIVERPOOL, daysAgo(1), 'finished');
      // One match stored twice, one end inside the window and one outside it.
      await f('pairOut', MADRID, PERSEPOLIS, daysAgo(4), 'postponed');
      await f('pairIn', MADRID, PERSEPOLIS, daysAgo(2), 'scheduled');
      // And one wholly outside it.
      await f('farA', PERSEPOLIS, MADRID, daysAgo(10), 'postponed');
      await f('farB', PERSEPOLIS, MADRID, daysAgo(9), 'scheduled');
      // Held live five days after its kick-off: in the window by its status.
      await f('stillLive', LIVERPOOL, MADRID, daysAgo(5), 'live');
      // Twenty days back, re-asked an hour ago: in the window by its re-ask (D-110).
      const reasked = await f('reasked', UNITED, MADRID, daysAgo(20), 'finished');
      await pool.query(
        `INSERT INTO fixture_refetch_request (fixture_id, reason, requested_at, fetched_at, changed)
         VALUES ($1, 'recent sweep test', $2, $3, false)`,
        [reasked, at(-120), at(-60)],
      );
    });

    it('reads the window: live, kicked off recently, re-asked, and either end of a pair', async () => {
      const outcome = await dataQuality.sweepRecent(at(0), RECENT_SEASON);
      expect(outcome.fixtures).toBe(4);
      expect(await open()).toEqual(
        [noScore('fresh'), noScore('reasked'), pair(), `live_overrun:${fixtures.stillLive}`].sort(),
      );
    });

    it('stamps only recent_checked_at, and the watchdog reads it as the sweep', async () => {
      const before = await stamps();
      // A recent sweep alone: a recent run, and no full run at all.
      expect(before).toEqual({ full: null, recent: at(0).getTime() });
      expect((await dataQuality.liveContradictions(at(1), RECENT_SEASON)).sweptAt).toEqual(at(0));
      // A season's sweep stamps checked_at and never recent_checked_at.
      await dataQuality.sweep(at(1), RECENT_SEASON);
      expect(await stamps()).toEqual({ full: at(1).getTime(), recent: at(0).getTime() });
      // And it reads everything in the season, outside the window too.
      expect(await open()).toEqual(
        [
          noScore('old'),
          noScore('fresh'),
          noScore('reasked'),
          pair(),
          far(),
          `live_overrun:${fixtures.stillLive}`,
        ].sort(),
      );
    });

    it('resolves inside its window only; outside waits for the full sweep', async () => {
      for (const name of ['old', 'fresh']) {
        await pool.query(
          `INSERT INTO fixture_score (fixture_id, kind, home, away) VALUES ($1, 'full_time', 1, 1)`,
          [fixtures[name]],
        );
      }
      await dataQuality.sweepRecent(at(2), RECENT_SEASON);
      const afterRecent = await open();
      expect(afterRecent).not.toContain(noScore('fresh'));
      // Fixed, but outside the window: still open, never resolved by a guess.
      expect(afterRecent).toContain(noScore('old'));
      expect(afterRecent).toContain(far());
      expect(afterRecent).toContain(pair());

      // The pair's outside end cancelled: the pair is read from its inside end and resolves.
      await pool.query(`UPDATE fixture SET status = 'cancelled' WHERE id = $1`, [fixtures.pairOut]);
      await dataQuality.sweepRecent(at(3), RECENT_SEASON);
      expect(await open()).not.toContain(pair());
      expect(await open()).toContain(far());

      await dataQuality.sweep(at(4), RECENT_SEASON);
      const afterFull = await open();
      expect(afterFull).not.toContain(noScore('old'));
      expect(afterFull).toContain(far());
    });
  });
});
