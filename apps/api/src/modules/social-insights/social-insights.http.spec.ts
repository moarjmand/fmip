import { randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test, type TestingModule } from '@nestjs/testing';
import type { SocialInsightsView } from '@fmip/contracts';
import { SOCIAL_LOSS_CAUSES } from '@fmip/contracts/console';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { consoleTokenText } from '../agents-console/internal/console-rules';
import { PostgresConsoleStore } from '../agents-console/internal/console-store';
import { hashToken, newToken } from '../identity/internal/tokens';
import {
  SOCIAL_INSIGHTS_SOURCE,
  type SocialInsightsSource,
  type SocialPostReading,
  type SocialReadings,
  type SocialReadingsQuery,
} from '../social-publishing/social-insights-source.port';
import { PostgresSocialDayStore } from '../social-publishing/internal/social-day-store';
import { PostgresSocialPostStore } from '../social-publishing/internal/social-post-store';
import { SocialLedger } from '../social-publishing/social-ledger.service';
import { REQUESTS_A_DAY } from './internal/read-due';
import { SocialInsightsModule } from './social-insights.module';
import { SocialInsightsService } from './social-insights.service';
import { READ_BACK_DAYS, SocialInsightsScheduler } from './social-insights-scheduler.service';

/**
 * How our posts were received, against the real schema with a stubbed source
 * (T-2331, D-600): no real request, no real figure. The only file that uses
 * this module's tables, so their shared rows (the switch, the runs) are its
 * own; its posts are of 2051, later than any other spec's.
 */
const DATABASE_URL = process.env.DATABASE_URL;

const PL_2025 = '00000000-0000-4000-8000-000000000302';
const REGULAR_SEASON = '00000000-0000-4000-8000-000000000401';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const CONSOLE_SECRET = 'console-secret-'.repeat(4);
const HOUR_MS = 3_600_000;
const NOW = new Date('2051-06-20T12:10:00Z');
const hoursAgo = (hours: number, from = NOW): Date => new Date(from.getTime() - hours * HOUR_MS);

/** The source, answering what a test puts in it and recording what it was asked. */
class ScriptedSource implements SocialInsightsSource {
  readonly source = 'buffer';
  readonly mostRequests = 10;
  asked: SocialReadingsQuery[] = [];
  next: SocialReadings | (() => Promise<SocialReadings>) = this.found({});

  read(query: SocialReadingsQuery): Promise<SocialReadings> {
    this.asked.push(query);
    return typeof this.next === 'function' ? this.next() : Promise.resolve(this.next);
  }

  found(posts: Record<string, SocialPostReading>, complete = true): SocialReadings {
    return {
      ok: true,
      posts: new Map(Object.entries(posts)),
      complete,
      dropped: 0,
      requests: 2,
    };
  }
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'how the social posts were received',
  () => {
    let pool: Pool;
    let moduleRef: TestingModule;
    let app: NestFastifyApplication | undefined;
    let scheduler: SocialInsightsScheduler;
    const source = new ScriptedSource();
    const person = { id: randomUUID(), name: `Reader ${RUN}` };
    const second = { id: randomUUID(), name: `Other ${RUN}` };
    const fixture = randomUUID();
    const recent = { id: randomUUID(), ref: `recent-${RUN}` };
    const older = { id: randomUUID(), ref: `older-${RUN}` };
    const longPast = { id: randomUUID(), ref: `long-past-${RUN}` };

    /** A post as publishing left it: made, approved and out at `at`. */
    const published = (
      id: string,
      ref: string,
      kind: string,
      network: string,
      at: Date,
      sentAt = at,
    ) =>
      withTriggersOff(pool, async (c) => {
        await c.query(
          `INSERT INTO social_post
             (id, fixture_id, kind, network, state, template_version, body, payload, inputs, gates,
              expires_at, approved_by, approved_by_name, approved_at, claimed_at, post_day, slot,
              provider_ref, published_at, created_at, updated_at)
           VALUES ($1, $2, $3, $4, 'published', 'result@1', 'Full time', '{}', '{}', '{}',
              $5::timestamptz + interval '1 day', $6, $7, $5::timestamptz - interval '2 hours',
              $9, ($9::timestamptz AT TIME ZONE 'Europe/London')::date, 1, $8, $5,
              $5::timestamptz - interval '12 hours', $5)`,
          [
            id,
            fixture,
            kind,
            network,
            at.toISOString(),
            person.id,
            person.name,
            ref,
            sentAt.toISOString(),
          ],
        );
      });

    const turn = (on: boolean) =>
      pool.query(
        `UPDATE social_insight_switch SET reading_on = $1, changed_at = now(), changed_by = $2,
           changed_by_name = $3, reason = 'test'`,
        [on, person.id, person.name],
      );
    const rows = async <T extends object>(sql: string, params: unknown[] = []): Promise<T[]> =>
      (await pool.query<T>(sql, params)).rows;
    /** The headers of a console person's own session. */
    const signedIn = async (id: string): Promise<{ cookie: string }> => {
      const token = newToken();
      await moduleRef
        .get(PostgresConsoleStore)
        .createSession(id, hashToken(consoleTokenText(token), CONSOLE_SECRET));
      return { cookie: `fmip_console=${token}` };
    };
    const counts = (asOf: Date, reach: number): SocialPostReading => ({
      state: 'read',
      asOf,
      figures: { reach, likes: 0 },
    });

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      moduleRef = await Test.createTestingModule({
        imports: [DatabaseModule, SocialInsightsModule],
      })
        .overrideProvider(SOCIAL_INSIGHTS_SOURCE)
        .useValue(source)
        .overrideProvider(CONSOLE_OPTIONS)
        .useValue({ secret: CONSOLE_SECRET, cookieSecure: false })
        .compile();
      scheduler = moduleRef.get(SocialInsightsScheduler);
      app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      await pool.query(
        `INSERT INTO console_user (id, username, display_name, password_hash)
         VALUES ($1, $2, $3, 'h'), ($4, $5, $6, 'h')`,
        [person.id, `si${RUN}`, person.name, second.id, `so${RUN}`, second.name],
      );
      await pool.query(
        `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status)
         VALUES ($1, $2, $3, 'Matchday', $4, 'finished')`,
        [fixture, PL_2025, REGULAR_SEASON, hoursAgo(60).toISOString()],
      );
      await published(recent.id, recent.ref, 'result', 'instagram', hoursAgo(50));
      // Sent, with no answer, and settled by a person as published three days on.
      await published(older.id, older.ref, 'result', 'x', hoursAgo(20 * 24), hoursAgo(23 * 24));
      await withTriggersOff(pool, async (c) => {
        // A second post of the match on Instagram, out before the time read back to.
        await c.query(
          `INSERT INTO social_post
             (id, fixture_id, kind, network, state, template_version, body, payload, inputs, gates,
              expires_at, approved_by, approved_by_name, approved_at, claimed_at, post_day, slot,
              provider_ref, published_at, created_at, updated_at, forecast_id, model_version)
           SELECT $1, fixture_id, 'model_verdict', network, state, template_version, body, payload,
              inputs, gates, expires_at, approved_by, approved_by_name, approved_at, $3,
              ($3::timestamptz AT TIME ZONE 'Europe/London')::date, 2, $4, $3, created_at, $3,
              gen_random_uuid(), 'spec'
             FROM social_post WHERE id = $2`,
          [longPast.id, recent.id, hoursAgo((READ_BACK_DAYS + 1) * 24).toISOString(), longPast.ref],
        );
      });
    }, 60_000);

    beforeEach(async () => {
      source.asked = [];
      await pool.query(`DELETE FROM social_insight_run`);
      await pool.query(`DELETE FROM social_post_reading`);
      await pool.query(`DELETE FROM social_post_reading_check`);
      await turn(true);
    });

    afterAll(async () => {
      // The app is made of the module: one close ends both.
      await (app ?? moduleRef)?.close();
      if (pool === undefined) return;
      await pool.query(`DELETE FROM social_insight_run`);
      await pool.query(`DELETE FROM social_post_reading`);
      await pool.query(`DELETE FROM social_post_reading_check`);
      await pool.query(
        `UPDATE social_insight_switch SET reading_on = false, changed_at = NULL, changed_by = NULL,
           changed_by_name = NULL, reason = NULL`,
      );
      await withTriggersOff(pool, async (c) => {
        const people = [[person.id, second.id]];
        await c.query(`DELETE FROM social_post_mark WHERE person = ANY ($1::uuid[])`, people);
        await c.query(`DELETE FROM social_experiment WHERE started_by = ANY ($1::uuid[])`, people);
        await c.query(
          `DELETE FROM social_follower_count WHERE typed_by = ANY ($1::uuid[])`,
          people,
        );
        await c.query(`DELETE FROM console_audit WHERE actor_id = ANY ($1::uuid[])`, people);
        await c.query(`DELETE FROM console_session WHERE user_id = ANY ($1::uuid[])`, people);
        await c.query(`DELETE FROM social_post WHERE fixture_id = $1`, [fixture]);
      });
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [fixture]);
      await pool.query(`DELETE FROM console_user WHERE id = ANY ($1::uuid[])`, [
        [person.id, second.id],
      ]);
      await pool.end();
    });

    describe('reading them (T-2331)', () => {
      it('asks nothing until a person turns it on, and the database keeps that a person did', async () => {
        await turn(false);
        expect(await scheduler.collect(NOW)).toEqual({ kind: 'off' });
        expect(source.asked).toEqual([]);
        await expect(
          pool.query(
            `UPDATE social_insight_switch SET reading_on = true, changed_by = NULL, changed_by_name = NULL`,
          ),
        ).rejects.toThrow(/social_insight_switch_change_named/);
      });

      it("keeps each post's counts as the source took them, a missing one as missing", async () => {
        const asOf = hoursAgo(9);
        source.next = source.found({ [recent.ref]: counts(asOf, 41) });
        expect(await scheduler.collect(NOW)).toEqual({
          kind: 'read',
          report: {
            refusal: null,
            requests: 2,
            posts_asked: 2,
            posts_read: 1,
            readings_new: 1,
            dropped: 0,
          },
        });
        const [run] = await rows<{ at: Date; finished_at: Date; requests: number }>(
          `SELECT at, finished_at, requests FROM social_insight_run`,
        );
        expect(run).toMatchObject({ at: NOW, requests: 2 });
        expect(run!.finished_at.getTime()).toBeGreaterThanOrEqual(NOW.getTime());
        // Ours of the last weeks, and none from before them.
        expect(source.asked).toHaveLength(1);
        expect([...source.asked[0]!.refs]).toEqual([recent.ref, older.ref]);
        // Back to when the oldest was sent, a day over: it was settled as published three days later.
        expect(source.asked[0]!.since).toEqual(hoursAgo(24 * 24));

        const [kept] = await rows<Record<string, unknown>>(`SELECT * FROM social_post_reading`);
        expect(kept).toMatchObject({
          post_id: recent.id,
          source: 'buffer',
          as_of: asOf,
          reach: '41',
          likes: '0',
          saves: null,
          impressions: null,
        });
        expect(
          await rows(`SELECT post_id, found FROM social_post_reading_check ORDER BY found`),
        ).toEqual([
          { post_id: older.id, found: 'not_listed' },
          { post_id: recent.id, found: 'read' },
        ]);
      });

      it('adds a row a day and never changes one; the same day again adds none', async () => {
        source.next = source.found({ [recent.ref]: counts(hoursAgo(9), 41) });
        await scheduler.collect(NOW);
        const later = new Date(NOW.getTime() + 11 * HOUR_MS);
        source.next = source.found({ [recent.ref]: counts(hoursAgo(9), 999) });
        expect(await scheduler.collect(later)).toMatchObject({ report: { readings_new: 0 } });
        const nextDay = new Date(NOW.getTime() + 24 * HOUR_MS);
        source.next = source.found({ [recent.ref]: counts(hoursAgo(9, nextDay), 57) });
        expect(await scheduler.collect(nextDay)).toMatchObject({ report: { readings_new: 1 } });
        expect(await rows(`SELECT reach FROM social_post_reading ORDER BY as_of`)).toEqual([
          { reach: '41' },
          { reach: '57' },
        ]);
        await expect(pool.query(`UPDATE social_post_reading SET reach = 1`)).rejects.toThrow(
          /immutable/,
        );
      });

      it('says of a post what was found, and nothing when the list was not read to its end', async () => {
        source.next = source.found({ [recent.ref]: { state: 'none_yet' } }, false);
        await scheduler.collect(NOW);
        expect(await rows(`SELECT post_id, found FROM social_post_reading_check`)).toEqual([
          { post_id: recent.id, found: 'none_yet' },
        ]);
        expect(await rows(`SELECT 1 FROM social_post_reading`)).toEqual([]);
      });

      it('a refusal is recorded as one word and a status, waits, and is not a failed job', async () => {
        source.next = { ok: false, reason: 'no_permission', status: 200, requests: 2 };
        expect(await scheduler.collect(NOW)).toMatchObject({
          kind: 'refused',
          report: { refusal: 'no_permission', posts_read: 0 },
        });
        expect(
          await rows(`SELECT refusal, http_status, requests, posts_asked FROM social_insight_run`),
        ).toEqual([{ refusal: 'no_permission', http_status: 200, requests: 2, posts_asked: 2 }]);
        const threeHoursOn = new Date(NOW.getTime() + 3 * HOUR_MS);
        expect(await scheduler.collect(threeHoursOn)).toEqual({ kind: 'not_due' });
        expect(source.asked).toHaveLength(1);
      });

      it('keeps a refusal whose status is no HTTP status, without it', async () => {
        source.next = { ok: false, reason: 'refused', status: 999, requests: 1 };
        expect((await scheduler.collect(NOW)).kind).toBe('refused');
        expect(await rows(`SELECT refusal, http_status FROM social_insight_run`)).toEqual([
          { refusal: 'refused', http_status: null },
        ]);
      });

      it('reads again at once when a key was entered since the refusal', async () => {
        source.next = { ok: false, reason: 'no_permission', status: 200, requests: 2 };
        await scheduler.collect(NOW);
        const anHourOn = new Date(NOW.getTime() + HOUR_MS);
        const ledger = moduleRef.get(SocialLedger);
        const setAt = vi.spyOn(ledger, 'keySetAt');
        setAt.mockResolvedValueOnce(hoursAgo(1));
        expect(await scheduler.collect(anHourOn)).toEqual({ kind: 'not_due' });
        setAt.mockResolvedValueOnce(new Date(NOW.getTime() + HOUR_MS / 2));
        expect((await scheduler.collect(anHourOn)).kind).toBe('refused');
        setAt.mockRestore();
      });

      it("never passes the day's requests", async () => {
        source.next = { ok: false, reason: 'unreachable', status: null, requests: 10 };
        let at = NOW;
        const kinds: string[] = [];
        for (let i = 0; i < 6; i += 1) {
          kinds.push((await scheduler.collect(at)).kind);
          at = new Date(at.getTime() + 3 * HOUR_MS);
        }
        expect(kinds).toEqual(['refused', 'refused', 'refused', 'refused', 'not_due', 'not_due']);
        expect(await rows(`SELECT sum(requests)::int AS sent FROM social_insight_run`)).toEqual([
          { sent: REQUESTS_A_DAY },
        ]);
      });

      it('counts a run that never came back at its most, and does not repeat it every hour', async () => {
        source.next = () => Promise.reject(new Error('the database went away'));
        await expect(scheduler.collect(NOW)).rejects.toThrow('the database went away');
        expect(await rows(`SELECT requests, finished_at, refusal FROM social_insight_run`)).toEqual(
          [{ requests: 10, finished_at: null, refusal: null }],
        );
        source.next = source.found({});
        const kinds = [];
        for (const hours of [1, 2, 3]) {
          kinds.push((await scheduler.collect(new Date(NOW.getTime() + hours * HOUR_MS))).kind);
        }
        expect(kinds).toEqual(['not_due', 'not_due', 'read']);
      });

      it('two instances never read at the same time', async () => {
        source.next = source.found({});
        const kinds = (await Promise.all([scheduler.collect(NOW), scheduler.collect(NOW)])).map(
          (o) => o.kind,
        );
        expect(kinds.sort()).toEqual(['not_due', 'read']);
        expect(source.asked).toHaveLength(1);
      });

      it('keeps nothing that arrives after reading was turned off but what it cost', async () => {
        source.next = async () => {
          await turn(false);
          return source.found({ [recent.ref]: counts(hoursAgo(9), 41) });
        };
        expect(await scheduler.collect(NOW)).toEqual({ kind: 'off' });
        expect(await rows(`SELECT 1 FROM social_post_reading`)).toEqual([]);
        expect(await rows(`SELECT 1 FROM social_post_reading_check`)).toEqual([]);
        expect(await rows(`SELECT requests, finished_at FROM social_insight_run`)).toEqual([
          { requests: 2, finished_at: null },
        ]);
      });

      it('keeps nothing of before when it was turned off and on again under a run', async () => {
        source.next = async () => {
          await turn(false);
          await turn(true);
          return source.found({ [recent.ref]: counts(hoursAgo(9), 41) });
        };
        expect(await scheduler.collect(NOW)).toEqual({ kind: 'off' });
        expect(await rows(`SELECT 1 FROM social_post_reading`)).toEqual([]);
      });

      it('waits for a person who is turning it off, and then keeps nothing', async () => {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          source.next = async () => {
            // Turned off and not yet committed while the answer is on its way.
            await c.query(`UPDATE social_insight_switch SET reading_on = false`);
            return source.found({ [recent.ref]: counts(hoursAgo(9), 41) });
          };
          const outcome = scheduler.collect(NOW);
          await vi.waitFor(
            async () => {
              expect(
                await rows(
                  `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'
                    AND datname = current_database()
                    AND query LIKE '%social_insight_switch FOR SHARE%'`,
                ),
              ).toHaveLength(1);
            },
            // The default second is too short on a busy computer.
            { timeout: 15_000 },
          );
          await c.query('COMMIT');
          expect(await outcome).toEqual({ kind: 'off' });
        } finally {
          c.release();
        }
        expect(await rows(`SELECT 1 FROM social_post_reading`)).toEqual([]);
      });

      it('counts of which none is usable are none, and do not stand in the way of better ones', async () => {
        const asOf = hoursAgo(9);
        source.next = source.found({ [recent.ref]: { state: 'read', asOf, figures: {} } });
        await scheduler.collect(NOW);
        expect(await rows(`SELECT 1 FROM social_post_reading`)).toEqual([]);
        expect(
          await rows(`SELECT found FROM social_post_reading_check WHERE post_id = $1`, [recent.id]),
        ).toEqual([{ found: 'none_yet' }]);
        source.next = source.found({ [recent.ref]: counts(asOf, 41) });
        await scheduler.collect(new Date(NOW.getTime() + 11 * HOUR_MS));
        expect(await rows(`SELECT reach FROM social_post_reading`)).toEqual([{ reach: '41' }]);
      });

      it('lets go of a reading after 25 months and of a run after 90 days, also while it is off', async () => {
        await pool.query(
          `INSERT INTO social_post_reading (post_id, source, as_of, read_at, reach) VALUES
             ($1, 'buffer', '2049-05-01', '2049-05-01', 1), ($1, 'buffer', '2049-07-01', '2049-07-01', 2)`,
          [longPast.id],
        );
        await pool.query(
          `INSERT INTO social_insight_run (source, at, requests, posts_asked, posts_read, readings_new, dropped)
           VALUES ('buffer', '2051-03-01', 1, 0, 0, 0, 0), ('buffer', '2051-04-01', 1, 0, 0, 0, 0)`,
        );
        await pool.query(
          `INSERT INTO social_post_reading_check (post_id, source, checked_at, found)
           VALUES ($1, 'buffer', '2049-05-01', 'read'), ($2, 'buffer', '2049-07-01', 'read')`,
          [longPast.id, older.id],
        );
        await turn(false);
        expect(await scheduler.collect(NOW)).toEqual({ kind: 'off' });
        expect(await rows(`SELECT reach FROM social_post_reading`)).toEqual([{ reach: '2' }]);
        expect(await rows(`SELECT post_id FROM social_post_reading_check`)).toEqual([
          { post_id: older.id },
        ]);
        expect(await rows(`SELECT at FROM social_insight_run`)).toEqual([
          { at: new Date('2051-04-01T00:00:00Z') },
        ]);
      });
    });

    describe('what the console shows of it (T-2332)', () => {
      const match = randomUUID();
      const other = randomUUID();
      const third = randomUUID();
      const settledRefused = randomUUID();
      const out = { id: randomUUID(), ref: `out-${RUN}` };
      const otherOut = { id: randomUUID(), ref: `second-${RUN}` };
      const refusedPost = randomUUID();
      const payload = {
        kind: 'result',
        fixture_id: match,
        competition: { id: randomUUID(), name: 'Spec League' },
        kick_off: '2051-06-11T09:00:00Z',
        home: { id: randomUUID(), name: 'Home Town' },
        away: { id: randomUUID(), name: 'Away City' },
      };
      let view: SocialInsightsView;

      /** One post of the match, approved at `approved`, as it stands or ended. */
      const insert = (row: Record<string, unknown>) => {
        const all: Record<string, unknown> = {
          fixture_id: match,
          kind: 'result',
          network: 'instagram',
          state: 'expired',
          template_version: 'result@1',
          body: 'Full time',
          payload: JSON.stringify(payload),
          inputs: JSON.stringify({ competition_rank: 2 }),
          gates: '{}',
          approved_by: person.id,
          approved_by_name: person.name,
          updated_at: row.expires_at,
          ...row,
        };
        const names = Object.keys(all);
        return withTriggersOff(pool, async (c) => {
          await c.query(
            `INSERT INTO social_post (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
            Object.values(all),
          );
        });
      };
      const sent = (id: string, ref: string, slot: number, at: string, more = {}) =>
        insert({
          id,
          state: 'published',
          approved_at: '2051-06-11T06:00:00Z',
          created_at: '2051-06-11T01:00:00Z',
          expires_at: '2051-06-12T15:30:00Z',
          claimed_at: at,
          published_at: at,
          post_day: at.slice(0, 10),
          slot,
          provider_ref: ref,
          ...more,
        });

      beforeAll(async () => {
        await pool.query(
          `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status)
           SELECT id, $2, $3, 'Matchday', '2051-06-11T09:00:00Z', 'finished' FROM unnest($1::uuid[]) id`,
          [[match, other, third], PL_2025, REGULAR_SEASON],
        );
        // Sunday 11 June in London, an hour ahead of UTC: slots at 07:30, 11:00, 15:30, 18:00, 20:45.
        await sent(out.id, out.ref, 1, '2051-06-11T07:30:00Z');
        await sent(otherOut.id, otherOut.ref, 2, '2051-06-11T11:00:00Z', { fixture_id: other });
        await pool.query(
          `INSERT INTO social_post_lookup (post_id, provider_url, looked_up_at)
           VALUES ($1, 'https://www.instagram.com/p/abc/', now()), ($2, 'https://example.test/p', now())`,
          [out.id, otherOut.id],
        );
        const ended = (approved_at: string, expires_at: string, more = {}) =>
          insert({
            approved_at,
            created_at: '2051-06-11T01:00:00Z',
            expires_at,
            last_error: 'its validity ended',
            ...more,
          });
        await ended('2051-06-11T22:10:00Z', '2051-06-11T23:00:00Z');
        await ended('2051-06-11T10:00:00Z', '2051-06-11T15:00:00Z');
        await ended('2051-06-11T10:00:00Z', '2051-06-12T15:00:00Z', {
          state: 'superseded',
          last_error: 'the forecast the match page shows changed',
          updated_at: '2051-06-11T12:00:00Z',
        });
        await ended('2051-06-11T10:00:00Z', '2051-06-12T15:00:00Z', {
          last_error: 'a gate failed at publishing: fixture_status',
        });
        await ended('2051-06-11T10:00:00Z', '2051-06-12T15:00:00Z', { id: refusedPost });
        await pool.query(
          `INSERT INTO console_audit (actor_name, action, target_type, target_id, reason, created_at)
           VALUES ('automation', 'social.finish', 'social_post', $1, 'the network refused it',
                   '2051-06-11T11:01:00Z')`,
          [refusedPost],
        );
        // Of the next week: made by hand, taken back, and one still waiting.
        const waits = { fixture_id: other, created_at: '2051-06-19T06:00:00Z' };
        await ended('2051-06-19T08:00:00Z', '2051-06-19T15:00:00Z', {
          ...waits,
          state: 'rejected',
          last_error: null,
          decided_by: person.id,
          decided_by_name: person.name,
          decided_at: '2051-06-19T09:00:00Z',
          decided_reason: 'no',
        });
        await ended('2051-06-19T08:00:00Z', '2051-06-21T09:00:00Z', {
          ...waits,
          kind: 'model_verdict',
          forecast_id: randomUUID(),
          model_version: 'spec',
          state: 'approved',
          last_error: null,
        });
        // The job's own approval, a minute after the draft: no person kept it waiting.
        const forecast = { forecast_id: randomUUID(), model_version: 'spec' };
        await ended('2051-06-19T06:01:00Z', '2051-06-19T06:05:00Z', {
          ...waits,
          ...forecast,
          kind: 'model_verdict',
          network: 'x',
          approved_by: null,
          approved_by_name: 'automation',
        });
        // Reworded twice. Its first draft is of Monday 12 June in London, 00:30, and of Sunday in
        // UTC; ten hours later the last wording was approved, and the network refused it.
        const drafts = [randomUUID(), randomUUID()];
        for (const [i, id] of drafts.entries()) {
          await insert({
            ...forecast,
            id,
            fixture_id: other,
            kind: 'forecast_pre_match',
            state: 'rejected',
            created_at: `2051-06-1${i + 1}T23:30:00Z`,
            expires_at: '2051-06-13T15:00:00Z',
            approved_by: null,
            approved_by_name: null,
            edited_from: drafts[i - 1] ?? null,
            decided_by: person.id,
            decided_by_name: person.name,
            decided_at: '2051-06-12T08:00:00Z',
            decided_reason: 'reworded',
          });
        }
        await ended('2051-06-12T09:30:00Z', '2051-06-12T15:00:00Z', {
          ...forecast,
          id: settledRefused,
          fixture_id: other,
          kind: 'forecast_pre_match',
          created_at: '2051-06-12T09:00:00Z',
          edited_from: drafts[1],
        });
        // On X: one out on the 13th, whose limit was one that day; then one the limit held back,
        // one while publishing was stopped, one while X was not connected.
        const onX = { fixture_id: third, network: 'x', claimed_at: null };
        await insert({
          ...onX,
          state: 'published',
          created_at: '2051-06-13T05:30:00Z',
          approved_at: '2051-06-13T07:30:00Z',
          expires_at: '2051-06-13T15:30:00Z',
          claimed_at: '2051-06-13T07:35:00Z',
          published_at: '2051-06-13T07:35:00Z',
          post_day: '2051-06-13',
          slot: 1,
          provider_ref: `on-x-${RUN}`,
        });
        for (const [created_at, approved_at, expires_at] of [
          ['2051-06-13T09:00:00Z', '2051-06-13T11:00:00Z', '2051-06-13T15:00:00Z'],
          ['2051-06-15T06:00:00Z', '2051-06-15T08:00:00Z', '2051-06-15T15:00:00Z'],
          ['2051-06-17T05:00:00Z', '2051-06-17T07:00:00Z', '2051-06-17T10:00:00Z'],
        ] as const) {
          await ended(approved_at, expires_at, { ...onX, created_at });
        }
        await pool.query(
          `INSERT INTO social_day_match (day, fixture_id, competition_rank, knockout, stories, kick_off, late, frozen_at)
           VALUES ('2051-06-01', $1, 2, false, 0, '2051-06-01T18:00:00Z', false, '2051-05-31T20:00:00Z')`,
          [third],
        );
        await pool.query(
          `INSERT INTO console_audit (actor_name, action, target_type, target_id, reason, previous, next, created_at)
           VALUES
             ('automation', 'social.settle', 'social_post', $1, $2, '{"state":"unknown"}', '{"state":"refused"}', '2051-06-12T12:00:00Z'),
             ('spec', 'social.daily_limit', 'social_daily_limit', 'x', $2, '{"daily_limit":1}', '{"daily_limit":5}', '2051-06-14T06:00:00Z'),
             ('spec', 'social.kill', 'social_switch', 'switch', $2, '{"stopped":false}', '{"stopped":true}', '2051-06-15T05:00:00Z'),
             ('spec', 'social.kill', 'social_switch', 'switch', $2, '{"stopped":true}', '{"stopped":false}', '2051-06-16T05:00:00Z')`,
          [settledRefused, RUN],
        );
        // The networks' state and the switch are rows every spec shares: said here, not written.
        vi.spyOn(moduleRef.get(PostgresSocialDayStore), 'networkStates').mockResolvedValue(
          new Map([
            [
              'x',
              {
                reason: 'channel_none',
                since: new Date('2051-06-17T07:31:00Z'),
                checked_at: new Date('2051-06-20T11:35:00Z'),
              },
            ],
            [
              'instagram',
              {
                reason: 'paused',
                since: new Date('2051-06-20T11:30:00Z'),
                checked_at: new Date('2051-06-20T11:35:00Z'),
              },
            ],
          ]),
        );
        vi.spyOn(moduleRef.get(PostgresSocialPostStore), 'switchState').mockResolvedValue({
          stopped: false,
          changed_at: null,
          changed_by_name: null,
          reason: null,
        });
      });

      beforeEach(async () => {
        await pool.query(
          `INSERT INTO social_post_reading (post_id, source, as_of, read_at, reach, saves, likes) VALUES
             ($1, 'buffer', '2051-06-12T08:00:00Z', '2051-06-12T09:00:00Z', 20, 0, 1),
             ($1, 'buffer', '2051-06-18T08:00:00Z', '2051-06-18T09:00:00Z', 31, 0, 2),
             ($1, 'buffer', '2051-06-18T20:00:00Z', '2051-06-18T21:00:00Z', 33, 0, 2),
             ($1, 'buffer', '2051-06-20T08:00:00Z', '2051-06-20T09:00:00Z', 35, 0, 2)`,
          [out.id],
        );
        await pool.query(
          `INSERT INTO social_post_reading_check (post_id, source, checked_at, found)
           VALUES ($1, 'buffer', '2051-06-20T09:00:00Z', 'read'), ($2, 'buffer', '2051-06-20T09:00:00Z', 'none_yet')`,
          [out.id, otherOut.id],
        );
        await pool.query(
          `INSERT INTO social_insight_run
             (source, at, finished_at, refusal, requests, posts_asked, posts_read, readings_new, dropped)
           VALUES ('buffer', '2051-06-19T09:00:00Z', '2051-06-19T09:00:02Z', NULL, 2, 2, 1, 1, 0),
                  ('buffer', '2051-06-20T00:00:00Z', '2051-06-20T00:00:02Z', 'paused', 1, 2, 0, 0, 0),
                  ('buffer', '2051-06-20T03:00:00Z', '2051-06-20T03:00:02Z', 'unreachable', 1, 2, 0, 0, 0),
                  ('buffer', '2051-06-20T06:00:00Z', NULL, NULL, 10, 2, 0, 0, 0)`,
        );
        view = await moduleRef.get(SocialInsightsService).view(person.id, NOW);
      });

      afterAll(async () => {
        vi.restoreAllMocks();
        await withTriggersOff(pool, async (c) => {
          await c.query(`DELETE FROM social_day_match WHERE fixture_id = $1`, [third]);
          await c.query(`DELETE FROM social_post_reading`);
          await c.query(`DELETE FROM social_post_reading_check`);
          await c.query(
            `DELETE FROM social_post_lookup WHERE post_id IN (SELECT id FROM social_post WHERE fixture_id = ANY ($1::uuid[]))`,
            [[match, other]],
          );
          await c.query(`DELETE FROM console_audit WHERE target_id = $1 OR reason = $2`, [
            refusedPost,
            RUN,
          ]);
          const matches = [[match, other, third]];
          await c.query(`DELETE FROM social_post WHERE fixture_id = ANY ($1::uuid[])`, matches);
          await c.query(`DELETE FROM fixture WHERE id = ANY ($1::uuid[])`, matches);
        });
      });

      it('is for a console session alone, and is stored nowhere on the way', async () => {
        const url = '/console/social/insights';
        const guest = await app!.inject({ url });
        expect(guest.statusCode).toBe(401);
        expect(guest.json()).toMatchObject({ error: 'unauthenticated' });
        const asked = source.asked.length;
        const answer = await app!.inject({ url, headers: await signedIn(person.id) });
        expect(answer.statusCode, answer.body).toBe(200);
        expect(answer.headers['cache-control']).toBe('private, no-store');
        expect(answer.json<SocialInsightsView>().reading.on).toBe(true);
        // It shows what is kept, and asks the provider nothing.
        expect(source.asked).toHaveLength(asked);
        // Neither the provider's name nor its references leave with it.
        for (const theirs of ['buffer', out.ref, otherOut.ref]) {
          expect(answer.body.toLowerCase()).not.toContain(theirs.toLowerCase());
        }
      });

      it("shows each post with the counts as they were taken, the seventh day's apart", () => {
        const shown = view.posts.find((p) => p.id === out.id);
        expect(shown).toMatchObject({
          network: 'instagram',
          subject: 'result',
          medium: 'card',
          match: { id: match, home: 'Home Town', away: 'Away City', competition: 'Spec League' },
          url: 'https://www.instagram.com/p/abc/',
          published_at: '2051-06-11T07:30:00.000Z',
          reading: {
            state: 'counted',
            as_of: '2051-06-20T08:00:00.000Z',
            figures: { reach: { value: 35 }, saves: { value: 0, unsure: true } },
          },
          // The first of its seventh day, not the later one of the same day.
          at_week: { state: 'known', value: 31, as_of: '2051-06-18T08:00:00.000Z' },
          trail: [
            { day: 1, value: 20 },
            { day: 7, value: 31 },
          ],
        });
        expect(shown!.reading.figures).not.toHaveProperty('impressions');
        // An address of another site is not shown; no counts after two days says so.
        expect(view.posts.find((p) => p.id === otherOut.id)).toMatchObject({
          url: null,
          reading: { state: 'none_given' },
          at_week: { state: 'not_counted' },
        });
      });

      it('says how reading has gone: the last word of a finished run, and since when it is refused', () => {
        expect(view.reading).toMatchObject({
          on: true,
          changed_by: person.name,
          last_run: { at: '2051-06-20T03:00:02.000Z', refusal: 'unreachable' },
          last_good_at: '2051-06-19T09:00:02.000Z',
          refused_since: '2051-06-20T00:00:00.000Z',
          newest_as_of: '2051-06-20T08:00:00.000Z',
        });
        expect(view.suggestions[0]).toEqual({
          kind: 'reading_refused',
          refusal: 'unreachable',
          since: '2051-06-20T00:00:00.000Z',
        });
      });

      it('says what became of the approved posts, and why the lost ones were', () => {
        const instagram = view.outcomes.find((o) => o.network === 'instagram')!;
        expect(instagram).toMatchObject({
          lost: {
            too_late: 1,
            crowded: 1,
            forecast_changed: 1,
            check_failed: 1,
            // Refused at once, and refused as found when it was settled.
            network_refused: 2,
          },
          withdrawn: 1,
          open: 1,
        });
        const lost = Object.values(instagram.lost).reduce((a, b) => a + b, 0);
        expect(instagram.approved).toBe(
          instagram.published + instagram.open + instagram.withdrawn + lost,
        );
        const cause = (id: string) => view.losses.find((l) => l.id === id)?.cause;
        expect([cause(refusedPost), cause(settledRefused)]).toEqual([
          'network_refused',
          'network_refused',
        ]);
        // By the limit of its day, five today; by the stop of its day, over by now.
        expect(view.outcomes.find((o) => o.network === 'x')).toMatchObject({
          lost: { day_full: 1, stopped: 1, not_connected: 1, too_late: 1 },
        });
        const mine = view.losses.filter(
          (l) => l.match?.id === match && l.network === 'instagram' && l.id !== settledRefused,
        );
        expect(mine.map((l) => l.cause).sort()).toEqual([
          'check_failed',
          'crowded',
          'forecast_changed',
          'network_refused',
          'too_late',
        ]);
        expect(SOCIAL_LOSS_CAUSES).toEqual(expect.arrayContaining(mine.map((l) => l.cause)));
        // It ended when its forecast changed, not when its time would have.
        expect(mine.find((l) => l.cause === 'forecast_changed')).toMatchObject({
          approved_at: '2051-06-11T10:00:00.000Z',
          ended_at: '2051-06-11T12:00:00.000Z',
        });
      });

      it('counts a story once, however often it was drafted, in the week it was first', () => {
        expect(view.weeks).toHaveLength(8);
        expect(view.weeks[0]).toEqual({
          from: '2051-06-19',
          open: true,
          stories: { made: 1, approved: 1, published: 0 },
          wait: { minutes: 120, posts: 2 },
        });
        // The verdict of the reader's own match, the forecast first drafted in Monday's first
        // hour in London, and X's result. Three waited ten hours from their first draft, the
        // twice reworded one among them, and four of X's two.
        expect(view.weeks[1]).toEqual({
          from: '2051-06-12',
          open: false,
          stories: { made: 3, approved: 3, published: 2 },
          wait: { minutes: 120, posts: 7 },
        });
        // All of the last four weeks, from the first draft to a person: the job's approval is not one.
        expect(view.wait).toEqual({ minutes: 540, posts: 17 });
        // Two matches' results: of the one, seven drafts, the first of them published.
        expect(view.weeks[2]).toMatchObject({
          from: '2051-06-05',
          open: false,
          stories: { made: 2, approved: 2, published: 2 },
        });
      });

      it('says whether a network can be posted to, when it was last tried, and when nobody knows', async () => {
        expect(view.networks).toMatchObject([
          {
            network: 'x',
            ready: false,
            reason: 'channel_none',
            since: '2051-06-17T07:31:00.000Z',
            checked_at: '2051-06-20T11:35:00.000Z',
          },
          { network: 'instagram', ready: null, reason: 'paused' },
        ]);
        const connect = view.suggestions.filter((s) => s.kind === 'connect');
        expect(connect).toMatchObject([{ network: 'x', reason: 'channel_none' }]);
        expect(view.stopped_since).toBeNull();
        vi.spyOn(moduleRef.get(PostgresSocialPostStore), 'switchState').mockResolvedValueOnce({
          stopped: true,
          changed_at: new Date('2051-06-20T10:00:00Z'),
          changed_by_name: person.name,
          reason: 'spec',
        });
        const stopped = await moduleRef.get(SocialInsightsService).view(person.id, NOW);
        expect(stopped.stopped_since).toBe('2051-06-20T10:00:00.000Z');
        // Nothing is sent while the service does not answer: that lost a post as surely.
        vi.spyOn(moduleRef.get(PostgresSocialDayStore), 'networkStates').mockResolvedValueOnce(
          new Map([
            [
              'x',
              {
                reason: 'channel_unread',
                since: new Date('2051-06-17T07:31:00Z'),
                checked_at: new Date('2051-06-20T11:35:00Z'),
              },
            ],
          ]),
        );
        const unread = await moduleRef.get(SocialInsightsService).view(person.id, NOW);
        expect(unread.networks[0]).toMatchObject({ network: 'x', ready: null });
        expect(unread.outcomes.find((o) => o.network === 'x')!.lost.not_connected).toBe(1);
      });

      it('says what waits, and that there is room for it', () => {
        expect(view.waiting).toEqual([
          { network: 'instagram', posts: 1, room: 1, first_ends_at: '2051-06-21T09:00:00.000Z' },
        ]);
      });
    });

    describe('what a person writes down of it (T-2333)', () => {
      let mine: { cookie: string };
      let theirs: { cookie: string };
      const base = '/console/social/insights';
      const send = (method: 'POST' | 'PUT' | 'DELETE', path: string, payload?: object, as = mine) =>
        app!.inject({ method, url: `${base}/${path}`, headers: as, ...(payload && { payload }) });
      /** The newest audit row of an action by our two people. */
      const audited = async (action: string) =>
        (
          await rows<Record<string, unknown>>(
            `SELECT actor_id, actor_name, target_id, reason, previous, next FROM console_audit
              WHERE action = $1 AND actor_id = ANY ($2::uuid[]) ORDER BY created_at DESC LIMIT 1`,
            [action, [person.id, second.id]],
          )
        )[0];
      const audits = async () =>
        (
          await rows<{ n: number }>(
            `SELECT count(*)::int AS n FROM console_audit WHERE actor_id = ANY ($1::uuid[])`,
            [[person.id, second.id]],
          )
        )[0]!.n;
      const day = (days: number) =>
        new Date(Date.now() + days * 24 * HOUR_MS).toLocaleDateString('en-CA', {
          timeZone: 'Europe/London',
        });
      const plan = {
        network: 'x',
        title: `Clips ${RUN}`,
        change: 'Every preview goes out as a clip.',
        expected: 'More people see it.',
        from: day(1),
        until: day(14),
      };

      beforeAll(async () => {
        [mine, theirs] = [await signedIn(person.id), await signedIn(second.id)];
      });

      beforeEach(async () => {
        await withTriggersOff(pool, async (c) => {
          const people = [[person.id, second.id]];
          await c.query(`DELETE FROM console_audit WHERE actor_id = ANY ($1::uuid[])`, people);
          await c.query(`DELETE FROM social_post_mark WHERE person = ANY ($1::uuid[])`, people);
          await c.query(
            `DELETE FROM social_experiment WHERE started_by = ANY ($1::uuid[])`,
            people,
          );
        });
      });

      it('takes nothing from a guest, whatever is sent', async () => {
        for (const [method, path] of [
          ['PUT', `posts/${recent.id}/mark`],
          ['DELETE', `posts/${recent.id}/mark`],
          ['POST', 'experiments'],
          ['POST', `experiments/${randomUUID()}/end`],
          ['PUT', 'followers'],
          ['POST', 'reading'],
          ['POST', 'delete'],
        ] as const) {
          const answer = await app!.inject({ method, url: `${base}/${path}`, payload: {} });
          expect(answer.statusCode, `${method} ${path}`).toBe(401);
        }
        expect(await audits()).toBe(0);
      });

      it('marks a published post, one mark a person, and keeps what a change replaced', async () => {
        const path = `posts/${recent.id}/mark`;
        expect((await send('PUT', path, { verdict: 'weak', about: 'caption' })).statusCode).toBe(
          204,
        );
        expect(await audited('social_learning.mark')).toMatchObject({
          actor_id: person.id,
          actor_name: person.name,
          target_id: recent.id,
          previous: null,
          next: { verdict: 'weak', about: 'caption', note: null },
        });
        const better = { verdict: 'good', about: 'angle', note: 'It says who was right.' };
        await send('PUT', path, better);
        expect(await audited('social_learning.mark')).toMatchObject({
          previous: { verdict: 'weak', about: 'caption', note: null },
          next: better,
        });
        const before = await audits();
        // The same again changes nothing, so there is nothing to record.
        expect((await send('PUT', path, better)).statusCode).toBe(204);
        expect(await audits()).toBe(before);
        await send('PUT', path, { verdict: 'weak', about: 'timing' }, theirs);

        const shown = async (as: { cookie: string }) =>
          (
            await moduleRef
              .get(SocialInsightsService)
              .view(as === mine ? person.id : second.id, NOW)
          ).posts.find((p) => p.id === recent.id)!.marks;
        expect(await shown(mine)).toMatchObject([
          { by: person.name, mine: true, verdict: 'good', note: 'It says who was right.' },
          { by: second.name, mine: false, verdict: 'weak', about: 'timing', note: null },
        ]);
        expect((await shown(theirs)).map((m) => [m.by, m.mine])).toEqual([
          [second.name, true],
          [person.name, false],
        ]);

        // Each takes back their own, once, and nobody else's.
        expect((await send('DELETE', path)).statusCode).toBe(204);
        expect(await audited('social_learning.unmark')).toMatchObject({
          previous: better,
          next: null,
        });
        expect((await send('DELETE', path)).statusCode).toBe(404);
        expect((await shown(mine)).map((m) => m.by)).toEqual([second.name]);
      });

      it('marks no post that is not out, and says which field is wrong', async () => {
        const given = { verdict: 'good', about: 'angle' };
        const waiting = randomUUID();
        // Of a forecast that is nobody's, so it must never fall due: the posts' own spec runs its job
        // in 2046 beside this one, and would fail on ending it.
        await withTriggersOff(pool, async (c) => {
          await c.query(
            `INSERT INTO social_post
               (id, fixture_id, kind, network, state, template_version, body, payload, inputs,
                gates, expires_at, forecast_id, model_version)
             VALUES ($1, $2, 'model_verdict', 'x', 'pending_approval', 'model_verdict@1',
                'The model said so', '{}', '{}', '{}', TIMESTAMPTZ '2200-01-01',
                gen_random_uuid(), 'spec')`,
            [waiting, fixture],
          );
        });
        for (const id of [randomUUID(), 'not-an-id', waiting]) {
          expect((await send('PUT', `posts/${id}/mark`, given)).statusCode, id).toBe(404);
        }
        const bad = await send('PUT', `posts/${recent.id}/mark`, {
          verdict: 'good',
          about: 'luck',
        });
        expect(bad.statusCode).toBe(400);
        expect(bad.json()).toMatchObject({
          error: 'validation',
          fields: { about: expect.any(String) },
        });
        expect(await audits()).toBe(0);
      });

      it('an experiment is written before it starts, one at a time a network, and ends once', async () => {
        expect((await send('POST', 'experiments', plan)).statusCode).toBe(204);
        const started = await audited('social_learning.experiment_start');
        expect(started).toMatchObject({ previous: null, next: plan });
        const id = String(started!['target_id']);
        const again = await send('POST', 'experiments', { ...plan, title: 'Another' }, theirs);
        expect(again.statusCode).toBe(409);
        for (const from of [day(-1), day(0)]) {
          expect((await send('POST', 'experiments', { ...plan, from })).statusCode).toBe(400);
        }

        // Its plan is fixed, by the database too.
        await expect(
          pool.query(`UPDATE social_experiment SET expected = 'less' WHERE id = $1`, [id]),
        ).rejects.toThrow(/never changed/);
        await expect(
          pool.query(`DELETE FROM social_experiment WHERE id = $1`, [id]),
        ).rejects.toThrow(/never delete/);

        const end = `experiments/${id}/end`;
        expect((await send('POST', end, { conclusion: '' })).statusCode).toBe(400);
        expect((await send('POST', end, { conclusion: 'Called off.' }, theirs)).statusCode).toBe(
          204,
        );
        expect(await audited('social_learning.experiment_end')).toMatchObject({
          actor_id: second.id,
          target_id: id,
          next: { conclusion: 'Called off.' },
        });
        expect((await send('POST', end, { conclusion: 'Twice.' })).statusCode).toBe(409);
        expect(
          (await send('POST', `experiments/${randomUUID()}/end`, { conclusion: 'None.' }))
            .statusCode,
        ).toBe(404);
        await expect(
          pool.query(`UPDATE social_experiment SET conclusion = 'other' WHERE id = $1`, [id]),
        ).rejects.toThrow(/has ended/);
        // Ended, so the network is free for the next.
        expect((await send('POST', 'experiments', plan)).statusCode).toBe(204);

        const { experiments } = await moduleRef.get(SocialInsightsService).view(person.id);
        expect(experiments.find((e) => e.id === id)).toMatchObject({
          ...plan,
          by: person.name,
          ended_by: second.name,
          conclusion: 'Called off.',
          result: { state: 'not_run' },
        });
      });

      it("counts a network's followers on a day, and a correction keeps the count before", async () => {
        const count = { network: 'instagram', day: day(-1), followers: 120 };
        expect((await send('PUT', 'followers', count)).statusCode).toBe(204);
        expect(
          (await send('PUT', 'followers', { ...count, followers: 102 }, theirs)).statusCode,
        ).toBe(204);
        expect(await audited('social_learning.followers')).toMatchObject({
          target_id: `instagram ${count.day}`,
          previous: { followers: 120, typed_by: person.name },
          next: { followers: 102 },
        });
        expect((await send('PUT', 'followers', { ...count, day: day(1) })).statusCode).toBe(400);
        const { followers } = await moduleRef.get(SocialInsightsService).view(person.id);
        expect(followers).toContainEqual({ ...count, followers: 102, by: second.name });
      });

      it('turns reading off and on, each with who and why', async () => {
        const off = await send('POST', 'reading', { on: false, reason: 'enough for now' });
        expect(off.statusCode).toBe(204);
        expect(await audited('social_learning.reading')).toMatchObject({
          actor_id: person.id,
          reason: 'enough for now',
          previous: { reading_on: true, reason: 'test' },
          next: { reading_on: false },
        });
        await scheduler.collect(NOW);
        expect(source.asked).toHaveLength(0);
        const twice = await send('POST', 'reading', { on: false, reason: 'enough for now' });
        expect(twice.statusCode).toBe(409);
        expect((await send('POST', 'reading', { on: true })).statusCode).toBe(400);
        expect(
          (await send('POST', 'reading', { on: true, reason: 'to learn' }, theirs)).statusCode,
        ).toBe(204);
        const { reading } = await moduleRef.get(SocialInsightsService).view(person.id, NOW);
        expect(reading).toMatchObject({ on: true, changed_by: second.name, reason: 'to learn' });
      });

      it('deletes every count that was read and turns reading off, in one act', async () => {
        source.next = source.found({ [recent.ref]: counts(hoursAgo(3), 40) });
        await scheduler.collect(NOW);
        expect(await rows(`SELECT 1 FROM social_post_reading`)).toHaveLength(1);
        expect((await send('POST', 'delete', {})).statusCode).toBe(400);
        const deleted = await send('POST', 'delete', { reason: 'the agreement ended' });
        expect(deleted.statusCode).toBe(200);
        expect(deleted.json()).toEqual({ readings: 1 });
        expect(await rows(`SELECT 1 FROM social_post_reading`)).toHaveLength(0);
        expect(await rows(`SELECT 1 FROM social_post_reading_check`)).toHaveLength(0);
        // What was asked is still known, so the day's requests hold.
        expect(await rows(`SELECT 1 FROM social_insight_run`)).toHaveLength(1);
        expect(await audited('social_learning.readings_deleted')).toMatchObject({
          reason: 'the agreement ended',
          previous: { reading_on: true, readings: 1 },
          next: { reading_on: false, readings: 0 },
        });
        expect((await moduleRef.get(SocialInsightsService).view(person.id, NOW)).reading.on).toBe(
          false,
        );
      });

      it('stops one person at their hour, and leaves the switch to everybody', async () => {
        await pool.query(
          `INSERT INTO console_audit (actor_id, actor_name, action, target_type, target_id, reason)
           SELECT $1, $2, 'social_learning.mark', 'social_post', 'spec', 'spec' FROM generate_series(1, 60)`,
          [person.id, person.name],
        );
        const path = `posts/${recent.id}/mark`;
        const full = await send('PUT', path, { verdict: 'good', about: 'angle' });
        expect(full.statusCode).toBe(429);
        expect(Number(full.headers['retry-after'])).toBeGreaterThan(0);
        expect(
          (await send('PUT', path, { verdict: 'good', about: 'angle' }, theirs)).statusCode,
        ).toBe(204);
        expect((await send('POST', 'reading', { on: false, reason: 'stop it' })).statusCode).toBe(
          204,
        );
      });
    });
  },
);
