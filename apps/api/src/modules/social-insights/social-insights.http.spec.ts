import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import {
  SOCIAL_INSIGHTS_SOURCE,
  type SocialInsightsSource,
  type SocialPostReading,
  type SocialReadings,
  type SocialReadingsQuery,
} from '../social-publishing/social-insights-source.port';
import { SocialLedger } from '../social-publishing/social-ledger.service';
import { REQUESTS_A_DAY } from './internal/read-due';
import { SocialInsightsModule } from './social-insights.module';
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
    let scheduler: SocialInsightsScheduler;
    const source = new ScriptedSource();
    const person = { id: randomUUID(), name: `Reader ${RUN}` };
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
        .compile();
      scheduler = moduleRef.get(SocialInsightsScheduler);
      await pool.query(
        `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, $3, 'h')`,
        [person.id, `si${RUN}`, person.name],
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
    });

    beforeEach(async () => {
      source.asked = [];
      await pool.query(`DELETE FROM social_insight_run`);
      await pool.query(`DELETE FROM social_post_reading`);
      await pool.query(`DELETE FROM social_post_reading_check`);
      await turn(true);
    });

    afterAll(async () => {
      await moduleRef?.close();
      if (pool === undefined) return;
      await pool.query(`DELETE FROM social_insight_run`);
      await pool.query(`DELETE FROM social_post_reading`);
      await pool.query(`DELETE FROM social_post_reading_check`);
      await pool.query(
        `UPDATE social_insight_switch SET reading_on = false, changed_at = NULL, changed_by = NULL,
           changed_by_name = NULL, reason = NULL`,
      );
      await withTriggersOff(pool, async (c) => {
        await c.query(`DELETE FROM social_post WHERE fixture_id = $1`, [fixture]);
      });
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [fixture]);
      await pool.query(`DELETE FROM console_user WHERE id = $1`, [person.id]);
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
          await vi.waitFor(async () => {
            expect(
              await rows(
                `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'
                  AND datname = current_database()
                  AND query LIKE '%social_insight_switch FOR SHARE%'`,
              ),
            ).toHaveLength(1);
          });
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
  },
);
