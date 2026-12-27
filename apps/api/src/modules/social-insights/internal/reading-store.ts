import { Inject, Injectable } from '@nestjs/common';
import type { SocialReadRefusal } from '@fmip/contracts';
import { SOCIAL_FIGURES } from '@fmip/contracts/console';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import type { SentPost } from '../../social-publishing/social-ledger.service';
import type { SocialReadings } from '../../social-publishing/social-insights-source.port';
import type { LastRead } from './read-due';

/** How long a reading is kept, and a run's record; pruned here only. */
export const READINGS_KEPT_MONTHS = 25;
export const RUNS_KEPT_DAYS = 90;

/** What a run did, as it is recorded. */
export interface RunReport {
  refusal: SocialReadRefusal | null;
  requests: number;
  posts_asked: number;
  posts_read: number;
  readings_new: number;
  dropped: number;
}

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
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async readingOn(): Promise<boolean> {
    const { rows } = await this.pool.query<{ reading_on: boolean }>(
      `SELECT reading_on FROM social_insight_switch`,
    );
    return rows[0]?.reading_on === true;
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
  ): Promise<{ run: string } | 'off' | 'not_due'> {
    return this.tx(async (c) => {
      await c.query(`SELECT pg_advisory_xact_lock(hashtext('social_insight_run'))`);
      if (!(await this.heldOn(c))) return 'off';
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
      return { run: opened.rows[0]!.id };
    });
  }

  /**
   * Keeps what a run brought and settles the run, in one transaction. Null
   * when reading was turned off meanwhile: nothing is kept but what the run
   * cost. The switch is held while this writes, so a person who turns reading
   * off and deletes what was read is never followed by one more reading.
   */
  async record(
    run: string,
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
      if (!(await this.heldOn(c))) {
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

  /** Whether reading is on, held so until the transaction ends. */
  private async heldOn(c: PoolClient): Promise<boolean> {
    const { rows } = await c.query<{ reading_on: boolean }>(
      `SELECT reading_on FROM social_insight_switch FOR SHARE`,
    );
    return rows[0]?.reading_on === true;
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
