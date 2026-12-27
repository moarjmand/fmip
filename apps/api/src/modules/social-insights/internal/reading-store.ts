import { Inject, Injectable } from '@nestjs/common';
import type { SocialReadRefusal } from '@fmip/contracts';
import { SOCIAL_FIGURES } from '@fmip/contracts/console';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import type { SentPost } from '../../social-publishing/social-ledger.service';
import type { SocialReadings } from '../../social-publishing/social-insights-source.port';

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

  /** The newest run, and the requests of the 24 hours before now. */
  async last(now: Date): Promise<{
    run: { at: Date; refusal: SocialReadRefusal | null } | null;
    requests: number;
  }> {
    const { rows } = await this.pool.query<{
      at: Date | null;
      refusal: SocialReadRefusal | null;
      requests: number;
    }>(
      `SELECT r.at, r.refusal,
              (SELECT coalesce(sum(requests), 0)::int FROM social_insight_run
                WHERE at > $1::timestamptz - interval '24 hours') AS requests
         FROM (SELECT 1) one
         LEFT JOIN LATERAL (
           SELECT at, refusal FROM social_insight_run ORDER BY at DESC, id DESC LIMIT 1
         ) r ON true`,
      [now.toISOString()],
    );
    const row = rows[0]!;
    return {
      run: row.at === null ? null : { at: row.at, refusal: row.refusal },
      requests: row.requests,
    };
  }

  /**
   * Keeps what a run brought, with the run itself, in one transaction; null
   * when reading was turned off meanwhile, and then nothing is kept. The
   * switch is held while this writes, so a person who turns reading off and
   * deletes what was read is never followed by one more reading.
   */
  async record(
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
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const { rows } = await c.query<{ reading_on: boolean }>(
        `SELECT reading_on FROM social_insight_switch FOR SHARE`,
      );
      if (rows[0]?.reading_on !== true) {
        await c.query('ROLLBACK');
        return null;
      }
      if (answer.ok) {
        for (const post of asked) {
          const got = answer.posts.get(post.providerRef);
          // A list that was not read to its end does not say a post is missing.
          if (got === undefined && !answer.complete) continue;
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
        `INSERT INTO social_insight_run
           (source, at, refusal, http_status, requests, posts_asked, posts_read, readings_new, dropped)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          source,
          now.toISOString(),
          report.refusal,
          answer.ok ? null : answer.status,
          report.requests,
          report.posts_asked,
          report.posts_read,
          report.readings_new,
          report.dropped,
        ],
      );
      await c.query(
        `DELETE FROM social_insight_run WHERE at < $1::timestamptz - make_interval(days => $2)`,
        [now.toISOString(), RUNS_KEPT_DAYS],
      );
      await c.query(
        `DELETE FROM social_post_reading WHERE as_of < $1::timestamptz - make_interval(months => $2)`,
        [now.toISOString(), READINGS_KEPT_MONTHS],
      );
      await c.query('COMMIT');
      return report;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  }
}
