import { Inject, Injectable } from '@nestjs/common';
import type { SocialFigure, SocialInsightsView, SocialReadRefusal } from '@fmip/contracts';
import { SOCIAL_FIGURES } from '@fmip/contracts/console';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { ConsoleAudit } from '../../agents-console/console-audit.service';
import type { SentPost } from '../../social-publishing/social-ledger.service';
import type { SocialReadings } from '../../social-publishing/social-insights-source.port';
import { type Figures, type PostCheck, type PostReadings, READ_AT_AGES } from './insights-view';
import type { LastRead } from './read-due';

/** How long a reading is kept, and a run's record; pruned here only. */
export const READINGS_KEPT_MONTHS = 25;
export const RUNS_KEPT_DAYS = 90;

/** A run that may ask, and when the switch it was opened under was last turned. */
export interface OpenedRun {
  run: string;
  switched: Date | null;
}

/** What a run did, as it is recorded. */
export interface RunReport {
  refusal: SocialReadRefusal | null;
  requests: number;
  posts_asked: number;
  posts_read: number;
  readings_new: number;
  dropped: number;
}

/** A row's counts, only those the network supplied (a bigint comes back as text). */
const figuresOf = (row: Record<SocialFigure, string | null>): Figures =>
  Object.fromEntries(SOCIAL_FIGURES.flatMap((f) => (row[f] === null ? [] : [[f, Number(row[f])]])));

/** An HTTP status as the table takes one: a server may answer with a number that is none. */
const statusOf = (status: number | null): number | null =>
  status !== null && status >= 100 && status <= 599 ? status : null;

/**
 * The readings of our posts' counts and the record of each run (T-2331,
 * D-600), the only writer of `social_post_reading`, its `_check` and
 * `social_insight_run`. A reading is inserted once for each time the provider
 * took it, and never changed.
 */
@Injectable()
export class SocialReadingStore {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly audit: ConsoleAudit,
  ) {}

  async readingOn(): Promise<boolean> {
    const { rows } = await this.pool.query<{ reading_on: boolean }>(
      `SELECT reading_on FROM social_insight_switch`,
    );
    return rows[0]?.reading_on === true;
  }

  /** Whether reading is on and by whom, and how it has gone. */
  async state(): Promise<SocialInsightsView['reading']> {
    const { rows } = await this.pool.query<{
      reading_on: boolean;
      changed_at: Date | null;
      changed_by_name: string | null;
      reason: string | null;
      last_at: Date | null;
      last_refusal: SocialReadRefusal | null;
      good_at: Date | null;
      refused_since: Date | null;
      newest: Date | null;
    }>(
      `WITH done AS (
         SELECT id, at, finished_at, refusal FROM social_insight_run WHERE finished_at IS NOT NULL
       ), good AS (
         SELECT max(at) AS at FROM done WHERE refusal IS NULL
       )
       SELECT s.reading_on, s.changed_at, s.changed_by_name, s.reason,
              l.finished_at AS last_at, l.refusal AS last_refusal,
              (SELECT max(finished_at) FROM done WHERE refusal IS NULL) AS good_at,
              (SELECT min(at) FROM done
                WHERE refusal IS NOT NULL AND at > coalesce((SELECT at FROM good), '-infinity')
              ) AS refused_since,
              (SELECT max(as_of) FROM social_post_reading) AS newest
         FROM social_insight_switch s
         LEFT JOIN LATERAL (SELECT * FROM done ORDER BY at DESC, id DESC LIMIT 1) l ON true`,
    );
    const row = rows[0];
    return {
      on: row?.reading_on === true,
      changed_at: row?.changed_at?.toISOString() ?? null,
      changed_by: row?.changed_by_name ?? null,
      reason: row?.reason ?? null,
      last_run:
        row === undefined || row.last_at === null
          ? null
          : { at: row.last_at.toISOString(), refusal: row.last_refusal },
      last_good_at: row?.good_at?.toISOString() ?? null,
      refused_since: row?.refused_since?.toISOString() ?? null,
      newest_as_of: row?.newest?.toISOString() ?? null,
    };
  }

  /**
   * Of each post its latest counts, the first ones of the days in
   * `READ_AT_AGES`, and the largest each count was: a few rows a post, however
   * long it has been read. A post never read is absent.
   */
  async readingsOf(
    posts: readonly { id: string; sent_at: Date }[],
  ): Promise<Map<string, PostReadings>> {
    if (posts.length === 0) return new Map();
    type CountRow = { post_id: string } & Record<SocialFigure, string | null>;
    const ids = posts.map((p) => p.id);
    const figures = SOCIAL_FIGURES.join(', ');
    const [{ rows }, { rows: highest }] = await Promise.all([
      this.pool.query<CountRow & { as_of: Date; age: number; newest: string; nth: string }>(
        `WITH aged AS (
           SELECT r.*, floor(extract(epoch FROM r.as_of - p.sent_at) / 86400)::int AS age
             FROM unnest($1::uuid[], $2::timestamptz[]) AS p (id, sent_at)
             JOIN social_post_reading r ON r.post_id = p.id
         ), placed AS (
           SELECT aged.*, row_number() OVER (PARTITION BY post_id ORDER BY as_of DESC) AS newest,
                  row_number() OVER (PARTITION BY post_id, age ORDER BY as_of) AS nth
             FROM aged
         )
         SELECT post_id, as_of, age, newest, nth, ${figures}
           FROM placed WHERE newest = 1 OR (nth = 1 AND age = ANY ($3::int[]))
          ORDER BY as_of`,
        [ids, posts.map((p) => p.sent_at.toISOString()), [...READ_AT_AGES]],
      ),
      this.pool.query<CountRow>(
        `SELECT post_id, ${SOCIAL_FIGURES.map((f) => `max(${f}) AS ${f}`).join(', ')}
           FROM social_post_reading WHERE post_id = ANY ($1::uuid[]) GROUP BY post_id`,
        [ids],
      ),
    ]);
    const out = new Map<string, PostReadings>();
    for (const row of highest) {
      const own = rows.filter((r) => r.post_id === row.post_id);
      const latest = own.find((r) => r.newest === '1');
      if (latest === undefined) continue;
      out.set(row.post_id, {
        latest: { as_of: latest.as_of, figures: figuresOf(latest) },
        at_age: new Map(
          own
            .filter((r) => r.nth === '1')
            .map((r) => [r.age, { as_of: r.as_of, figures: figuresOf(r) }]),
        ),
        highest: figuresOf(row),
      });
    }
    return out;
  }

  /** What the last good run found of each post; one never asked about is absent. */
  async checksOf(posts: readonly { id: string }[]): Promise<Map<string, PostCheck>> {
    const { rows } = await this.pool.query<{ post_id: string } & PostCheck>(
      `SELECT post_id, found, checked_at FROM social_post_reading_check WHERE post_id = ANY ($1::uuid[])`,
      [posts.map((p) => p.id)],
    );
    return new Map(rows.map(({ post_id, ...check }) => [post_id, check]));
  }

  /** Lets go of what is past its time, whether anything is read or not. */
  async prune(now: Date): Promise<void> {
    const months = `$1::timestamptz - make_interval(months => ${READINGS_KEPT_MONTHS})`;
    await this.pool.query(`DELETE FROM social_post_reading WHERE as_of < ${months}`, [
      now.toISOString(),
    ]);
    await this.pool.query(`DELETE FROM social_post_reading_check WHERE checked_at < ${months}`, [
      now.toISOString(),
    ]);
    await this.pool.query(
      `DELETE FROM social_insight_run WHERE at < $1::timestamptz - make_interval(days => $2)`,
      [now.toISOString(), RUNS_KEPT_DAYS],
    );
  }

  /**
   * Opens a run, before anything is asked, with the most requests it may
   * send: they count from now on, whatever becomes of it. Decided and written
   * under one lock, so two instances never open one each. `off` when a person
   * has turned reading off, `not_due` when `due` says so.
   */
  async open(
    source: string,
    asked: number,
    mostRequests: number,
    due: (last: Omit<LastRead, 'keySetAt'>) => boolean,
    now: Date,
  ): Promise<OpenedRun | 'off' | 'not_due'> {
    return this.tx(async (c) => {
      await c.query(`SELECT pg_advisory_xact_lock(hashtext('social_insight_run'))`);
      const held = await this.held(c);
      if (!held.on) return 'off';
      const { rows } = await c.query<{
        at: Date | null;
        finished: boolean;
        refusal: SocialReadRefusal | null;
        requests: number;
      }>(
        `SELECT r.at, r.finished_at IS NOT NULL AS finished, r.refusal,
                (SELECT coalesce(sum(requests), 0)::int FROM social_insight_run
                  WHERE at > $1::timestamptz - interval '24 hours') AS requests
           FROM (SELECT 1) one
           LEFT JOIN LATERAL (
             SELECT at, finished_at, refusal FROM social_insight_run
              ORDER BY at DESC, id DESC LIMIT 1
           ) r ON true`,
        [now.toISOString()],
      );
      const { at, finished, refusal, requests } = rows[0]!;
      if (!due({ run: at === null ? null : { at, finished, refusal }, requests })) return 'not_due';
      const opened = await c.query<{ id: string }>(
        `INSERT INTO social_insight_run
           (source, at, requests, posts_asked, posts_read, readings_new, dropped)
         VALUES ($1, $2, $3, $4, 0, 0, 0) RETURNING id`,
        [source, now.toISOString(), mostRequests, asked],
      );
      return { run: opened.rows[0]!.id, switched: held.changed };
    });
  }

  /**
   * Keeps what a run brought and settles the run, in one transaction. Null
   * when reading was turned off meanwhile, also when it is on again: nothing
   * is kept but what the run cost. The switch is held while this writes, so a
   * person who turns reading off and deletes what was read is never followed
   * by one more reading of before.
   */
  async record(
    { run, switched }: OpenedRun,
    source: string,
    asked: readonly SentPost[],
    answer: SocialReadings,
    now: Date,
  ): Promise<RunReport | null> {
    const report: RunReport = {
      refusal: answer.ok ? null : answer.reason,
      requests: answer.requests,
      posts_asked: asked.length,
      posts_read: 0,
      readings_new: 0,
      dropped: answer.ok ? answer.dropped : 0,
    };
    return this.tx(async (c) => {
      const held = await this.held(c);
      if (!held.on || held.changed?.getTime() !== switched?.getTime()) {
        await c.query(`UPDATE social_insight_run SET requests = $2 WHERE id = $1`, [
          run,
          report.requests,
        ]);
        return null;
      }
      if (answer.ok) {
        for (const post of asked) {
          let got = answer.posts.get(post.providerRef);
          // A list that was not read to its end does not say a post is missing.
          if (got === undefined && !answer.complete) continue;
          // Counts of which none was usable are none: kept, the row would stand in the
          // way of the same counts read again once we can use them.
          if (got?.state === 'read' && Object.keys(got.figures).length === 0) {
            got = { state: 'none_yet' };
          }
          if (got?.state === 'read') {
            report.posts_read += 1;
            const { rowCount } = await c.query(
              `INSERT INTO social_post_reading (post_id, source, as_of, read_at, ${SOCIAL_FIGURES.join(', ')})
               VALUES ($1, $2, $3, $4, ${SOCIAL_FIGURES.map((_, i) => `$${i + 5}`).join(', ')})
               ON CONFLICT DO NOTHING`,
              [
                post.id,
                source,
                got.asOf.toISOString(),
                now.toISOString(),
                ...SOCIAL_FIGURES.map((figure) => got.figures[figure] ?? null),
              ],
            );
            report.readings_new += rowCount ?? 0;
          }
          await c.query(
            `INSERT INTO social_post_reading_check (post_id, source, checked_at, found)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (post_id, source)
             DO UPDATE SET checked_at = EXCLUDED.checked_at, found = EXCLUDED.found`,
            [post.id, source, now.toISOString(), got?.state ?? 'not_listed'],
          );
        }
      }
      await c.query(
        `UPDATE social_insight_run
            SET finished_at = $2, refusal = $3, http_status = $4, requests = $5, posts_read = $6,
                readings_new = $7, dropped = $8
          WHERE id = $1`,
        [
          run,
          now.toISOString(),
          report.refusal,
          answer.ok ? null : statusOf(answer.status),
          report.requests,
          report.posts_read,
          report.readings_new,
          report.dropped,
        ],
      );
      return report;
    });
  }

  /** Turns reading on or off (T-2333), audited; false when it stands so already. */
  async turn(by: { id: string; name: string }, on: boolean, reason: string): Promise<boolean> {
    return this.tx(async (c) => {
      const before = await this.switchForChange(c);
      if (before.reading_on === on) return false;
      await this.setSwitch(c, by, on, reason);
      await this.audit.write(c, {
        actorId: by.id,
        actorName: by.name,
        action: 'social_learning.reading',
        targetType: 'social_insight_switch',
        targetId: 'reading',
        reason,
        previous: before,
        next: { reading_on: on },
      });
      return true;
    });
  }

  /**
   * Deletes every count that was read and turns reading off, together (T-2333,
   * D-600): the switch is held from the first line on, so a run under way
   * keeps nothing after this. The runs stay; they hold what was asked, not
   * what was answered. Returns how many readings went.
   */
  async deleteAll(by: { id: string; name: string }, reason: string): Promise<number> {
    return this.tx(async (c) => {
      const before = await this.switchForChange(c);
      if (before.reading_on) await this.setSwitch(c, by, false, reason);
      const { rowCount: readings } = await c.query(`DELETE FROM social_post_reading`);
      const { rowCount: checks } = await c.query(`DELETE FROM social_post_reading_check`);
      await this.audit.write(c, {
        actorId: by.id,
        actorName: by.name,
        action: 'social_learning.readings_deleted',
        targetType: 'social_post_reading',
        targetId: 'all',
        reason,
        previous: { ...before, readings: readings ?? 0, posts_checked: checks ?? 0 },
        next: { reading_on: false, readings: 0, posts_checked: 0 },
      });
      return readings ?? 0;
    });
  }

  /** The switch as it stands, held for a change: a run that keeps its answer ends first. */
  private async switchForChange(c: PoolClient) {
    const { rows } = await c.query<{
      reading_on: boolean;
      changed_at: Date | null;
      changed_by_name: string | null;
      reason: string | null;
    }>(
      `SELECT reading_on, changed_at, changed_by_name, reason
         FROM social_insight_switch FOR UPDATE`,
    );
    const { reading_on, changed_at, changed_by_name, reason } = rows[0]!;
    return {
      reading_on,
      changed_at: changed_at?.toISOString() ?? null,
      changed_by: changed_by_name,
      reason,
    };
  }

  private async setSwitch(
    c: PoolClient,
    by: { id: string; name: string },
    on: boolean,
    reason: string,
  ): Promise<void> {
    await c.query(
      `UPDATE social_insight_switch
          SET reading_on = $1, changed_at = now(), changed_by = $2, changed_by_name = $3,
              reason = $4`,
      [on, by.id, by.name, reason],
    );
  }

  /** Whether reading is on, held so until the transaction ends. */
  private async held(c: PoolClient): Promise<{ on: boolean; changed: Date | null }> {
    const { rows } = await c.query<{ on: boolean; changed: Date | null }>(
      `SELECT reading_on AS "on", changed_at AS changed FROM social_insight_switch FOR SHARE`,
    );
    return rows[0] ?? { on: false, changed: null };
  }

  private async tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const value = await work(c);
      await c.query('COMMIT');
      return value;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }
}
