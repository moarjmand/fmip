import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  AdminAlertsReport,
  NotificationSettings,
  NotificationsResponse,
  WatchdogReport,
} from '@fmip/contracts';
import { QueueEvents } from 'bullmq';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import {
  DEFAULT_IDENTITY_OPTIONS,
  IDENTITY_OPTIONS,
  IdentityService,
} from '../identity/identity.service';
import { ForecastService } from '../forecast/forecast.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AdminAlertsService, alertDedupeKey } from './admin-alerts.service';
import { PostgresAlertCursor } from './internal/alert-cursor';
import {
  LiveProbes,
  WATCHED_QUEUES,
  WATCHDOG_PROBES,
  type WatchdogProbes,
} from './internal/probes';
import { DELIVERY_RECENT_KEPT, type LiveMatchSeen } from './internal/conditions';
import { WatchdogStore } from './internal/watchdog-store';
import type { Observations } from './internal/readings';
import { WatchdogSchedulerService } from './watchdog-scheduler.service';
import { WatchdogModule } from './watchdog.module';
import { WatchdogService } from './watchdog.service';

// The watchdog against the real schema: the endpoint is the administrator's,
// a tick writes each condition's state, and a transition -- not a tick -- is
// an event. The second half runs the ticks through BullMQ, as production does.
const DATABASE_URL = process.env.DATABASE_URL;
const REDIS_URL = process.env.REDIS_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);

function cookieValue(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return /^fmip_session=([^;]*)/.exec(header ?? '')?.[1] ?? '';
}

/** A match in play (minute 63) unchanged for `minutes`. */
const inPlay = (now: Date, minutes: number): LiveMatchSeen => ({
  fixtureId: `in-play-${String(minutes)}`,
  status: 'live',
  minute: 63,
  changedAt: new Date(now.getTime() - minutes * 60_000),
  liveAnsweredAt: new Date(now.getTime() - 30_000),
});

/** Observations a test sets; the probes answer whatever is current. */
let seen: Observations;
const quiet = (now: Date): Observations => ({
  ingest: [
    {
      job: 'live',
      provider: 'api_football',
      reason: null,
      lastCompletedAt: new Date(now.getTime() - 30_000),
      lastStartedAt: new Date(now.getTime() - 30_000),
    },
  ],
  live: [],
  budget: { requestsToday: 10, budget: 100 },
  queues: [{ queue: 'ingestion', failedLastHour: 0 }],
  model: { configured: false },
  delivery: { email: { configured: false }, push: { configured: false } },
  dataQuality: { open: 0, sweptAt: new Date(now.getTime() - 60_000) },
  backups: {
    backup: { lastSucceededAt: null, newest: null },
    drill: { lastSucceededAt: null, newest: null },
  },
});
const probes: WatchdogProbes = { observe: () => Promise.resolve(seen) };

async function clearWatchdog(pool: Pool): Promise<void> {
  await pool.query('DELETE FROM watchdog_condition');
  await withTriggersOff(pool, async (client) => {
    await client.query('DELETE FROM watchdog_event');
  });
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the watchdog', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let watchdog: WatchdogService;
  let admin = '';
  let member = '';
  let adminId = '';
  let memberId = '';

  const get = (cookie?: string) =>
    app.inject({
      method: 'GET',
      url: '/admin/health/watchdog',
      headers: cookie === undefined ? {} : { cookie: `fmip_session=${cookie}` },
    });

  async function register(username: string): Promise<{ id: string; cookie: string }> {
    const registered = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username,
        display_name: 'Watchdog Tester',
        email: `${username}@example.test`,
        password: 'correct horse battery staple',
        country_id: ENGLAND,
        preferred_language: 'en',
        timezone: 'Europe/London',
        accept_rules: true,
      },
    });
    const id = (registered.json() as { user: { id: string } }).user.id;
    return { id, cookie: cookieValue(registered.headers['set-cookie']) };
  }

  beforeAll(async () => {
    process.env.MODEL_SERVICE_URL ??= 'off';
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, WatchdogModule],
    })
      .overrideProvider(IDENTITY_OPTIONS)
      .useValue({
        ...DEFAULT_IDENTITY_OPTIONS,
        sessionSecret: 'test-secret-'.repeat(4),
        webBaseUrl: 'http://web.test',
        cookieSecure: false,
      })
      .overrideProvider(WATCHDOG_PROBES)
      .useValue(probes)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    watchdog = app.get(WatchdogService);
    // The alerts go to every administrator in the database, and in CI that
    // includes the ones other suites create and delete while this one runs:
    // a notification for an account deleted mid-delivery fails its foreign
    // key, the delivery stops at that event (as it should), and this suite's
    // counts are off by the other suite's timing. The real query still runs;
    // its answer is narrowed to this suite's administrator.
    const identity = app.get(IdentityService);
    const holdersOf = identity.holdersOf.bind(identity);
    vi.spyOn(identity, 'holdersOf').mockImplementation(async (role) =>
      (await holdersOf(role)).filter((id) => id === adminId),
    );
    pool = new Pool({ connectionString: DATABASE_URL });
    await clearWatchdog(pool);
    const a = await register(`wd_${RUN}a`);
    const m = await register(`wd_${RUN}m`);
    admin = a.cookie;
    member = m.cookie;
    adminId = a.id;
    memberId = m.id;
    await pool.query(
      `INSERT INTO user_role (user_id, role, granted_by, reason) VALUES ($1, 'admin', $1, 'watchdog test')`,
      [a.id],
    );
  });

  afterAll(async () => {
    await clearWatchdog(pool);
    await pool.query(`DELETE FROM user_account WHERE username LIKE $1`, [`wd_${RUN}%`]);
    await pool.end();
    await app.close();
  });

  it('is closed to guests and to members without the admin role', async () => {
    expect((await get()).statusCode).toBe(401);
    expect((await get(member)).statusCode).toBe(403);
  });

  it('says it has never run before the first tick, rather than listing nothing as fine', async () => {
    const report = (await get(admin)).json() as WatchdogReport;
    expect(report).toMatchObject({ checked_at: null, freshness: 'never_run', conditions: [] });
  });

  it('a tick states every condition with its threshold, and a bad first reading is raised once', async () => {
    const now = new Date();
    seen = {
      ...quiet(now),
      live: [inPlay(now, 45), inPlay(now, 2)],
    };
    const first = await watchdog.tick(now);
    expect(first?.events.map((e) => [e.condition, e.kind])).toEqual([['live_feed', 'raised']]);
    // The same state a minute later is not news.
    const second = await watchdog.tick(new Date(now.getTime() + 60_000));
    expect(second?.events).toEqual([]);

    const report = (await get(admin)).json() as WatchdogReport;
    expect(report.freshness).toBe('current');
    const live = report.conditions.find((c) => c.key === 'live_feed');
    const raised = report.events.find((e) => e.kind === 'raised');
    expect(live).toMatchObject({
      level: 'failing',
      since: now.toISOString(),
      threshold: { unit: 'seconds', degraded: 1200, failing: 2400 },
      incident: raised?.id,
    });
    expect(raised).toMatchObject({
      alert: true,
      incident: raised?.id,
      from: 'unknown',
      to: 'failing',
    });
    expect(report.conditions.find((c) => c.key === 'model_service')).toMatchObject({
      level: 'unknown',
      note: 'no model service is configured for this deployment',
    });
    expect(report.conditions.find((c) => c.key === 'backup')?.level).toBe('unknown');
    expect(report.events).toHaveLength(1);
  });

  it('the real probes read the schema: every statement they run is valid SQL', async () => {
    const observed = await app.get(LiveProbes).observe(new Date());
    expect(Array.isArray(observed.live)).toBe(true);
    expect(observed.delivery).not.toHaveProperty('unreadable');
    expect(observed.ingest).not.toHaveProperty('unreadable');
    expect(observed.dataQuality).not.toHaveProperty('unreadable');
    expect(observed.backups).not.toHaveProperty('unreadable');
    expect(observed.queues.map((q) => q.queue)).toEqual(WATCHED_QUEUES);
    // T-1997: the paid provider is not the test profile's source; the three new reads are SQL.
    expect(observed.apiFootball).toEqual({ configured: false });
    expect(observed.forecastGap).not.toHaveProperty('unreadable');
    expect(observed.moderation).not.toHaveProperty('unreadable');
    if ('unreadable' in observed.backups) throw new Error(observed.backups.unreadable);
    expect(observed.backups.size).not.toBeUndefined();
  });

  it('the delivery probe counts sign-up, verification and reset mail beside notifications (T-1967)', async () => {
    // A window of its own, a year ahead, so no other suite's delivery is counted.
    const base = Date.now() + 365 * 24 * 3600_000;
    const minute = (n: number) => new Date(base + n * 60_000);
    const outcomes = ['failed', 'failed', 'sent', 'failed', 'skipped', 'absent'] as const;
    try {
      for (const [i, outcome] of outcomes.entries()) {
        await pool.query(
          `INSERT INTO email_token (user_id, kind, token_hash, expires_at, mail_outcome, mailed_at)
           VALUES ($1, $2, $3, now() + interval '1 day', $4, $5)`,
          [
            memberId,
            i % 2 === 0 ? 'verify_email' : 'reset_password',
            `wd-${RUN}-${String(i)}`,
            outcome,
            minute(i),
          ],
        );
      }
      const seen = await app
        .get(WatchdogStore)
        .deliveryOutcomes(minute(-30), minute(-24 * 60), DELIVERY_RECENT_KEPT);
      // Newest first; a mail no channel carried is not an attempt, and one the
      // provider refused for its recipient alone is not the channel's failure.
      expect(seen.email).toEqual({
        sent: 1,
        failed: 3,
        recent: ['failed', 'sent', 'failed', 'failed'],
        accountMailFailing: true,
      });
      expect(seen.push).toEqual({ sent: 0, failed: 0, recent: [] });
      expect(
        (await app.get(WatchdogStore).deliveryOutcomes(minute(30), minute(-24 * 60), 2)).email,
      ).toEqual({ sent: 0, failed: 0, recent: ['failed', 'sent'], accountMailFailing: true });
    } finally {
      // Dated a year ahead they would be the newest for any suite reading the real probe.
      await pool.query(`DELETE FROM email_token WHERE token_hash LIKE $1`, [`wd-${RUN}-%`]);
    }
  });

  it('a raised event cannot be rewritten', async () => {
    await expect(pool.query(`UPDATE watchdog_event SET note = 'x'`)).rejects.toThrow(/immutable/);
  });

  describe.skipIf(REDIS_URL === undefined || REDIS_URL === '')('through the queue', () => {
    const queueName = `watchdog-test-${RUN}`;
    let events: QueueEvents;

    beforeAll(async () => {
      events = new QueueEvents(queueName, { connection: { url: REDIS_URL } });
      await events.waitUntilReady();
    });

    afterAll(async () => {
      await events.close();
    });

    it('ticks from the queue: a recovery closes the incident, and the alerts are one pair', async () => {
      const queue = await app
        .get(WatchdogSchedulerService)
        .start(REDIS_URL as string, { queueName, schedule: false });
      const tickOnce = async (): Promise<void> => {
        const job = await queue.add('watch', {});
        await job.waitUntilFinished(events, 20_000);
      };

      const [before] = await watchdog.alertsAfter(0);
      // Still failing: no event.
      await tickOnce();
      // Recovered.
      seen = quiet(new Date());
      await tickOnce();
      // And quiet again: no event.
      await tickOnce();

      const alerts = await watchdog.alertsAfter(0);
      expect(alerts.map((a) => [a.condition, a.kind])).toEqual([
        ['live_feed', 'raised'],
        ['live_feed', 'recovered'],
      ]);
      expect(alerts[1]?.incident).toBe(before?.id);
      expect(await watchdog.alertsAfter(alerts[1]?.id ?? 0)).toEqual([]);

      const report = (await get(admin)).json() as WatchdogReport;
      expect(report.conditions.find((c) => c.key === 'live_feed')).toMatchObject({
        level: 'ok',
        incident: null,
      });
      // The worker delivered both alerts to the administrator (T-802).
      const delivered = await pool.query<{ subject_id: string }>(
        `SELECT subject_id FROM notification WHERE user_id = $1 AND kind = 'system_alert'`,
        [adminId],
      );
      expect(delivered.rows.map((r) => Number(r.subject_id)).sort((x, y) => x - y)).toEqual(
        expect.arrayContaining(alerts.map((a) => a.id)),
      );
      await queue.obliterate({ force: true });
    }, 60_000);
  });

  describe('alerts to administrators (T-802)', () => {
    const alertsOf = (userId: string) =>
      pool
        .query<{ subject_id: string; n: string }>(
          `SELECT subject_id, count(*)::text AS n FROM notification
            WHERE user_id = $1 AND kind = 'system_alert' GROUP BY subject_id`,
          [userId],
        )
        .then(({ rows }) => new Map(rows.map((r) => [Number(r.subject_id), Number(r.n)])));

    /** A clock that only moves forward, ahead of the ticks above. */
    let clock = Date.now() + 10 * 60_000;
    const later = (): Date => {
      clock += 60_000;
      return new Date(clock);
    };

    /** One incident: a raised and a recovered event, written by real ticks. */
    async function incident(): Promise<number[]> {
      // Quiet first, whatever the tests above left open.
      let now = later();
      seen = quiet(now);
      await watchdog.tick(now);
      now = later();
      seen = {
        ...quiet(now),
        live: [inPlay(now, 50)],
      };
      const raised = await watchdog.tick(now);
      now = later();
      seen = quiet(now);
      const recovered = await watchdog.tick(now);
      return [...(raised?.events ?? []), ...(recovered?.events ?? [])]
        .filter((e) => e.alert)
        .map((e) => e.id);
    }

    it('the alerts report is closed to guests and members', async () => {
      const at = (cookie?: string) =>
        app.inject({
          method: 'GET',
          url: '/admin/health/alerts',
          headers: cookie === undefined ? {} : { cookie: `fmip_session=${cookie}` },
        });
      expect((await at()).statusCode).toBe(401);
      expect((await at(member)).statusCode).toBe(403);
      expect((await at(admin)).statusCode).toBe(200);
    });

    it('concurrent deliveries write each alert once for every administrator', async () => {
      const ids = await incident();
      expect(ids).toHaveLength(2);
      const alerts = app.get(AdminAlertsService);
      const runs = await Promise.all([alerts.deliver(), alerts.deliver(), alerts.deliver()]);
      // Whoever ran, the two events were delivered once between them.
      expect(runs.reduce((sum, run) => sum + (run?.delivered ?? 0), 0)).toBe(2);
      const got = await alertsOf(adminId);
      for (const id of ids) expect(got.get(id)).toBe(1);
      // A member without the role is told nothing.
      expect((await alertsOf(memberId)).size).toBe(0);
      // Again: nothing new.
      expect((await alerts.deliver())?.delivered).toBe(0);
    });

    it('a second delivery holding the lock skips rather than reading the same cursor', async () => {
      const cursor = app.get(PostgresAlertCursor);
      let release: () => void = () => undefined;
      const held = cursor.withCursor(
        () =>
          new Promise<string>((resolve) => {
            release = () => resolve('first');
          }),
      );
      // Give the first transaction time to take the lock.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(await cursor.withCursor(() => Promise.resolve('second'))).toBeNull();
      release();
      expect(await held).toBe('first');
    });

    it('a delivery interrupted before its commit is repeated without a second notification', async () => {
      const ids = await incident();
      // As if a run wrote the first alert and died before moving the cursor.
      await app.get(NotificationsService).emit({
        userId: adminId,
        kind: 'system_alert',
        subjectType: 'watchdog_event',
        subjectId: String(ids[0]),
        dedupeKey: alertDedupeKey(ids[0] ?? 0),
      });
      await app.get(AdminAlertsService).deliver();
      const got = await alertsOf(adminId);
      for (const id of ids) expect(got.get(id)).toBe(1);
    });

    it('ignores quiet hours, says what changed, and opens the System page', async () => {
      await pool.query(
        `INSERT INTO quiet_hours (user_id, starts_at, ends_at)
         SELECT $1, ((now() AT TIME ZONE 'Europe/London') - interval '1 hour')::time,
                    ((now() AT TIME ZONE 'Europe/London') + interval '1 hour')::time
         ON CONFLICT (user_id) DO UPDATE SET starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at`,
        [adminId],
      );
      const [raised] = await incident();
      await app.get(AdminAlertsService).deliver();
      const inbox = await app.inject({
        method: 'GET',
        url: '/me/notifications',
        headers: { cookie: `fmip_session=${admin}` },
      });
      const found = (inbox.json() as NotificationsResponse).notifications.find(
        (n) => n.kind === 'system_alert' && n.subject_id === String(raised),
      );
      expect(found).toMatchObject({
        subject_type: 'watchdog_event',
        held_reason: null,
        headline: expect.stringMatching(/^System alert: live_feed is failing/) as string,
      });
      await pool.query(`DELETE FROM quiet_hours WHERE user_id = $1`, [adminId]);
    });

    it('the kind is in an administrator’s settings and nobody else’s', async () => {
      const kinds = async (cookie: string) =>
        (
          (
            await app.inject({
              method: 'GET',
              url: '/me/notification-settings',
              headers: { cookie: `fmip_session=${cookie}` },
            })
          ).json() as NotificationSettings
        ).preferences.map((p) => p.kind);
      expect(await kinds(admin)).toContain('system_alert');
      expect(await kinds(member)).not.toContain('system_alert');
    });

    it('the report says the inbox is the only channel, and never counts a send that was not', async () => {
      const report = (
        await app.inject({
          method: 'GET',
          url: '/admin/health/alerts',
          headers: { cookie: `fmip_session=${admin}` },
        })
      ).json() as AdminAlertsReport;
      expect(report.channels).toEqual({ push: 'absent', email: 'absent', in_product_only: true });
      expect(report.administrators).toBe(1);
      expect(report.pending).toBe(0);
      expect(report.alerts.length).toBeGreaterThanOrEqual(2);
      const newest = report.alerts[0];
      expect(newest?.inbox).toBeGreaterThanOrEqual(1);
      // With no channel nothing is claimed, so nothing is sent: it is pending in the inbox only.
      expect(newest?.push.sent).toBe(0);
      expect(newest?.email.sent).toBe(0);
      expect(report.cursor.last_event_id).toBe(newest?.event.id);
      expect(report.cursor.advanced_at).not.toBeNull();
    });
  });

  it('reads the errors that come back, the tables behind and the rounds with no stage (T-2515)', async () => {
    // In a transaction nobody else sees: other specs look for the newest run.
    const client = await pool.connect();
    const store = new WatchdogStore(client as unknown as Pool);
    // Ahead of now, so these are the newest runs whatever else the database holds.
    const ahead = (minutes: number): Date => new Date(Date.now() + minutes * 60_000);
    const run = async (
      job: string,
      minutes: number,
      error: string | null,
      { scope = null, seen = 20 }: { scope?: string | null; seen?: number } = {},
    ): Promise<void> => {
      await client.query(
        `INSERT INTO ingest_run (provider, job, status, started_at, finished_at, error, scope, items_seen)
         VALUES ('highlightly', $1, $2, $3, $3, $4, $5, $6)`,
        [job, error === null ? 'succeeded' : 'partial', ahead(minutes), error, scope, seen],
      );
    };
    try {
      await client.query('BEGIN');
      for (let i = 1; i <= 12; i += 1) {
        // One club stays behind; the other catches up in the last run.
        const other = i < 12 ? '; T2515 Town: provider 5 played, we hold no table row' : '';
        await run('standings', i, `T2515 United: provider ${String(i)} played, we have 0${other}`);
      }
      // A past season's table, and a run the provider gave no table: neither is an agreement.
      await run('standings', 6.5, null, { scope: 'past:t2515' });
      await run('standings', 7.5, 'T2515 League: no standings supplied', { seen: 0 });
      await run('live', 1, '1 provider ids have no mapping and are queued for review');
      await run('live', 2, `1234: shape: t2515 ${randomUUID()}; quota: requests: the day is over`);
      await run('live', 3, '5678: shape: t2515 20; budget: 70% of the day is used');
      await run('live', 4, `99: shape: t2515 ${randomUUID()}; quota: rateLimit: t2515 a minute`);

      const errors = await store.ingestErrors(new Date());
      expect(errors.filter((e) => e.kind.includes('t#'))).toEqual([
        {
          job: 'live',
          kind: '#: shape: t# #',
          sample: expect.stringMatching(/shape: t2515/),
          runs: 3,
        },
        // The ceiling of a minute is no other condition's.
        {
          job: 'live',
          kind: 'quota: rateLimit: t# a minute',
          sample: 'quota: rateLimit: t2515 a minute',
          runs: 1,
        },
      ]);
      expect(errors.some((e) => /no mapping|requests|budget|played/.test(e.kind))).toBe(false);
      expect((await store.tablesBehind()).clubs).toEqual(['T2515 United']);

      const competition = randomUUID();
      const season = randomUUID();
      await client.query(
        `INSERT INTO competition (id, name, kind, scope, gender)
         VALUES ($1, 'T2515 Cup', 'cup', 'continental', 'men')`,
        [competition],
      );
      await client.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $2, '2099', '2099-01-01', '2099-12-31', true)`,
        [season, competition],
      );
      const from = new Date('2099-03-01T00:00:00Z');
      const until = new Date('2099-03-08T00:00:00Z');
      await client.query(
        `INSERT INTO fixture (season_id, kickoff_at, status, round) VALUES
           ($1, '2099-03-02T18:00:00Z', 'scheduled', 'Final'),
           ($1, '2099-03-09T18:00:00Z', 'scheduled', 'Replay')`,
        [season],
      );
      // A cup with no stage at all goes by the round's own name.
      expect(await store.stageGap(from, until)).toEqual({ matches: 0, rounds: [] });
      await client.query(
        `INSERT INTO stage (season_id, name, kind, sort_order) VALUES ($1, 'Semi-finals', 'knockout', 1)`,
        [season],
      );
      expect(await store.stageGap(from, until)).toEqual({
        matches: 1,
        rounds: ['T2515 Cup: Final'],
      });
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }, 20_000);

  it('reads what the backup scripts recorded in backup_run (T-805)', async () => {
    // Stamped ahead of now, so they are the newest rows whatever else a shared
    // database holds (a developer's own backup runs, say).
    const base = Date.now();
    const ahead = (hours: number): Date => new Date(base + hours * 3600_000);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO backup_run (kind, started_at, finished_at, ok, subject, detail) VALUES
         ('backup', $1, $1, true, 'fmip-a.dump', 'local only'),
         ('backup', $2, $2, false, 'fmip-b.dump', 'backup.sh stopped with status 1 during: pg_dump'),
         ('restore_drill', $1, $1, true, 'fmip-a.dump', 'offsite; 1 migrations'),
         ('restore_drill', $2, $2, false, 'fmip-b.dump', 'offsite; row counts differ from the manifest'),
         ('person_adoption', $1, $1, true, NULL, 'skipped: the detail backlog is unfinished'),
         ('training_aliases', $1, $1, true, NULL, 'Every division agrees in full.'),
         ('training_aliases', $2, $2, false, NULL, '--alias-training exited 1: G1 "X"')
       RETURNING id`,
      [ahead(1), ahead(2)],
    );
    try {
      const observed = await app.get(LiveProbes).observe(new Date());
      if ('unreadable' in observed.backups) throw new Error(observed.backups.unreadable);
      expect(observed.backups.backup.lastSucceededAt?.getTime()).toBe(ahead(1).getTime());
      expect(observed.backups.backup.newest).toMatchObject({
        ok: false,
        detail: expect.stringMatching(/pg_dump/) as string,
      });
      expect(observed.backups.drill.lastSucceededAt?.getTime()).toBe(ahead(1).getTime());
      expect(observed.backups.drill.newest?.ok).toBe(false);
      // The host's data jobs share the table (T-2123, D-517).
      expect(observed.backups.adoption?.newest).toMatchObject({ ok: true });
      expect(observed.backups.aliases?.lastSucceededAt?.getTime()).toBe(ahead(1).getTime());
      expect(observed.backups.aliases?.newest?.ok).toBe(false);
      // The WAL archiver is read from Postgres itself (T-845): the development
      // and test database does not archive, so it leaves `backup` to the dump.
      expect(observed.backups.wal).toMatchObject({ on: false });

      seen = { ...quiet(new Date()), backups: observed.backups };
      await clearWatchdog(pool);
      await watchdog.tick(new Date());
      const report = await watchdog.report(new Date());
      // The newest backup failed: degraded at once. The newest drill failed: failing.
      expect(report.conditions.find((c) => c.key === 'backup')).toMatchObject({
        level: 'degraded',
      });
      expect(report.conditions.find((c) => c.key === 'restore_drill')).toMatchObject({
        level: 'failing',
        threshold: { unit: 'seconds', degraded: 35 * 86400, failing: 70 * 86400 },
      });
      expect(report.conditions.find((c) => c.key === 'person_adoption')).toMatchObject({
        level: 'ok',
      });
      expect(report.conditions.find((c) => c.key === 'training_aliases')).toMatchObject({
        level: 'degraded',
        threshold: { unit: 'seconds', degraded: 8 * 86400, failing: 15 * 86400 },
      });
      expect(report.events.find((e) => e.condition === 'restore_drill')).toMatchObject({
        kind: 'raised',
        alert: true,
      });
    } finally {
      await pool.query('DELETE FROM backup_run WHERE id = ANY($1::bigint[])', [
        rows.map((r) => r.id),
      ]);
      await clearWatchdog(pool);
    }
  }, 20_000);

  it('tells a data job skipped for a rollout from one that did its work (T-2507, T-2520)', async () => {
    const base = Date.now() + 6 * 3600_000;
    const ahead = (hours: number): Date => new Date(base + hours * 3600_000);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO backup_run (kind, started_at, finished_at, ok, detail) VALUES
         ('practice', $1, $1, true, '120 rows written'),
         ('practice', $2, $2, false, 'practice.sh coming exited 1'),
         ('practice', $3, $3, true, 'skipped: a rollout holds its lock'),
         ('training_aliases', $1, $1, true, 'Every division agrees in full.'),
         ('training_aliases', $2, $2, true, 'skipped: a rollout holds its lock'),
         ('person_adoption', $1, $1, true, 'skipped: a rollout holds its lock'),
         ('person_adoption', $2, $2, true, 'skipped: no API-Football person or ground is waiting')
       RETURNING id`,
      [ahead(1), ahead(2), ahead(3)],
    );
    try {
      const seen = await app.get(WatchdogStore).backupRuns();
      const rollout = 'skipped: a rollout holds its lock';
      expect(seen.aliases).toEqual({
        lastSucceededAt: ahead(1),
        newest: { at: ahead(1), ok: true, detail: 'Every division agrees in full.' },
        skipped: { at: ahead(2), detail: rollout },
      });
      // Nothing to adopt is the job's own answer, and a run like any other.
      expect(seen.adoption).toMatchObject({
        lastSucceededAt: ahead(2),
        newest: { at: ahead(2), ok: true },
        skipped: { at: ahead(1), detail: rollout },
      });
      expect(seen.practice).toEqual({
        lastSucceededAt: ahead(1),
        newest: { at: ahead(2), ok: false, detail: 'practice.sh coming exited 1' },
        skipped: { at: ahead(3), detail: 'skipped: a rollout holds its lock' },
      });
    } finally {
      await pool.query('DELETE FROM backup_run WHERE id = ANY($1::bigint[])', [
        rows.map((r) => r.id),
      ]);
    }
  });

  it('a retired Club Elo closes its incident, then leaves the report (T-947, D-162)', async () => {
    await clearWatchdog(pool);
    const now = new Date();
    const at = (seconds: number) => new Date(now.getTime() + seconds * 1000);
    const elo = (retired: boolean): Observations['elo'] => ({
      source: {
        refresh: !retired,
        retired,
        state: 'recorded',
        last_succeeded_day: '2026-09-24',
        last_error: null,
        last_error_at: null,
        unanswered_since: new Date(now.getTime() - 20 * 24 * 3600_000).toISOString(),
        detail: null,
      },
    });
    const kinds = (outcome: Awaited<ReturnType<WatchdogService['tick']>>) =>
      outcome?.events.filter((e) => e.condition === 'elo_source').map((e) => e.kind);

    seen = { ...quiet(now), elo: elo(false) };
    expect(kinds(await watchdog.tick(at(1)))).toEqual(['raised']);

    seen = { ...quiet(now), elo: elo(true) };
    expect(kinds(await watchdog.tick(at(2)))).toEqual(['recovered']);
    let report = (await get(admin)).json() as WatchdogReport;
    expect(report.conditions.find((c) => c.key === 'elo_source')).toMatchObject({
      level: 'ok',
      incident: null,
    });

    expect(kinds(await watchdog.tick(at(3)))).toEqual([]);
    report = (await get(admin)).json() as WatchdogReport;
    expect(report.conditions.map((c) => c.key)).not.toContain('elo_source');
    // The record of what happened stays.
    expect(report.events.filter((e) => e.condition === 'elo_source').map((e) => e.kind)).toEqual([
      'recovered',
      'raised',
    ]);
    await clearWatchdog(pool);
  });

  it('reads the remote size the backup recorded, the newest one, never a drill’s (T-1997)', async () => {
    const base = Date.now() + 3 * 3600_000;
    const ahead = (hours: number): Date => new Date(base + hours * 3600_000);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO backup_run (kind, started_at, finished_at, ok, subject, detail, remote_bytes) VALUES
         ('backup', $1, $1, true, 'fmip-c.dump', 'remote 7000000000 bytes', 7000000000),
         ('backup', $2, $2, true, 'fmip-d.dump', 'remote 8600000000 bytes', 8600000000),
         ('backup', $3, $3, false, 'fmip-e.dump', 'backup.sh stopped with status 1 during: media copy', NULL),
         ('restore_drill', $3, $3, true, 'fmip-d.dump', 'offsite', NULL)
       RETURNING id`,
      [ahead(1), ahead(2), ahead(3)],
    );
    try {
      expect(await app.get(WatchdogStore).backupRemoteSize()).toEqual({
        bytes: 8_600_000_000,
        at: ahead(2),
      });
      await expect(
        pool.query(
          `INSERT INTO backup_run (kind, started_at, finished_at, ok, remote_bytes)
           VALUES ('restore_drill', now(), now(), true, 1)`,
        ),
      ).rejects.toThrow(/backup_run_remote_bytes_check/);
    } finally {
      await pool.query('DELETE FROM backup_run WHERE id = ANY($1::bigint[])', [
        rows.map((r) => r.id),
      ]);
    }
  });

  it('counts covered matches ahead without a forecast the model made, as the model is asked (T-1997)', async () => {
    // A year ahead, so no other suite's fixture falls in its window.
    const base = Date.now() + 400 * 24 * 3600_000;
    const at = (hours: number): Date => new Date(base + hours * 3600_000);
    const id = () => randomUUID();
    const [league, cup, national, plain] = [id(), id(), id(), id()];
    const seasons = [id(), id(), id(), id()];
    const [home, away] = [id(), id()];
    const model = `watchdog-t${RUN}@0.0.1`.replace(/[^a-z0-9@.-]/g, '');
    const fixtures: string[] = [];
    async function match(
      competition: number,
      hours: number,
      options: {
        status?: string;
        createdAt?: Date;
        updatedAt?: Date;
        sides?: 1 | 2;
        reason?: string | null;
      } = {},
    ): Promise<string> {
      const fixture = id();
      fixtures.push(fixture);
      const created = options.createdAt ?? new Date();
      await pool.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          fixture,
          seasons[competition],
          at(hours),
          options.status ?? 'scheduled',
          created,
          options.updatedAt ?? created,
        ],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home')`,
        [fixture, home],
      );
      if (options.sides !== 1) {
        await pool.query(
          `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'away')`,
          [fixture, away],
        );
      }
      if (options.reason !== undefined && options.reason !== null) {
        await pool.query(
          `WITH m AS (SELECT id FROM model_version WHERE model_id = $3),
                s AS (INSERT INTO input_snapshot (fixture_id, model_version_id, kind, request)
                      SELECT $1, m.id, 'early', '{}'::jsonb FROM m RETURNING id, model_version_id)
           INSERT INTO forecast (fixture_id, input_snapshot_id, model_version_id, version_number,
                                 computed_at, status, unavailable_reason, role)
           SELECT $1, s.id, s.model_version_id, 1, now(), 'unavailable', $2, 'published' FROM s`,
          [fixture, options.reason, model],
        );
      }
      return fixture;
    }
    try {
      await pool.query(
        `INSERT INTO competition (id, country_id, name, kind, scope, gender, football_data_division) VALUES
           ($1, $5, 'Gap Test League', 'league', 'domestic', 'men', 'Z9'),
           ($2, NULL, 'Gap Test Cup', 'cup', 'continental', 'men', NULL),
           ($3, NULL, 'Gap Test Nations', 'cup', 'international', 'men', NULL),
           ($4, $5, 'Gap Test Unmapped', 'league', 'domestic', 'men', NULL)`,
        [league, cup, national, plain, ENGLAND],
      );
      for (const [i, competition] of [league, cup, national, plain].entries()) {
        await pool.query(
          `INSERT INTO season (id, competition_id, label, start_date, end_date)
           VALUES ($1, $2, '2027/28', '2027-07-01', '2028-06-30')`,
          [seasons[i], competition],
        );
      }
      await pool.query(
        `INSERT INTO team (id, name, kind, gender) VALUES ($1, 'Gap Home', 'club', 'men'), ($2, 'Gap Away', 'club', 'men')`,
        [home, away],
      );
      await pool.query(`INSERT INTO model_version (model_id) VALUES ($1) ON CONFLICT DO NOTHING`, [
        model,
      ]);

      await match(0, 2); // no forecast at all: a gap
      await match(0, 3, { reason: 'no_history' }); // the model's own answer: not a gap
      await match(0, 4, { reason: 'model_unreachable' }); // ours, never asked again: a gap
      await match(1, 5); // a cup between leagues is put to the model: a gap
      await match(2, 6); // national teams: not covered
      await match(3, 7); // no division: not covered
      await match(0, 8, { status: 'postponed' });
      await match(0, 9, { sides: 1 }); // a side not known yet: the model cannot be asked
      await match(0, 10, { createdAt: at(-0.1) }); // stored six minutes ago: the tick has not had its turn
      // Rescheduled into the window six minutes ago (stored long before): not yet either.
      await match(0, 11, { createdAt: at(-30 * 24), updatedAt: at(-0.1) });
      await match(0, 60); // beyond 48 hours, inside the early window
      await match(0, 24 * 8); // beyond the early window

      const gap = await app
        .get(WatchdogStore)
        .forecastGap(at(0), at(48), at(7 * 24 - 0.5), at(-0.5));
      // One of the three is an outage's leftover: only our side's `model_unreachable`.
      expect(gap).toEqual({ gap: 3, firstKickoff: at(2), unreachable: 1, later: 1 });

      seen = { ...quiet(at(0)), model: { configured: true, ok: true }, forecastGap: gap };
      await clearWatchdog(pool);
      await watchdog.tick(at(0));
      const report = await watchdog.report(at(0));
      expect(report.conditions.find((c) => c.key === 'forecast_gap')).toMatchObject({
        level: 'failing',
        observed: 3,
        threshold: { unit: 'count', degraded: 1, failing: 3 },
      });
    } finally {
      await withTriggersOff(pool, async (client) => {
        await client.query(`DELETE FROM forecast WHERE fixture_id = ANY($1::uuid[])`, [fixtures]);
        await client.query(`DELETE FROM input_snapshot WHERE fixture_id = ANY($1::uuid[])`, [
          fixtures,
        ]);
        await client.query(`DELETE FROM model_version WHERE model_id = $1`, [model]);
      });
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
      await pool.query(`DELETE FROM season WHERE id = ANY($1::uuid[])`, [seasons]);
      await pool.query(`DELETE FROM competition WHERE id = ANY($1::uuid[])`, [
        [league, cup, national, plain],
      ]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[home, away]]);
      await clearWatchdog(pool);
    }
  }, 30_000);

  it('counts exactly the matches the forecast boundary puts to the model (T-1997)', async () => {
    // The watchdog writes "covered" out in its own SQL; this ties it to
    // `ForecastService.compute`, which asks the model only what
    // `fixtureForModel` covers and records `competition_not_mapped` (or
    // nothing, with a side unknown) for the rest. Each match has its own hour,
    // so the gap is read for one match at a time.
    const base = Date.now() + 420 * 24 * 3600_000;
    const at = (hours: number): Date => new Date(base + hours * 3600_000);
    const shapes: { kind: string; scope: string; division: string | null }[] = [
      { kind: 'league', scope: 'domestic', division: 'Z8' },
      { kind: 'league', scope: 'domestic', division: null },
      { kind: 'cup', scope: 'domestic', division: null },
      { kind: 'super_cup', scope: 'domestic', division: null },
      { kind: 'friendly', scope: 'domestic', division: null },
      { kind: 'league', scope: 'continental', division: null },
      { kind: 'cup', scope: 'continental', division: null },
      { kind: 'qualifying', scope: 'international', division: null },
      { kind: 'cup', scope: 'international', division: null },
    ];
    const competitions = shapes.map(() => randomUUID());
    const seasons = shapes.map(() => randomUUID());
    const [home, away] = [randomUUID(), randomUUID()];
    const fixtures: string[] = [];
    try {
      await pool.query(
        `INSERT INTO team (id, name, kind, gender) VALUES ($1, 'Tie Home', 'club', 'men'), ($2, 'Tie Away', 'club', 'men')`,
        [home, away],
      );
      for (const [i, shape] of shapes.entries()) {
        await pool.query(
          `INSERT INTO competition (id, country_id, name, kind, scope, gender, football_data_division)
           VALUES ($1, $2, $3, $4, $5, 'men', $6)`,
          [
            competitions[i],
            shape.scope === 'domestic' ? ENGLAND : null,
            `Tie Test ${String(i)}`,
            shape.kind,
            shape.scope,
            shape.division,
          ],
        );
        await pool.query(
          `INSERT INTO season (id, competition_id, label, start_date, end_date)
           VALUES ($1, $2, '2027/28', '2027-07-01', '2028-06-30')`,
          [seasons[i], competitions[i]],
        );
      }
      // One match per competition, and one more in the mapped league with a side unknown.
      const plan = [...shapes.map((_, i) => ({ season: i, sides: 2 })), { season: 0, sides: 1 }];
      const old = new Date(base - 30 * 24 * 3600_000);
      for (const [i, one] of plan.entries()) {
        const fixture = randomUUID();
        fixtures.push(fixture);
        await pool.query(
          `INSERT INTO fixture (id, season_id, kickoff_at, status, created_at, updated_at)
           VALUES ($1, $2, $3, 'scheduled', $4, $4)`,
          [fixture, seasons[one.season], at(i + 1), old],
        );
        await pool.query(
          `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home')`,
          [fixture, home],
        );
        if (one.sides === 2) {
          await pool.query(
            `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'away')`,
            [fixture, away],
          );
        }
      }

      const store = app.get(WatchdogStore);
      const counted: boolean[] = [];
      for (const i of fixtures.keys()) {
        const one = await store.forecastGap(at(i + 0.5), at(i + 1.5), at(i + 1.5), at(-1));
        counted.push(one.gap === 1);
      }
      const asked: boolean[] = [];
      for (const fixture of fixtures) {
        await app.get(ForecastService).compute(fixture, 'early');
        const { rows } = await pool.query<{ reason: string | null }>(
          `SELECT unavailable_reason AS reason FROM forecast
            WHERE fixture_id = $1 AND role = 'published'`,
          [fixture],
        );
        asked.push(rows.length > 0 && rows[0]?.reason !== 'competition_not_mapped');
      }
      expect(counted).toEqual(asked);
      // Both answers occur, so the comparison says something.
      expect(asked).toContain(true);
      expect(asked).toContain(false);
    } finally {
      await withTriggersOff(pool, async (client) => {
        await client.query(`DELETE FROM forecast WHERE fixture_id = ANY($1::uuid[])`, [fixtures]);
        await client.query(`DELETE FROM input_snapshot WHERE fixture_id = ANY($1::uuid[])`, [
          fixtures,
        ]);
      });
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
      await pool.query(`DELETE FROM season WHERE id = ANY($1::uuid[])`, [seasons]);
      await pool.query(`DELETE FROM competition WHERE id = ANY($1::uuid[])`, [competitions]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[home, away]]);
    }
  }, 60_000);

  it('a report waiting past twelve hours is raised and reaches the administrator (T-1997)', async () => {
    // Filed in 2001: older than any report another suite files while this runs.
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO report (reporter_id, subject_type, subject_id, reason, created_at) VALUES
         ($1::uuid, 'member', $2::text, 'spam', '2001-01-01T00:00:00Z'),
         ($2::uuid, 'member', $1::text, 'abuse', '2001-01-02T00:00:00Z'),
         -- A kind of report no queue on /admin/moderation shows: not counted.
         ($1::uuid, 'message', $3::text, 'spam', '2000-06-01T00:00:00Z')
       RETURNING id`,
      [memberId, adminId, randomUUID()],
    );
    try {
      const queue = await app.get(WatchdogStore).moderationQueue(new Date('2001-01-01T12:00:00Z'));
      expect(queue.waiting).toBe(1);
      expect(queue.open).toBeGreaterThanOrEqual(2);
      expect(queue.oldestAt?.toISOString()).toBe('2001-01-01T00:00:00.000Z');

      const now = new Date();
      seen = { ...quiet(now), moderation: queue };
      await clearWatchdog(pool);
      const tick = await watchdog.tick(now);
      const raised = tick?.events.find((e) => e.condition === 'moderation_waiting');
      expect(raised).toMatchObject({ kind: 'raised', to: 'failing', alert: true });
      await app.get(AdminAlertsService).deliver();
      const { rows: alerts } = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM notification
          WHERE user_id = $1 AND kind = 'system_alert' AND subject_id = $2`,
        [adminId, String(raised?.id)],
      );
      expect(alerts[0]?.n).toBe('1');
    } finally {
      await pool.query('DELETE FROM report WHERE id = ANY($1::uuid[])', [rows.map((r) => r.id)]);
      await clearWatchdog(pool);
    }
  });
});
